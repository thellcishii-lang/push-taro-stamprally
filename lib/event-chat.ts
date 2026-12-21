// lib/event-chat.ts
// Push-taro スタンプラリー のチャット（問い合わせチャット／オープンチャット）の
// モデルと純粋関数、および返信プッシュ通知。
//
// 仕様（2026-12-04 石井さん決定。初詣で試し、町おこしを経て移植）:
// - チャットは2種類: ①問い合わせチャット（1対1・非公開）
//   ②オープンチャット（全員が読み書きできる公開ルーム）。
// - 相手ペアは3つ: 客↔主催者、客↔参加店、参加店↔主催者。
//   それぞれにオンオフがあり、マスター＋表示（画面を出すか）も
//   siteSettings.chat（lib/event-site.ts）で切り替える。
// - 非同期（LINE 形式）で、主催者・参加店が返信したら参加者へ
//   プッシュ通知する。当初は文字だけだったが、2026-12-05 の
//   石井さん指示で画像メッセージ（＋ボタンからカメラ／写真）を追加。
//   発言の翻訳は投稿時に Cloud Translation で全対応言語へ訳して
//   発言へ一緒に保存し（プッシュ配信と同じ作法）、閲覧者は自分の
//   選択言語の文をそのまま読む。投稿時に揃わなかった言語だけ、
//   「翻訳」タップのオンデマンド翻訳で補い、結果を発言に
//   言語別キャッシュする。
// - 主催者の AI が AI編集キー経由で自動返信できる（送信者は 'ai'
//   として明示し、画面でも AI 返信と分かるようにする）。
// - 身元は端末認証の memberId のみ。名前・電話番号は集めない
//   （表示名は任意入力で、投稿と同じ作法）。
//
// データ配置（events/{eventId} 配下）:
// - chatThreads/{threadId}: 問い合わせのスレッド（相手ペア単位）
// - chatThreads/{threadId}/messages/{messageId}: その発言
// - openChatMessages/{messageId}: オープンチャットの発言（roomId で区別）
// - chatRateLimits/{memberId}: 投稿レート制限のカウンタ
// 読み書きの実体は lib/event-chat-store.ts。ここは検証・変換と
// プッシュ送信（mock テスト可能な形）だけを持つ。

import { db, messaging } from './firebase-admin';
import { isPortalEventMuted } from './portal';
import { subscriberTokens } from './event-register';
import { SUPPORTED_LOCALES, type Locale } from './i18n';
import type { SiteChatSettings } from './event-site';

export const CHAT_THREADS_COLLECTION = 'chatThreads';
export const CHAT_MESSAGES_SUBCOLLECTION = 'messages';
export const OPEN_CHAT_MESSAGES_COLLECTION = 'openChatMessages';
export const CHAT_RATE_LIMITS_COLLECTION = 'chatRateLimits';
/** 参加者のチャット用プロフィール（アイコン画像）の置き場所（memberId がドキュメント ID）。 */
export const CHAT_PROFILES_COLLECTION = 'chatProfiles';

/** 本文の文字数上限（問い合わせ・オープン共通）。 */
export const MAX_CHAT_MESSAGE_LENGTH = 1000;
/** 表示名の文字数上限（投稿と同じ 20 文字）。 */
export const MAX_CHAT_NAME_LENGTH = 20;
/** スレッド一覧の取得上限（新しい順）。 */
export const CHAT_THREAD_LIST_LIMIT = 50;
/** 1スレッドで返す発言の上限（新しい順に取り、表示は古い順）。 */
export const CHAT_MESSAGE_LIST_LIMIT = 100;
/** オープンチャットで返す発言の上限（新しい順）。 */
export const OPEN_CHAT_LIST_LIMIT = 100;
/** 特設サイトの公開フィードで返すオープンチャット発言の上限（SNS 枠と同じ50件）。 */
export const MAX_PUBLIC_OPEN_CHAT_MESSAGES = 50;
/** 投稿レート制限: 1分あたりの上限（スレッド・オープン合算）。 */
export const CHAT_POST_RATE_LIMIT_PER_MINUTE = 20;
/** AI が「返信待ち」として受け取るスレッドの上限。 */
export const AI_CHAT_THREAD_LIST_LIMIT = 20;

