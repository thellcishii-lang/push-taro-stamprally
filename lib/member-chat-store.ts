// lib/member-chat-store.ts
// 参加者同士のチャットの Firestore 読み書き層（Admin SDK）。
// 検証・変換は lib/member-chat.ts の純粋関数に寄せる。
//
// スレッドはラリーの外（トップレベルの memberChatThreads）に置く。
// ラリーの終了処理・日次リセットの対象には一切ならないため、
// ラリーが終わっても参加者同士の会話はそのまま残る。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import type { Locale } from './i18n';
import { translateText } from './translate';
import { listPortalEventIds } from './portal';
import {
  CHAT_POST_RATE_LIMIT_PER_MINUTE,
  chatPushPreview,
  evaluateChatPostQuota,
  friendChatThreadUrl,
  readChatRateState,
  sendChatPushToTokens,
} from './event-chat';
import { subscriberTokens } from './event-register';
import { isPortalEventMuted } from './portal';
import { relayPortalNotification } from './portal-notify-relay';
import {
  MEMBER_CHAT_MESSAGE_LIST_LIMIT,
  MEMBER_CHAT_MESSAGES_SUBCOLLECTION,
  MEMBER_CHAT_RATE_LIMITS_COLLECTION,
  MEMBER_CHAT_THREAD_LIST_LIMIT,
  MEMBER_CHAT_THREADS_COLLECTION,
  memberPairThreadId,
  otherMemberId,
  parseMemberChatMessage,
  parseMemberChatThread,
  sharedEventIds,
  sortedMemberPair,
  type MemberChatMessage,
  type MemberChatThread,
} from './member-chat';

function threadsRef() {
  return db.collection(MEMBER_CHAT_THREADS_COLLECTION);
}

function threadRef(threadId: string) {
  return threadsRef().doc(threadId);
}

function messagesRef(threadId: string) {
  return threadRef(threadId).collection(MEMBER_CHAT_MESSAGES_SUBCOLLECTION);
}

function byRecency(a: MemberChatThread, b: MemberChatThread): number {
  return (
    b.lastMessageAt.localeCompare(a.lastMessageAt) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.id.localeCompare(b.id)
  );
}

export async function getMemberChatThread(
  threadId: string,
): Promise<MemberChatThread | null> {
  const snap = await threadRef(threadId).get();
  if (!snap.exists) return null;
  return parseMemberChatThread(snap.id, snap.data());
}

/**
 * 2人のつながり（参加ラリーの重なり）をポータル基盤の逆引きから引く。
 * 戻り値は重なった eventId。空なら「つながっていない」。
 */
export async function findSharedEventIds(
  memberIdA: string,
  memberIdB: string,
): Promise<string[]> {
  const [eventsA, eventsB] = await Promise.all([
    listPortalEventIds(memberIdA),
    listPortalEventIds(memberIdB),
  ]);
  return sharedEventIds(eventsA, eventsB);
}

/**
 * ペアのスレッドがあればそれを、無ければ作って返す（1ペア1スレッド）。
 * ドキュメント ID がペアから決定的に決まるため、同時作成でも1つに寄る。
 * 名前の控えは、渡された新しい値で上書きする（ポータルプロフィールが正）。
 */
