// lib/portal-chat-archive.ts
// ラリー終了処理（全消し）で、ポータル連携済みの本人のチャットだけを
// 消さずに残すための保持処理（2026-12-08 石井さん決定）。
//
// - 対象は問い合わせチャットのうち参加者が当事者のもの
//   （客↔主催者・客↔参加店）。参加店↔主催者は参加者のチャットでは
//   ないため対象外。オープンチャットはラリーの部屋ごと無くなるため
//   対象外（参加者同士のチャットは最初からラリーの外にあり、
//   ここを通らずに残る。lib/member-chat.ts 参照）。
// - 「ポータル連携済み」のスタンプラリー側の判定は、ポータルプロフィール
//   （portalProfiles/{memberId}）を持つこと。本家側の連携状態そのものは
//   本家にしか無くスタンプラリー側からは読めないため、本人がポータル用に
//   名前・アイコンを設定した記録を連携の意思表示として使う。
// - 保持先はトップレベルの portalChatThreads（元のスレッド ID のまま）
//   + messages サブコレクション。ラリー・参加店のドキュメントが
//   消えても表示できるよう、ラリー名・参加店名は写した時点の値を
//   控えとして持つ。ポータル側（本家）での集約表示は本家の残作業で、
//   ここは「消さずに残す」ところまで。
// - 冪等: 写しは元の ID で set するため、途中で止まって次の tick で
//   やり直しても二重にならない。元のスレッドは写し終えてから消す。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import type { EventConfig } from './event';
import {
  CHAT_MESSAGE_LIST_LIMIT,
  CHAT_MESSAGES_SUBCOLLECTION,
  CHAT_THREADS_COLLECTION,
  parseChatMessage,
  parseChatThread,
  type ChatMessage,
} from './event-chat';
import { getExhibitor } from './event-coupon';
import { PORTAL_PROFILES_COLLECTION } from './portal';
import {
  PORTAL_CHAT_MESSAGES_SUBCOLLECTION,
  PORTAL_CHAT_THREADS_COLLECTION,
  parsePortalChatThread,
  type PortalChatThread,
} from './member-chat';

/** Firestore のバッチ上限（500）に対する安全側のチャンクサイズ。event-reset.ts と同じ値。 */
const COPY_CHUNK_SIZE = 450;

/**
 * その本人がポータル連携済みか（スタンプラリー側の判定: ポータルプロフィールを持つか）。
 */
export async function isPortalLinkedMember(memberId: string): Promise<boolean> {
  const snap = await db
    .collection(PORTAL_PROFILES_COLLECTION)
    .doc(memberId)
    .get();
  return snap.exists;
}

function portalThreadRef(threadId: string) {
  return db.collection(PORTAL_CHAT_THREADS_COLLECTION).doc(threadId);
}

/** 保持済みの控えを1件引く。 */
export async function getPortalChatThread(
  threadId: string,
): Promise<PortalChatThread | null> {
  const snap = await portalThreadRef(threadId).get();
  if (!snap.exists) return null;
  return parsePortalChatThread(snap.id, snap.data());
}

/** 本人の保持済みチャット一覧（新しい順）。ポータル側の集約表示の下準備。 */
export async function listPortalChatThreadsForMember(
  memberId: string,
): Promise<PortalChatThread[]> {
  const snap = await db
    .collection(PORTAL_CHAT_THREADS_COLLECTION)
    .where('memberId', '==', memberId)
    .limit(200)
    .get();
  return snap.docs
    .map((doc) => parsePortalChatThread(doc.id, doc.data()))
    .filter((t): t is PortalChatThread => t !== null)
    .sort(
      (a, b) =>
        b.lastMessageAt.localeCompare(a.lastMessageAt) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.id.localeCompare(b.id),
    );
}

/** 保持済みチャットの発言一覧（古い順、直近100件）。 */
export async function listPortalChatMessages(
  threadId: string,
): Promise<ChatMessage[]> {
  const snap = await portalThreadRef(threadId)
    .collection(PORTAL_CHAT_MESSAGES_SUBCOLLECTION)
    .get();
  return snap.docs
    .map((doc) => parseChatMessage(doc.id, doc.data()))
    .filter((m): m is ChatMessage => m !== null)
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    )
    .slice(-CHAT_MESSAGE_LIST_LIMIT);
}

/** 保持済みチャットを開いたら、本人の未読を既読にする。 */
export async function markPortalChatThreadRead(threadId: string): Promise<void> {
  await portalThreadRef(threadId).update({ unreadForMember: 0 });
}