/** 相手ペアの種類。 */
export type ChatPairType =
  | 'member-organizer'
  | 'member-exhibitor'
  | 'exhibitor-organizer';

/** 発言者。'ai' は主催者の AI（AI編集キー経由の自動返信）。 */
export type ChatSender = 'member' | 'organizer' | 'exhibitor' | 'ai';

export interface ChatThread {
  id: string;
  pairType: ChatPairType;
  /** 客ペアのときの参加者。exhibitor-organizer では null */
  memberId: string | null;
  /** 参加者の表示名（任意入力の控え。表示用） */
  memberName: string;
  /** 参加店ペアのときの参加店 ID。member-organizer では null */
  exhibitorId: string | null;
  status: 'open' | 'closed';
  lastMessageText: string;
  lastSender: ChatSender | '';
  lastMessageAt: string;
  unreadForMember: number;
  unreadForOrganizer: number;
  unreadForExhibitor: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  sender: ChatSender;
  text: string;
  /** 画像メッセージの画像 URL。テキストだけの発言は null。 */
  imageUrl: string | null;
  /**
   * 投稿時に全対応言語へ訳した翻訳（言語別）。原文の言語には
   * 原文そのものが入る。閲覧者は自分の選択言語の文を表示し、
   * その言語が無い発言は原文で読む。投稿時に揃わなかった言語は
   * 「翻訳」タップのオンデマンド翻訳で後から足される
   * （cacheMessageTranslation が同じ場所へ保存する）。
   */
  translations: Partial<Record<Locale, string>>;
  createdAt: string;
}

export interface OpenChatMessage {
  id: string;
  /** 'site' = サイト全体のルーム。それ以外は参加店 ID */
  roomId: string;
  memberId: string;
  name: string;
  /**
   * 投稿者のチャットアイコン画像 URL（投稿時点の控え）。
   * 未設定（旧ドキュメント含む）は null で、表示側は既定の絵文字に倒す。
   */
  posterIconUrl: string | null;
  text: string;
  /** 画像メッセージの画像 URL。テキストだけの発言は null。 */
  imageUrl: string | null;
  /** 投稿時の翻訳（ChatMessage と同じ作法）。 */
  translations: Partial<Record<Locale, string>>;
  hidden: boolean;
  createdAt: string;
}

/** サイト全体のオープンチャットのルーム ID。 */
export const SITE_OPEN_ROOM_ID = 'site';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function toIso(value: unknown): string {
  if (typeof value === 'string') return value;
  const ts = value as { toDate?: () => Date } | null;
  return ts && typeof ts.toDate === 'function'
    ? ts.toDate().toISOString()
    : '';
}

function parseCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

// ─── 検証（保存時） ───

/** 保存時検証: 発言本文。必須・上限あり。 */
export function normalizeChatMessageText(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('メッセージを入力してください');
  }
  const text = input.trim();
  if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
    throw new Error(`メッセージは${MAX_CHAT_MESSAGE_LENGTH}文字までです`);
  }
  return text;
}

/** 画像 URL の検証（https の文字列だけ。長さ上限つき）。 */
export function parseChatImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (!value.startsWith('https://') || value.length > 2048) return null;
  return value;
}

/** 翻訳キャッシュの読み取り（対応言語の文字列だけを拾う）。 */
export function parseChatTranslations(
  value: unknown,
): Partial<Record<Locale, string>> {
  const record = asRecord(value);
  if (!record) return {};
  const result: Partial<Record<Locale, string>> = {};
  for (const locale of SUPPORTED_LOCALES) {
    const text = record[locale];
    if (typeof text === 'string' && text) result[locale] = text;
  }
  return result;
}

