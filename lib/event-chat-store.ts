// lib/event-chat-store.ts
// チャットの Firestore 読み書き層（Admin SDK）。
// 検証・変換は lib/event-chat.ts の純粋関数に寄せる。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import type { Locale } from './i18n';
import { translateText } from './translate';
import { EVENT_EXHIBITORS_COLLECTION } from './event-coupon';
import {
  CHAT_MESSAGES_SUBCOLLECTION,
  CHAT_POST_RATE_LIMIT_PER_MINUTE,
  CHAT_PROFILES_COLLECTION,
  CHAT_RATE_LIMITS_COLLECTION,
  CHAT_THREAD_LIST_LIMIT,
  CHAT_THREADS_COLLECTION,
  OPEN_CHAT_LIST_LIMIT,
  OPEN_CHAT_MESSAGES_COLLECTION,
  evaluateChatPostQuota,
  parseChatIconUrl,
  parseChatMessage,
  parseChatThread,
  parseOpenChatMessage,
  readChatRateState,
  type ChatMessage,
  type ChatPairType,
  type ChatSender,
  type ChatThread,
  type OpenChatMessage,
} from './event-chat';

function threadsRef(eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(CHAT_THREADS_COLLECTION);
}

function threadRef(eventId: string, threadId: string) {
  return threadsRef(eventId).doc(threadId);
}

function messagesRef(eventId: string, threadId: string) {
  return threadRef(eventId, threadId).collection(
    CHAT_MESSAGES_SUBCOLLECTION,
  );
}

function openMessagesRef(eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(OPEN_CHAT_MESSAGES_COLLECTION);
}

function chatProfileRef(eventId: string, memberId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(CHAT_PROFILES_COLLECTION)
    .doc(memberId);
}

// ─── 参加者のチャット用プロフィール（アイコン画像） ───

/** 参加者本人のチャットアイコン画像 URL。未設定は null。 */
export async function getChatProfileIconUrl(
  eventId: string,
  memberId: string,
): Promise<string | null> {
  const snap = await chatProfileRef(eventId, memberId).get();
  if (!snap.exists) return null;
  return parseChatIconUrl(snap.data()?.iconUrl);
}

/**
 * 複数の参加者のチャットアイコンをまとめて引く（一覧の表示用）。
 * 戻り値は memberId → アイコン URL（未設定は null）の Map。
 */
export async function getChatProfileIconUrls(
  eventId: string,
  memberIds: string[],
): Promise<Map<string, string | null>> {
  const unique = [...new Set(memberIds.filter((id) => id))];
  const result = new Map<string, string | null>();
  await Promise.all(
    unique.map(async (memberId) => {
      result.set(memberId, await getChatProfileIconUrl(eventId, memberId));
    }),
  );
  return result;
}