export async function findOrCreateMemberChatThread(input: {
  myIdentityKey: string;
  otherIdentityKey: string;
  sharedEventIds: string[];
  names: Record<string, string>;
}): Promise<MemberChatThread> {
  const threadId = memberPairThreadId(
    input.myIdentityKey,
    input.otherIdentityKey,
  );
  const existing = await getMemberChatThread(threadId);
  if (existing) {
    // 名前の控えを最新に寄せ、再びつながった場合は非表示も解除する
    const merged = { ...existing.names };
    let changed = existing.hiddenForMemberIds.length > 0;
    for (const [key, name] of Object.entries(input.names)) {
      if (name && merged[key] !== name) {
        merged[key] = name;
        changed = true;
      }
    }
    if (changed) {
      await threadRef(threadId).update({
        names: merged,
        hiddenForMemberIds: [],
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { ...existing, names: merged, hiddenForMemberIds: [] };
    }
    return existing;
  }
  const memberIds = sortedMemberPair(
    input.myIdentityKey,
    input.otherIdentityKey,
  );
  await threadRef(threadId).set({
    memberIds,
    names: input.names,
    sharedEventIds: input.sharedEventIds,
    lastMessageText: '',
    lastSenderMemberId: '',
    lastMessageAt: FieldValue.serverTimestamp(),
    unreadByMember: {},
    hiddenForMemberIds: [],
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  const created = await getMemberChatThread(threadId);
  if (!created) throw new Error('スレッドの作成に失敗しました');
  return created;
}

/**
 * 名前変更を、自分のスレッドの名前の控えへ反映する
 * （表示はポータルプロフィール優先だが、控えも古いままにしない）。
 */
export async function refreshMemberThreadNames(
  memberId: string,
  name: string,
): Promise<void> {
  if (!name) return;
  const snap = await threadsRef()
    .where('memberIds', 'array-contains', memberId)
    .get();
  await Promise.all(
    snap.docs.map(async (doc) => {
      const thread = parseMemberChatThread(doc.id, doc.data());
      if (!thread || thread.names[memberId] === name) return;
      await doc.ref.update({
        names: { ...thread.names, [memberId]: name },
        updatedAt: FieldValue.serverTimestamp(),
      });
    }),
  );
}

/** 自分が当事者のスレッド一覧（新しい順）。 */
export async function listMemberChatThreadsForMember(
  myIdentityKey: string,
): Promise<MemberChatThread[]> {
  const snap = await threadsRef()
    .where('memberIds', 'array-contains', myIdentityKey)
    .limit(200)
    .get();
  return snap.docs
    .map((doc) => parseMemberChatThread(doc.id, doc.data()))
    .filter(
      (t): t is MemberChatThread =>
        t !== null && !t.hiddenForMemberIds.includes(myIdentityKey),
    )
    .sort(byRecency)
    .slice(0, MEMBER_CHAT_THREAD_LIST_LIMIT);
}

/** 発言を追加し、スレッドの最新発言と相手の未読を更新する。 */
export async function appendMemberChatMessage(
  thread: MemberChatThread,
  input: { senderMemberId: string; text: string; imageUrl?: string | null },
): Promise<MemberChatMessage> {
  const other = otherMemberId(thread, input.senderMemberId);
  if (!other) throw new Error('チャットの当事者ではありません');
  // 問い合わせチャットと同じく、投稿時に翻訳を揃えて保存する。
  // 翻訳の失敗で投稿自体は止めない（表示側は原文に倒れる）。
  const translations = input.text ? await translateText(input.text) : {};
  const ref = messagesRef(thread.id).doc();
  const batch = db.batch();
  batch.set(ref, {
    senderMemberId: input.senderMemberId,
    text: input.text,
    imageUrl: input.imageUrl ?? null,
    translations,
    createdAt: FieldValue.serverTimestamp(),
  });
  batch.update(threadRef(thread.id), {
    lastMessageText: input.text || (input.imageUrl ? '📷' : ''),
    lastSenderMemberId: input.senderMemberId,
    lastMessageAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    [`unreadByMember.${other}`]: FieldValue.increment(1),
  });
  await batch.commit();
  const snap = await ref.get();
  const message = parseMemberChatMessage(snap.id, snap.data());
  if (!message) throw new Error('メッセージの保存に失敗しました');
  return message;
}

/**
 * 友達チャットの新着を相手へプッシュで知らせる。
 * スレッドはラリーの外にあるため、宛先は共有ラリーの
 * 購読レコード（events/{eventId}/subscribers/{memberId}）から集める。
 * ポータルで通知オフのラリー分と、本人が通知オフ
 * （pushOptOut）の分は除き、全部オフなら送らない。マイポータルの
 * 購読へも中継する（スタンプラリー側のトークンが無くても届く）。失敗
 * しても投稿自体は成立させるため、例外は握って成否だけ返す。
 * 無効トークンは該当の購読レコードから外す。
 */
export async function notifyMemberOfFriendChat(
  thread: MemberChatThread,
  senderMemberId: string,
  input: { text: string; imageUrl?: string | null },
): Promise<boolean> {
  try {
    const recipientId = otherMemberId(thread, senderMemberId);
    if (!recipientId) return false;
    if (thread.hiddenForMemberIds.includes(recipientId)) return false;
    const senderName = thread.names[senderMemberId]?.trim() || '友達';
    const perEvent: {
      eventId: string;
      ref: ReturnType<typeof subscriberRef>;
      tokens: string[];
    }[] = [];
    // 共有ラリーはスレッド作成時の控えだけに頼らない。作成時に
    // 参加先の記録が揃っていなかったり、後から同じラリーへ
    // 参加したりすると控えが空・古いままになり、プッシュが
    // 一切飛ばなくなるため、送信時に引き直して合わせる。
    const currentShared = await findSharedEventIds(
      senderMemberId,
      recipientId,
    ).catch(() => [] as string[]);
    const candidateEventIds = [
      ...new Set([...thread.sharedEventIds, ...currentShared]),
    ];
    // 中継の宛先として使えるラリー（ミュート・通知オフでないもの）。
    // 購読レコードが無いラリーでも中継先には使える（ポータルだけ
    // 入れた人に届けるため）。通知オフはレコードがある場合だけ判定。
    let relayEventId: string | null = null;
    for (const eventId of candidateEventIds) {
      const muted = await isPortalEventMuted(recipientId, eventId).catch(
        () => false,
      );
      if (muted) continue;
      const ref = subscriberRef(eventId, recipientId);
      const snap = await ref.get();
      if (snap.data()?.pushOptOut === true) continue;
      if (!relayEventId) relayEventId = eventId;
      if (!snap.exists) continue;
      const tokens = subscriberTokens(snap.data());
      if (tokens.length > 0) perEvent.push({ eventId, ref, tokens });
    }
    if (!relayEventId) {
      console.warn(
        '[chat] 友達チャットプッシュの宛先なし:',
        JSON.stringify({
          sharedEventIds: thread.sharedEventIds,
          currentShared,
        }),
      );
      return false;
    }
    const title = `${senderName}｜チャットにメッセージが届きました`;
    const body = chatPushPreview(input.text, input.imageUrl);
    // マイポータルの購読へも中継する（スタンプラリー側のトークンが無くても届く）
    const relayed = await relayPortalNotification(recipientId, {
      title,
      body,
      destinationId: relayEventId,
    });
    if (perEvent.length === 0) {
      console.warn(
        '[chat] 友達チャットプッシュ: スタンプラリー側トークンなし',
        JSON.stringify({ relayEventId, relayed }),
      );
      return relayed;
    }
    const allTokens = [...new Set(perEvent.flatMap((entry) => entry.tokens))];
    const { delivered, invalidTokens } = await sendChatPushToTokens(allTokens, {
      title,
      body,
      url: friendChatThreadUrl(perEvent[0].eventId, thread.id),
      iconUrl: '/icon-192x192.png',
      kind: 'friend-chat',
      eventId: perEvent[0].eventId,
    });
    if (invalidTokens.length > 0) {
      for (const entry of perEvent) {
        const remaining = entry.tokens.filter(
          (token) => !invalidTokens.includes(token),
        );
        if (remaining.length === entry.tokens.length) continue;
        await entry.ref
          .update({
            fcmTokens: remaining,
            fcmToken: remaining[remaining.length - 1] ?? '',
          })
          .catch((error) =>
            console.warn('[chat] 無効トークンの整理をスキップ:', error),
          );
      }
    }
    return delivered || relayed;
  } catch (error) {
    console.warn('[chat] 友達チャットプッシュをスキップ:', error);
    return false;
  }
}

function subscriberRef(eventId: string, memberId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection('subscribers')
    .doc(memberId);
}

/** スレッドの発言一覧（古い順）。 */
export async function listMemberChatMessages(
  threadId: string,
  limit: number = MEMBER_CHAT_MESSAGE_LIST_LIMIT,
): Promise<MemberChatMessage[]> {
  const snap = await messagesRef(threadId)
    .orderBy('createdAt', 'desc')
    .limit(limit)
    .get();
  return snap.docs
    .map((doc) => parseMemberChatMessage(doc.id, doc.data()))
    .filter((m): m is MemberChatMessage => m !== null)
    .reverse();
}

/** スレッドの発言を1件だけ取得する（翻訳キャッシュの確認用）。 */
export async function getMemberChatMessage(
  threadId: string,
  messageId: string,
): Promise<MemberChatMessage | null> {
  const snap = await messagesRef(threadId).doc(messageId).get();
  if (!snap.exists) return null;
  return parseMemberChatMessage(snap.id, snap.data());
}

/** 翻訳結果を発言に言語別キャッシュとして保存する（問い合わせと同じ作法）。 */
export async function cacheMemberChatTranslation(
  threadId: string,
  messageId: string,
  locale: Locale,
  translation: string,
): Promise<void> {
  await messagesRef(threadId)
    .doc(messageId)
    .update({ [`translations.${locale}`]: translation });
}

/** 既読化: 自分の未読カウンタを 0 にする。 */
export async function markMemberChatThreadRead(
  threadId: string,
  myIdentityKey: string,
): Promise<void> {
  await threadRef(threadId).update({
    [`unreadByMember.${myIdentityKey}`]: 0,
  });
}

/**
 * 投稿レート制限を消費する（問い合わせチャットと同じ判定・上限）。
 * 置き場所だけトップレベル（ラリーに紐づかないため）。
 */
export async function consumeMemberChatPostQuota(
  memberId: string,
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  const ref = db
    .collection(MEMBER_CHAT_RATE_LIMITS_COLLECTION)
    .doc(memberId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const result = evaluateChatPostQuota(
      readChatRateState(snap.data()),
      Date.now(),
      CHAT_POST_RATE_LIMIT_PER_MINUTE,
    );
    if (!result.allowed) return result;
    tx.set(ref, {
      windowStartMs: result.next.windowStartMs,
      count: result.next.count,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { allowed: true as const };
  });
}


/**
 * 友達削除に合わせて、会話を両者から隠す。発言履歴は消さないため、
 * 再び友達になれば findOrCreateMemberChatThread が非表示を解除する。
 * スレッドが無ければ何もしない。
 */
export async function hideMemberChatThreadForPair(
  memberIdA: string,
  memberIdB: string,
): Promise<void> {
  const threadId = memberPairThreadId(memberIdA, memberIdB);
  const thread = await getMemberChatThread(threadId);
  if (!thread) return;
  await threadRef(threadId).update({
    hiddenForMemberIds: thread.memberIds,
    unreadByMember: {},
    updatedAt: FieldValue.serverTimestamp(),
  });
}