export interface NormalizedChatMessageInput {
  text: string;
  imageUrl: string | null;
}

/**
 * 発言の入力検証（画像対応版・純粋関数）。
 * 本文と画像の少なくとも一方が必要。本文は空でもよい（画像のみ）が、
 * ある場合は上限まで。画像はアップロード済みの https URL のみ。
 */
export function normalizeChatMessageInput(
  input: unknown,
): NormalizedChatMessageInput {
  const record = asRecord(input);
  if (!record) throw new Error('リクエスト形式が不正です');
  let text = '';
  if (record.text !== undefined && record.text !== null && record.text !== '') {
    text = normalizeChatMessageText(record.text);
  }
  let imageUrl: string | null = null;
  if (record.imageUrl !== undefined && record.imageUrl !== null) {
    imageUrl = parseChatImageUrl(record.imageUrl);
    if (!imageUrl) throw new Error('画像の形式が不正です');
  }
  if (!text && !imageUrl) {
    throw new Error('メッセージを入力してください');
  }
  return { text, imageUrl };
}

// ─── チャット画像のアップロード検証 ───

/** チャット画像の上限サイズ（SNS 投稿写真と同じ 5MB）。 */
export const CHAT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

const CHAT_IMAGE_TYPES: ReadonlyMap<string, string> = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export type ValidateChatImageResult =
  | { ok: true; extension: string }
  | { ok: false; error: string };

/**
 * チャット画像の検証（純粋関数）。対応形式（jpg/png/webp）と
 * サイズ上限だけを見る（SNS 投稿写真の検証と同じ形）。
 */
export function validateChatImage(input: {
  contentType: unknown;
  size: unknown;
}): ValidateChatImageResult {
  const extension =
    typeof input.contentType === 'string'
      ? CHAT_IMAGE_TYPES.get(input.contentType)
      : undefined;
  if (!extension) {
    return { ok: false, error: '対応していない画像形式です（jpg / png / webp）' };
  }
  if (
    typeof input.size !== 'number' ||
    !Number.isFinite(input.size) ||
    input.size <= 0
  ) {
    return { ok: false, error: '画像のサイズが不正です' };
  }
  if (input.size > CHAT_IMAGE_MAX_BYTES) {
    return { ok: false, error: '画像は5MBまでです' };
  }
  return { ok: true, extension };
}

/** チャット画像の保存先パス。 */
export function chatImageStoragePath(eventId: string, fileName: string): string {
  return `events/${eventId}/chat-images/${fileName}`;
}

/**
 * 保存時検証: チャットアイコン画像の URL（任意）。
 * 未指定・空は「アイコンなし」（null）。値がある場合は画像 URL と
 * 同じ規則（https の文字列・長さ上限）で検証する。
 * 参加者・主催者・参加店の3ロールで同じ規則を使う。
 */
export function normalizeChatIconUrl(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error('アイコン画像の形式が不正です');
  }
  const url = input.trim();
  if (!url) return null;
  const parsed = parseChatImageUrl(url);
  if (!parsed) throw new Error('アイコン画像の形式が不正です');
  return parsed;
}

/** 読み取り用: チャットアイコン画像の URL。壊れた値は null に倒す。 */
export function parseChatIconUrl(value: unknown): string | null {
  return parseChatImageUrl(value);
}

/** 保存時検証: 表示名（任意）。空は空文字のまま（表示側が「参加者さん」に倒す）。 */
export function normalizeChatName(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error('表示名の形式が不正です');
  const name = input.trim();
  if (name.length > MAX_CHAT_NAME_LENGTH) {
    throw new Error(`表示名は${MAX_CHAT_NAME_LENGTH}文字までです`);
  }
  return name;
}

// ─── 読み取り（防御的変換） ───

const CHAT_PAIR_TYPES: readonly ChatPairType[] = [
  'member-organizer',
  'member-exhibitor',
  'exhibitor-organizer',
];
const CHAT_SENDERS: readonly ChatSender[] = [
  'member',
  'organizer',
  'exhibitor',
  'ai',
];