/** 参加者本人のチャットアイコンを保存する（null で解除）。 */
export async function setChatProfileIconUrl(
  eventId: string,
  memberId: string,
  iconUrl: string | null,
): Promise<void> {
  await chatProfileRef(eventId, memberId).set(
    { iconUrl, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
}

/** 参加者本人のチャット表示名を保存する（名前変更の反映用）。 */
export async function setChatProfileName(
  eventId: string,
  memberId: string,
  name: string,
): Promise<void> {
  await chatProfileRef(eventId, memberId).set(
    { name, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
}

/**
 * 複数の参加者のチャット表示名をまとめて引く（表示時の名前解決用）。
 * 戻り値は memberId → 名前の Map（未設定は入らない）。
 */
export async function getChatProfileNames(
  eventId: string,
  memberIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(memberIds.filter((id) => id))];
  const result = new Map<string, string>();
  await Promise.all(
    unique.map(async (memberId) => {
      const snap = await chatProfileRef(eventId, memberId).get();
      const name = snap.exists ? snap.data()?.name : null;
      if (typeof name === 'string' && name) result.set(memberId, name);
    }),
  );
  return result;
}

function byRecency(a: ChatThread, b: ChatThread): number {
  return (
    b.lastMessageAt.localeCompare(a.lastMessageAt) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.id.localeCompare(b.id)
  );
}

// ─── スレッド ───

export async function getChatThread(
  eventId: string,
  threadId: string,
): Promise<ChatThread | null> {
  const snap = await threadRef(eventId, threadId).get();
  if (!snap.exists) return null;
  return parseChatThread(snap.id, snap.data());
}

/**
 * 同じ相手ペアの「開いている」スレッドを探す。
 * 客ペアは (pairType, memberId, exhibitorId)、参加店↔主催者は
 * (pairType, exhibitorId) で一意になる想定（作成時にここで寄せる）。
 */
export async function findOpenThread(
  eventId: string,
  target: {
    pairType: ChatPairType;
    memberId: string | null;
    exhibitorId: string | null;
  },
): Promise<ChatThread | null> {
  let query: FirebaseFirestore.Query = threadsRef(eventId)
    .where('pairType', '==', target.pairType)
    .where('status', '==', 'open');
  if (target.memberId) query = query.where('memberId', '==', target.memberId);
  if (target.exhibitorId) {
    query = query.where('exhibitorId', '==', target.exhibitorId);
  }
  const snap = await query.limit(10).get();
  const threads = snap.docs
    .map((doc) => parseChatThread(doc.id, doc.data()))
    .filter((t): t is ChatThread => t !== null)
    .filter(
      (t) =>
        t.memberId === target.memberId && t.exhibitorId === target.exhibitorId,
    )
    .sort(byRecency);
  return threads[0] ?? null;
}

export async function createChatThread(
  eventId: string,
  target: {
    pairType: ChatPairType;
    memberId: string | null;
    memberName: string;
    exhibitorId: string | null;
  },
): Promise<ChatThread> {
  const ref = threadsRef(eventId).doc();
  await ref.set({
    pairType: target.pairType,
    memberId: target.memberId,
    memberName: target.memberName,
    exhibitorId: target.exhibitorId,
    status: 'open',
    lastMessageText: '',
    lastSender: '',
    lastMessageAt: FieldValue.serverTimestamp(),
    unreadForMember: 0,
    unreadForOrganizer: 0,
    unreadForExhibitor: 0,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  const created = await getChatThread(eventId, ref.id);
  if (!created) throw new Error('スレッドの作成に失敗しました');
  return created;
}

/** 開いているスレッドがあればそれを、無ければ新規作成して返す。 */
export async function findOrCreateThread(
  eventId: string,
  target: {
    pairType: ChatPairType;
    memberId: string | null;
    memberName: string;
    exhibitorId: string | null;
  },
): Promise<ChatThread> {
  const existing = await findOpenThread(eventId, target);
  if (existing) return existing;
  return createChatThread(eventId, target);
}

/** 参加者本人のスレッド一覧（新しい順）。 */
export async function listThreadsForMember(
  eventId: string,
  memberId: string,
): Promise<ChatThread[]> {
  const snap = await threadsRef(eventId)
    .where('memberId', '==', memberId)
    .limit(200)
    .get();
  return snap.docs
    .map((doc) => parseChatThread(doc.id, doc.data()))
    .filter((t): t is ChatThread => t !== null)
    .sort(byRecency)
    .slice(0, CHAT_THREAD_LIST_LIMIT);
}

/** 主催者の受信箱（客↔主催者＋参加店↔主催者、新しい順）。 */
export async function listThreadsForOrganizer(
  eventId: string,
): Promise<ChatThread[]> {
  const snap = await threadsRef(eventId)
    .orderBy('updatedAt', 'desc')
    .limit(200)
    .get();
  return snap.docs
    .map((doc) => parseChatThread(doc.id, doc.data()))
    .filter((t): t is ChatThread => t !== null)
    .filter(
      (t) =>
        t.pairType === 'member-organizer' ||
        t.pairType === 'exhibitor-organizer',
    )
    .sort(byRecency)
    .slice(0, CHAT_THREAD_LIST_LIMIT);
}

/** 参加店の受信箱（客↔参加店＋参加店↔主催者、新しい順）。 */
export async function listThreadsForExhibitor(
  eventId: string,
  exhibitorId: string,
): Promise<ChatThread[]> {
  const snap = await threadsRef(eventId)
    .where('exhibitorId', '==', exhibitorId)
    .limit(200)
    .get();
  return snap.docs
    .map((doc) => parseChatThread(doc.id, doc.data()))
    .filter((t): t is ChatThread => t !== null)
    .sort(byRecency)
    .slice(0, CHAT_THREAD_LIST_LIMIT);
}

/** AI の返信待ち（客↔主催者で、最後の発言が参加者、新しい順）。 */
export async function listThreadsAwaitingAiReply(
  eventId: string,
  limit: number,
): Promise<ChatThread[]> {
  const threads = await listThreadsForOrganizer(eventId);
  return threads
    .filter(
      (t) =>
        t.pairType === 'member-organizer' &&
        t.status === 'open' &&
        t.lastSender === 'member',
    )
    .slice(0, limit);
}

// ─── 発言 ───

/** 発言を追加し、スレッドの最新発言と未読カウンタを更新する。 */
export async function appendChatMessage(
  eventId: string,
  thread: ChatThread,
  input: { sender: ChatSender; text: string; imageUrl?: string | null },
): Promise<ChatMessage> {
  // 投稿時に翻訳を揃える（プッシュ配信と同じ作法: lib/translate.ts の
  // translateText）。閲覧者は自分の選択言語でそのまま読める。
  // 翻訳の失敗で投稿自体は止めない（失敗時は空マップで保存し、
  // 表示側は原文に倒れる）。画像だけの発言は訳す文が無いので翻訳しない。
  const translations = input.text ? await translateText(input.text) : {};
  const ref = messagesRef(eventId, thread.id).doc();
  const batch = db.batch();
  batch.set(ref, {
    sender: input.sender,
    text: input.text,
    imageUrl: input.imageUrl ?? null,
    translations,
    createdAt: FieldValue.serverTimestamp(),
  });
  const patch: Record<string, unknown> = {
    // 画像だけの発言は一覧プレビューに写真マークを出す
    lastMessageText: input.text || (input.imageUrl ? '📷' : ''),
    lastSender: input.sender,
    lastMessageAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
  // 未読は「相手側」のカウンタを増やす
  if (input.sender === 'member') {
    if (thread.pairType === 'member-exhibitor') {
      patch.unreadForExhibitor = FieldValue.increment(1);
    } else {
      patch.unreadForOrganizer = FieldValue.increment(1);
    }
  } else if (input.sender === 'organizer') {
    if (thread.pairType === 'exhibitor-organizer') {
      patch.unreadForExhibitor = FieldValue.increment(1);
    } else {
      patch.unreadForMember = FieldValue.increment(1);
    }
  } else if (input.sender === 'exhibitor') {
    if (thread.pairType === 'exhibitor-organizer') {
      patch.unreadForOrganizer = FieldValue.increment(1);
    } else {
      patch.unreadForMember = FieldValue.increment(1);
    }
  } else {
    // 'ai' は客↔主催者への返信のみ
    patch.unreadForMember = FieldValue.increment(1);
  }
  // 参加者（または AI）が閉じたスレッドに書いたら開き直す
  if (
    thread.status === 'closed' &&
    (input.sender === 'member' || input.sender === 'ai')
  ) {
    patch.status = 'open';
  }
  batch.update(threadRef(eventId, thread.id), patch);
  await batch.commit();
  const snap = await ref.get();
  const message = parseChatMessage(snap.id, snap.data());
  if (!message) throw new Error('メッセージの保存に失敗しました');
  return message;
}

/** スレッドの発言一覧（古い順）。 */
export async function listChatMessages(
  eventId: string,
  threadId: string,
  limit: number,
): Promise<ChatMessage[]> {
  const snap = await messagesRef(eventId, threadId)
    .orderBy('createdAt', 'desc')
    .limit(limit)
    .get();
  return snap.docs
    .map((doc) => parseChatMessage(doc.id, doc.data()))
    .filter((m): m is ChatMessage => m !== null)
    .reverse();
}

/** スレッドの発言を1件だけ取得する（翻訳キャッシュの確認用）。 */
export async function getThreadMessage(
  eventId: string,
  threadId: string,
  messageId: string,
): Promise<ChatMessage | null> {
  const snap = await messagesRef(eventId, threadId).doc(messageId).get();
  if (!snap.exists) return null;
  return parseChatMessage(snap.id, snap.data());
}

/** オープンチャットの発言を1件だけ取得する（翻訳キャッシュの確認用）。 */
export async function getOpenChatMessageById(
  eventId: string,
  messageId: string,
): Promise<OpenChatMessage | null> {
  const snap = await openMessagesRef(eventId).doc(messageId).get();
  if (!snap.exists) return null;
  return parseOpenChatMessage(snap.id, snap.data());
}

/**
 * 翻訳結果を発言に言語別キャッシュとして保存する。
 * 通常の翻訳は投稿時に揃えて保存される（appendChatMessage /
 * postOpenChatMessage）。これは投稿時にその言語が揃わなかった発言
 * （旧発言・翻訳失敗時）を「翻訳」タップで補うための後付け保存で、
 * 次回からは再翻訳せずこの値を返す。
 */
export async function cacheMessageTranslation(
  eventId: string,
  target:
    | { scope: 'thread'; threadId: string; messageId: string }
    | { scope: 'open'; messageId: string },
  locale: Locale,
  translation: string,
): Promise<void> {
  const ref =
    target.scope === 'thread'
      ? messagesRef(eventId, target.threadId).doc(target.messageId)
      : openMessagesRef(eventId).doc(target.messageId);
  await ref.update({ [`translations.${locale}`]: translation });
}

/** 既読化: 指定した読み手の未読カウンタを 0 にする。 */
export async function markThreadRead(
  eventId: string,
  threadId: string,
  reader: 'member' | 'organizer' | 'exhibitor',
): Promise<void> {
  const field =
    reader === 'member'
      ? 'unreadForMember'
      : reader === 'organizer'
        ? 'unreadForOrganizer'
        : 'unreadForExhibitor';
  await threadRef(eventId, threadId).update({ [field]: 0 });
}

/** スレッドの開閉（主催者・参加店が行う）。 */
export async function setThreadStatus(
  eventId: string,
  threadId: string,
  status: 'open' | 'closed',
): Promise<void> {
  await threadRef(eventId, threadId).update({
    status,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

// ─── オープンチャット ───

export async function postOpenChatMessage(
  eventId: string,
  input: {
    roomId: string;
    memberId: string;
    name: string;
    text: string;
    imageUrl?: string | null;
    /** 投稿者のチャットアイコン（投稿時点の控え）。未設定は null。 */
    posterIconUrl?: string | null;
  },
): Promise<OpenChatMessage> {
  // スレッド発言と同じく、投稿時に翻訳を揃えて発言へ保存する。
  const translations = input.text ? await translateText(input.text) : {};
  const ref = openMessagesRef(eventId).doc();
  await ref.set({
    roomId: input.roomId,
    memberId: input.memberId,
    name: input.name,
    posterIconUrl: input.posterIconUrl ?? null,
    text: input.text,
    imageUrl: input.imageUrl ?? null,
    translations,
    hidden: false,
    createdAt: FieldValue.serverTimestamp(),
  });
  const snap = await ref.get();
  const message = parseOpenChatMessage(snap.id, snap.data());
  if (!message) throw new Error('投稿の保存に失敗しました');
  return message;
}

/** ルームの発言一覧（新しい順）。公開用は非表示を除く。 */
export async function listOpenChatMessages(
  eventId: string,
  roomId: string,
  options?: { includeHidden?: boolean; limit?: number },
): Promise<OpenChatMessage[]> {
  const limit = options?.limit ?? OPEN_CHAT_LIST_LIMIT;
  const snap = await openMessagesRef(eventId)
    .where('roomId', '==', roomId)
    .limit(300)
    .get();
  const messages = snap.docs
    .map((doc) => parseOpenChatMessage(doc.id, doc.data()))
    .filter((m): m is OpenChatMessage => m !== null && m.roomId === roomId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const visible = options?.includeHidden
    ? messages
    : messages.filter((m) => !m.hidden);
  return visible.slice(0, limit);
}

/**
 * オープンチャットの発言を1件取得する（友達申請の相手をサーバー側で
 * 特定するため。投稿者 memberId はクライアントへ出さない）。
 */
export async function getOpenChatMessage(
  eventId: string,
  messageId: string,
): Promise<OpenChatMessage | null> {
  const snap = await openMessagesRef(eventId).doc(messageId).get();
  return snap.exists ? parseOpenChatMessage(snap.id, snap.data()) : null;
}

/** モデレーション: 発言の表示／非表示を切り替える。 */
export async function setOpenChatMessageHidden(
  eventId: string,
  messageId: string,
  hidden: boolean,
): Promise<boolean> {
  const ref = openMessagesRef(eventId).doc(messageId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.update({ hidden });
  return true;
}

// ─── レート制限 ───

/**
 * 投稿レート制限を消費する。許可なら true、超過なら
 * retryAfterSeconds を返す（lib/event-chat.ts の純粋判定を使用）。
 */
export async function consumeChatPostQuota(
  eventId: string,
  memberId: string,
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  const ref = db
    .collection('events')
    .doc(eventId)
    .collection(CHAT_RATE_LIMITS_COLLECTION)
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

// ─── 参加店のチャット有効化フラグ（有料モード用） ───

/** 参加店ドキュメントの chatActive フラグを読む。 */
export async function getExhibitorChatActive(
  eventId: string,
  exhibitorId: string,
): Promise<boolean> {
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .get();
  return snap.exists && snap.data()?.chatActive === true;
}

/**
 * 参加者向けチャットの相手として出せる参加店か。
 * 協賛・閉店・掲載停止・非掲載の店は、ハブに出ない店として扱い、
 * 直接 API を叩かれても新規スレッドや投稿を受け付けない。
 */
export async function isChatShopListed(
  eventId: string,
  exhibitorId: string,
): Promise<boolean> {
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .get();
  if (!snap.exists) return false;
  const data = snap.data() ?? {};
  if (data.kind === 'advertiser') return false;
  if (typeof data.closedAt === 'string' && data.closedAt) return false;
  if (typeof data.delistedAt === 'string' && data.delistedAt) return false;
  if (data.billingSuspended === true) return false;
  const profile =
    typeof data.profile === 'object' && data.profile !== null
      ? (data.profile as Record<string, unknown>)
      : null;
  return profile?.published !== false;
}

/** 参加店ドキュメントの chatActive フラグを書き換える。 */
export async function setExhibitorChatActive(
  eventId: string,
  exhibitorId: string,
  active: boolean,
): Promise<boolean> {
  const ref = db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.update({ chatActive: active });
  return true;
}