export interface ArchiveChatResult {
  /** 保持できたスレッド数（deleteOriginals のときは元のラリー側からも削除済み）。 */
  archived: number;
  /** 予算を使い切り、まだ残っている可能性がある場合は true。 */
  exhausted: boolean;
}

/**
 * ラリーの問い合わせチャットのうち、ポータル連携済みの本人のものを
 * portalChatThreads へ写して残し、元のスレッドを消す。
 * 予算はスレッド数で数える。予算を使い切ったら exhausted を返し、
 * 呼び出し側（終了処理）はスレッドの全消しを始めずに次の tick へ回す
 * （消してからでは保持できないため）。
 * 連携していない本人のスレッドには触れない（呼び出し側が従来どおり消す）。
 */
export async function archivePortalLinkedEventChats(
  event: EventConfig,
  budget: number,
  options?: {
    /**
     * 写した後に元のスレッドを消すか（既定 true = 終了処理の全消し用）。
     * スタンプラリーのラリー終了（status='ended'）はデータを残すため、
     * 終了時の保持では false にして写しだけを作る。
     */
    deleteOriginals?: boolean;
  },
): Promise<ArchiveChatResult> {
  const deleteOriginals = options?.deleteOriginals ?? true;
  const threadsRef = db
    .collection('events')
    .doc(event.id)
    .collection(CHAT_THREADS_COLLECTION);
  // スレッド数は参加者数より十分小さい前提で全件読む（保持は終了時に
  // 1回だけの処理。予算で打ち切るのは「写す」件数に対して行う）。
  const snap = await threadsRef.get();
  const linkedCache = new Map<string, boolean>();
  let archived = 0;

  for (const doc of snap.docs) {
    const thread = parseChatThread(doc.id, doc.data());
    // 参加者が当事者でないスレッド（参加店↔主催者）は対象外
    if (!thread || !thread.memberId) continue;
    let linked = linkedCache.get(thread.memberId);
    if (linked === undefined) {
      linked = await isPortalLinkedMember(thread.memberId);
      linkedCache.set(thread.memberId, linked);
    }
    if (!linked) continue;
    if (archived >= budget) {
      return { archived, exhausted: true };
    }

    const exhibitorName = thread.exhibitorId
      ? ((await getExhibitor(event.id, thread.exhibitorId))?.name ?? null)
      : null;
    const raw = doc.data() ?? {};
    const targetRef = portalThreadRef(thread.id);
    await targetRef.set({
      memberId: thread.memberId,
      memberName: thread.memberName,
      pairType: thread.pairType,
      exhibitorId: thread.exhibitorId,
      exhibitorName,
      eventId: event.id,
      eventName: event.name,
      lastMessageText: thread.lastMessageText,
      lastSender: thread.lastSender,
      lastMessageAt: raw.lastMessageAt ?? raw.updatedAt ?? null,
      unreadForMember: thread.unreadForMember,
      createdAt: raw.createdAt ?? null,
      updatedAt: raw.updatedAt ?? null,
      archivedAt: FieldValue.serverTimestamp(),
    });

    // 発言を同じ ID のまま写す
    const messagesRef = doc.ref.collection(CHAT_MESSAGES_SUBCOLLECTION);
    const messagesSnap = await messagesRef.get();
    const targetMessagesRef = targetRef.collection(
      PORTAL_CHAT_MESSAGES_SUBCOLLECTION,
    );
    for (let i = 0; i < messagesSnap.docs.length; i += COPY_CHUNK_SIZE) {
      const chunk = messagesSnap.docs.slice(i, i + COPY_CHUNK_SIZE);
      const batch = db.batch();
      chunk.forEach((messageDoc) => {
        batch.set(
          targetMessagesRef.doc(messageDoc.id),
          messageDoc.data() ?? {},
        );
      });
      await batch.commit();
    }

    if (deleteOriginals) {
      // 写し終えてから元を消す（発言ごと）
      for (let i = 0; i < messagesSnap.docs.length; i += COPY_CHUNK_SIZE) {
        const chunk = messagesSnap.docs.slice(i, i + COPY_CHUNK_SIZE);
        const batch = db.batch();
        chunk.forEach((messageDoc) => batch.delete(messageDoc.ref));
        await batch.commit();
      }
      await doc.ref.delete();
    }
    archived += 1;
  }

  return { archived, exhausted: false };
}