export function parseChatThread(
  id: string,
  data: Record<string, unknown> | null | undefined,
): ChatThread | null {
  const record = asRecord(data);
  if (!record) return null;
  if (!CHAT_PAIR_TYPES.includes(record.pairType as ChatPairType)) return null;
  return {
    id,
    pairType: record.pairType as ChatPairType,
    memberId:
      typeof record.memberId === 'string' && record.memberId
        ? record.memberId
        : null,
    memberName:
      typeof record.memberName === 'string'
        ? record.memberName.slice(0, MAX_CHAT_NAME_LENGTH)
        : '',
    exhibitorId:
      typeof record.exhibitorId === 'string' && record.exhibitorId
        ? record.exhibitorId
        : null,
    status: record.status === 'closed' ? 'closed' : 'open',
    lastMessageText:
      typeof record.lastMessageText === 'string'
        ? record.lastMessageText.slice(0, MAX_CHAT_MESSAGE_LENGTH)
        : '',
    lastSender: CHAT_SENDERS.includes(record.lastSender as ChatSender)
      ? (record.lastSender as ChatSender)
      : '',
    lastMessageAt: toIso(record.lastMessageAt) || toIso(record.updatedAt),
    unreadForMember: parseCount(record.unreadForMember),
    unreadForOrganizer: parseCount(record.unreadForOrganizer),
    unreadForExhibitor: parseCount(record.unreadForExhibitor),
    createdAt: toIso(record.createdAt),
    updatedAt: toIso(record.updatedAt),
  };
}

export function parseChatMessage(
  id: string,
  data: Record<string, unknown> | null | undefined,
): ChatMessage | null {
  const record = asRecord(data);
  if (!record) return null;
  if (!CHAT_SENDERS.includes(record.sender as ChatSender)) return null;
  const text =
    typeof record.text === 'string'
      ? record.text.trim().slice(0, MAX_CHAT_MESSAGE_LENGTH)
      : '';
  const imageUrl = parseChatImageUrl(record.imageUrl);
  // 本文も画像も無い発言は壊れたデータとして捨てる
  if (!text && !imageUrl) return null;
  return {
    id,
    sender: record.sender as ChatSender,
    text,
    imageUrl,
    translations: parseChatTranslations(record.translations),
    createdAt: toIso(record.createdAt),
  };
}

export function parseOpenChatMessage(
  id: string,
  data: Record<string, unknown> | null | undefined,
): OpenChatMessage | null {
  const record = asRecord(data);
  if (!record) return null;
  const text =
    typeof record.text === 'string'
      ? record.text.trim().slice(0, MAX_CHAT_MESSAGE_LENGTH)
      : '';
  const imageUrl = parseChatImageUrl(record.imageUrl);
  if (!text && !imageUrl) return null;
  return {
    id,
    roomId: typeof record.roomId === 'string' && record.roomId ? record.roomId : '',
    memberId:
      typeof record.memberId === 'string' ? record.memberId : '',
    name:
      typeof record.name === 'string'
        ? record.name.slice(0, MAX_CHAT_NAME_LENGTH)
        : '',
    posterIconUrl: parseChatIconUrl(record.posterIconUrl),
    text,
    imageUrl,
    translations: parseChatTranslations(record.translations),
    hidden: record.hidden === true,
    createdAt: toIso(record.createdAt),
  };
}

// ─── レート制限（純粋関数） ───

export interface ChatRateState {
  /** 現在の1分ウィンドウの開始時刻（epoch ms）。0 = 未開始 */
  windowStartMs: number;
  count: number;
}

export function emptyChatRateState(): ChatRateState {
  return { windowStartMs: 0, count: 0 };
}

export function readChatRateState(
  data: Record<string, unknown> | null | undefined,
): ChatRateState {
  const record = asRecord(data);
  if (!record) return emptyChatRateState();
  return {
    windowStartMs:
      typeof record.windowStartMs === 'number' &&
      Number.isFinite(record.windowStartMs)
        ? record.windowStartMs
        : 0,
    count: parseCount(record.count),
  };
}

/**
 * 投稿可否の判定（純粋関数）。許可なら次の状態を、超過なら
 * retryAfterSeconds を返す。ウィンドウは固定1分。
 */
export function evaluateChatPostQuota(
  state: ChatRateState,
  nowMs: number,
  limit: number = CHAT_POST_RATE_LIMIT_PER_MINUTE,
): { allowed: true; next: ChatRateState } | { allowed: false; retryAfterSeconds: number } {
  const windowMs = 60_000;
  if (state.windowStartMs <= 0 || nowMs - state.windowStartMs >= windowMs) {
    return { allowed: true, next: { windowStartMs: nowMs, count: 1 } };
  }
  if (state.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((state.windowStartMs + windowMs - nowMs) / 1000),
      ),
    };
  }
  return {
    allowed: true,
    next: { windowStartMs: state.windowStartMs, count: state.count + 1 },
  };
}

// ─── 利用可否の判定（純粋関数） ───

/**
 * その参加店のページで客↔参加店チャットが使えるか。
 * - マスター＋shopMode が前提。free は全店、paid は参加店ごとの
 *   有効化フラグ（chatActive）が立った店だけ。
 */
export function shopChatAvailable(
  chat: SiteChatSettings,
  exhibitorChatActive: boolean,
): boolean {
  if (!chat.enabled) return false;
  if (chat.shopMode === 'free') return true;
  if (chat.shopMode === 'paid') return exhibitorChatActive;
  return false;
}

/** その参加店のオープンチャットが使えるか（客↔参加店と同じ出し方に連動）。 */
export function shopOpenChatAvailable(
  chat: SiteChatSettings,
  exhibitorChatActive: boolean,
): boolean {
  return chat.shopOpenEnabled && shopChatAvailable(chat, exhibitorChatActive);
}

// ─── 返信プッシュ通知 ───

/**
 * 問い合わせへの返信を参加者へプッシュで知らせる。
 * 宛先は subscribers/{memberId} の全トークン（開く場所ごとに別）。
 * ポータルで通知オフの端末には送らない。失敗しても返信自体は成立
 * させるため、例外は握って成否だけ返す（呼び出し側は無視してよい）。
 * FCM が無効と返したトークン（アイコン削除などで死んだ分）は
 * 購読レコードから外し、死んだ宛先へ送り続けない。
 */
export async function notifyMemberOfChatReply(
  eventId: string,
  memberId: string,
  input: { title: string; body: string },
): Promise<boolean> {
  try {
    const ref = db
      .collection('events')
      .doc(eventId)
      .collection('subscribers')
      .doc(memberId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    const tokens = subscriberTokens(snap.data());
    if (tokens.length === 0) return false;
    // ミュート判定に失敗したときは送らない側（オフ側）に倒す
    const muted = await isPortalEventMuted(memberId, eventId).catch(
      () => true,
    );
    if (muted) return false;
    let delivered = false;
    const invalidTokens: string[] = [];
    for (const token of tokens) {
      try {
        await messaging.send({
          token,
          notification: { title: input.title, body: input.body },
          data: { kind: 'chat-reply', eventId },
        });
        delivered = true;
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code)
            : '';
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          invalidTokens.push(token);
        } else {
          console.warn('[chat] 返信プッシュをスキップ:', error);
        }
      }
    }
    if (invalidTokens.length > 0) {
      const remaining = tokens.filter(
        (token) => !invalidTokens.includes(token),
      );
      await ref
        .update({
          fcmTokens: remaining,
          fcmToken: remaining[remaining.length - 1] ?? '',
        })
        .catch((error) =>
          console.warn('[chat] 無効トークンの整理をスキップ:', error),
        );
    }
    return delivered;
  } catch (error) {
    console.warn('[chat] 返信プッシュをスキップ:', error);
    return false;
  }
}
