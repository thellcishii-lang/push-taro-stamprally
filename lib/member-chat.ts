// lib/member-chat.ts
// 参加者同士（参加者↔参加者）のチャットの土台と、ラリー終了後も
// ポータルに残るチャットのモデル・純粋関数。
//
// 設計（2026-12-08 石井さん決定）:
// - このチャットが土台になる。参加者がポータル連携すると、ポータル側で
//   他のラリー等のチャットも集約でき、本人のチャットは全部ポータルに
//   出てくる。つまりチャットの当事者の正は「共通会員のキー」に寄せる。
// - 身元の解決順:
//   1. 本人キーは端末認証の memberId（端末 uid の SHA-256 ハッシュ）。
//      スタンプラリーアプリ内ではどのラリーでも同じ値になる（アプリ単位の身元）。
//   2. 共通ポータル（本家）の連携キー identityKey は、この memberId
//      そのもの（lib/portal-link-shared.ts の契約: 本人キー = memberId、
//      個人情報は渡さない）。ポータル連携済みの本人については、ポータル
//      側の共通会員がこのキーを束ねるため、チャットの当事者キーも
//      この値に統一する（resolveChatIdentity）。
//   3. 連携していない本人は memberId のまま。従来のラリー内チャット
//      （客↔主催者・客↔参加店・参加店↔主催者・オープン）は一切変えない。
// - 参加者同士のスレッドはラリーの外（トップレベル）に置く:
//   memberChatThreads/{pairKey} + messages サブコレクション。
//   pairKey は2人の identityKey を辞書順に並べてつないだ決定的な ID で、
//   どちらから開いても同じスレッドに寄る。ラリー配下に置かないため、
//   ラリーの終了処理（全消し）でも消えず、ラリーをまたいで続く。
// - つながりの規則（2026-12-10 友達機能）: 新しい1対1スレッドは、
//   QR 即接続または承諾済みの友達申請でつながった相手とだけ開ける。
//   友達機能より前からあるスレッドはそのまま使える。参加ラリーの
//   重なりはスレッド作成時の控え（sharedEventIds）として残す。
// - ラリー終了時の保持: 終了処理の全消しでは、ポータル連携済みの
//   本人の問い合わせチャット（客↔主催者・客↔参加店）だけは消さず、
//   トップレベルの portalChatThreads へ写して残す（lib/portal-chat-archive.ts）。
//   ここで言う「ポータル連携済み」はスタンプラリー側で判定できる範囲で、
//   ポータルプロフィール（portalProfiles/{memberId}）を持つ本人を指す。
//   本家側の連携状態そのものは本家にしか無く、スタンプラリー側からは読めない。
//   お店・主催者の画面やアイコンはラリーと一緒に無くなるが、
//   チャットだけはこの控えとしてポータル側に残る（ポータル側の
//   集約表示は本家リポジトリの残作業）。
//
// 読み書きの実体は lib/member-chat-store.ts（参加者同士）と
// lib/portal-chat-archive.ts（終了時の保持）。ここは検証・変換だけ。
import type { Locale } from './i18n';
import {
  parseChatImageUrl,
  parseChatTranslations,
} from './event-chat';

/** 参加者同士のスレッド（トップレベル）。 */
export const MEMBER_CHAT_THREADS_COLLECTION = 'memberChatThreads';
/** 参加者同士のスレッドの発言サブコレクション。 */
export const MEMBER_CHAT_MESSAGES_SUBCOLLECTION = 'messages';
/** 参加者同士チャットの投稿レート制限（memberId がドキュメント ID）。 */
export const MEMBER_CHAT_RATE_LIMITS_COLLECTION = 'memberChatRateLimits';
/** 終了時に保持する問い合わせチャットの控え（トップレベル）。 */
export const PORTAL_CHAT_THREADS_COLLECTION = 'portalChatThreads';
/** 保持控えの発言サブコレクション。 */
export const PORTAL_CHAT_MESSAGES_SUBCOLLECTION = 'messages';

/** 参加者同士のスレッド一覧の取得上限（新しい順）。 */
export const MEMBER_CHAT_THREAD_LIST_LIMIT = 50;
/** 1スレッドで返す発言の上限（新しい順に取り、表示は古い順）。 */
export const MEMBER_CHAT_MESSAGE_LIST_LIMIT = 100;

// ─── 身元の解決 ───

/**
 * チャットの当事者としての本人。
 * memberId と identityKey は現行の契約では同値（連携キーが memberId
 * そのもの）だが、将来ポータル側の共通会員 ID へ寄せる場合に備えて
 * 2つを分けて持つ。当事者の照合・スレッドのキーは identityKey で行う。
 */
export interface ChatIdentity {
  /** 端末認証の memberId（このアプリでの本人キー）。 */
  memberId: string;
  /** 共通ポータルと共通の当事者キー。現行契約では memberId と同値。 */
  identityKey: string;
}

/** 本人キーとして使える文字列か（空でない・長すぎない）。 */
export function isChatIdentityKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

/**
 * memberId からチャットの当事者を解決する（純粋関数）。
 * 引けない（空・不正）場合は null（= 認証エラー扱い）。
 * 解決順はファイル冒頭の設計のとおり: memberId を本人キーとし、
 * 共通ポータルの連携キーも同じ値を指す。
 */
export function resolveChatIdentity(memberId: unknown): ChatIdentity | null {
  if (!isChatIdentityKey(memberId)) return null;
  return { memberId, identityKey: memberId };
}

// ─── つながりの規則 ───

/**
 * 2人の参加ラリーの重なり（純粋関数）。
 * 重なりが1つでもあれば「つながっている」相手としてチャットを開ける。
 * 戻り値は重なった eventId（重複なし・辞書順）。
 */
export function sharedEventIds(
  eventIdsA: readonly string[],
  eventIdsB: readonly string[],
): string[] {
  const setB = new Set(eventIdsB);
  const shared = [...new Set(eventIdsA)].filter((id) => setB.has(id));
  return shared.sort();
}

/** 2人がチャットを開けるつながりか（参加ラリーの重なりがあるか）。 */
export function membersConnected(
  eventIdsA: readonly string[],
  eventIdsB: readonly string[],
): boolean {
  return sharedEventIds(eventIdsA, eventIdsB).length > 0;
}

// ─── スレッドのキー ───

/**
 * 2人の当事者キーからスレッド ID を決める（純粋関数・決定的）。
 * 辞書順に並べてつなぐため、どちらから開いても同じ ID になる。
 * 自分自身とのペア・不正なキーは例外にする（呼び出し側で検証済みの前提を守る）。
 */
export function memberPairThreadId(
  identityKeyA: string,
  identityKeyB: string,
): string {
  if (!isChatIdentityKey(identityKeyA) || !isChatIdentityKey(identityKeyB)) {
    throw new Error('チャットの相手が不正です');
  }
  if (identityKeyA === identityKeyB) {
    throw new Error('自分自身とはチャットできません');
  }
  const [lo, hi] =
    identityKeyA < identityKeyB
      ? [identityKeyA, identityKeyB]
      : [identityKeyB, identityKeyA];
  return `${lo}__${hi}`;
}

/** ペアを辞書順に並べた2要素（スレッドの memberIds の正の形）。 */
export function sortedMemberPair(
  identityKeyA: string,
  identityKeyB: string,
): [string, string] {
  memberPairThreadId(identityKeyA, identityKeyB); // 検証（例外はそのまま）
  return identityKeyA < identityKeyB
    ? [identityKeyA, identityKeyB]
    : [identityKeyB, identityKeyA];
}

// ─── 参加者同士のスレッド ───

export interface MemberChatThread {
  id: string;
  /** 当事者2人の identityKey（辞書順）。 */
  memberIds: [string, string];
  /** 表示名の控え（identityKey → 名前）。ポータルプロフィールが正で、これは控え。 */
  names: Record<string, string>;
  /** つながりの根拠になった参加ラリー（作成時の控え）。 */
  sharedEventIds: string[];
  lastMessageText: string;
  /** 最後に発言した当事者の identityKey。発言が無ければ空文字。 */
  lastSenderMemberId: string;
  lastMessageAt: string;
  /** 未読数（identityKey → 件数）。 */
  unreadByMember: Record<string, number>;
  /** 友達削除で一覧・会話画面から隠す当事者。履歴自体は消さない。 */
  hiddenForMemberIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface MemberChatMessage {
  id: string;
  /** 発言した当事者の identityKey。 */
  senderMemberId: string;
  text: string;
  imageUrl: string | null;
  /** 投稿時に全対応言語へ訳した翻訳（問い合わせチャットと同じ作法）。 */
  translations: Partial<Record<Locale, string>>;
  createdAt: string;
}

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

function parseNames(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (!record) return {};
  const result: Record<string, string> = {};
  for (const [key, name] of Object.entries(record)) {
    if (typeof name === 'string' && name) result[key] = name.slice(0, 30);
  }
  return result;
}

function parseUnread(value: unknown): Record<string, number> {
  const record = asRecord(value);
  if (!record) return {};
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(record)) {
    const parsed = parseCount(count);
    if (parsed > 0) result[key] = parsed;
  }
  return result;
}

function parseStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v !== '');
}

/** Firestore のデータを MemberChatThread に寄せる。ペアとして壊れていたら null。 */
export function parseMemberChatThread(
  id: string,
  data: Record<string, unknown> | null | undefined,
): MemberChatThread | null {
  const record = asRecord(data);
  if (!record) return null;
  const memberIds = parseStringList(record.memberIds).filter(
    isChatIdentityKey,
  );
  if (memberIds.length !== 2 || memberIds[0] === memberIds[1]) return null;
  const sorted = [...memberIds].sort() as [string, string];
  return {
    id,
    memberIds: sorted,
    names: parseNames(record.names),
    sharedEventIds: parseStringList(record.sharedEventIds),
    lastMessageText:
      typeof record.lastMessageText === 'string'
        ? record.lastMessageText
        : '',
    lastSenderMemberId:
      typeof record.lastSenderMemberId === 'string'
        ? record.lastSenderMemberId
        : '',
    lastMessageAt: toIso(record.lastMessageAt) || toIso(record.updatedAt),
    unreadByMember: parseUnread(record.unreadByMember),
    hiddenForMemberIds: parseStringList(record.hiddenForMemberIds).filter(
      (memberId) => sorted.includes(memberId),
    ),
    createdAt: toIso(record.createdAt),
    updatedAt: toIso(record.updatedAt),
  };
}

/** Firestore のデータを MemberChatMessage に寄せる。本文も画像も無ければ null。 */
export function parseMemberChatMessage(
  id: string,
  data: Record<string, unknown> | null | undefined,
): MemberChatMessage | null {
  const record = asRecord(data);
  if (!record) return null;
  if (!isChatIdentityKey(record.senderMemberId)) return null;
  const text = typeof record.text === 'string' ? record.text.trim() : '';
  const imageUrl = parseChatImageUrl(record.imageUrl);
  if (!text && !imageUrl) return null;
  return {
    id,
    senderMemberId: record.senderMemberId,
    text,
    imageUrl,
    translations: parseChatTranslations(record.translations),
    createdAt: toIso(record.createdAt),
  };
}

/** スレッドの相手の identityKey。自分が当事者でなければ null。 */
export function otherMemberId(
  thread: Pick<MemberChatThread, 'memberIds'>,
  myIdentityKey: string,
): string | null {
  if (thread.memberIds[0] === myIdentityKey) return thread.memberIds[1];
  if (thread.memberIds[1] === myIdentityKey) return thread.memberIds[0];
  return null;
}

/** 自分の未読数。 */
export function memberThreadUnread(
  thread: Pick<MemberChatThread, 'unreadByMember'>,
  myIdentityKey: string,
): number {
  return parseCount(thread.unreadByMember[myIdentityKey]);
}

// ─── 終了時に保持する問い合わせチャットの控え ───

/**
 * 終了処理で消さずに残す問い合わせチャットの控え（トップレベル）。
 * ラリー・お店・主催者の画面は無くなるため、表示に必要な名前は
 * 控えへ写した時点の値をそのまま持つ（ポータル側の集約表示用）。
 */
export interface PortalChatThread {
  id: string;
  /** チャットの当事者（参加者）の identityKey。ポータル側はこのキーで束ねる。 */
  memberId: string;
  /** 参加者の表示名（写した時点の控え）。 */
  memberName: string;
  pairType: 'member-organizer' | 'member-exhibitor';
  exhibitorId: string | null;
  /** 参加店名（写した時点の控え。参加店ペアでなければ null）。 */
  exhibitorName: string | null;
  /** 元のラリー。 */
  eventId: string;
  /** ラリー名（写した時点の控え）。 */
  eventName: string;
  lastMessageText: string;
  lastSender: string;
  lastMessageAt: string;
  unreadForMember: number;
  /** 保持した時刻（ISO文字列）。 */
  archivedAt: string;
  createdAt: string;
  updatedAt: string;
}

/** Firestore のデータを PortalChatThread に寄せる。壊れていたら null。 */
export function parsePortalChatThread(
  id: string,
  data: Record<string, unknown> | null | undefined,
): PortalChatThread | null {
  const record = asRecord(data);
  if (!record) return null;
  if (!isChatIdentityKey(record.memberId)) return null;
  if (
    record.pairType !== 'member-organizer' &&
    record.pairType !== 'member-exhibitor'
  ) {
    return null;
  }
  if (typeof record.eventId !== 'string' || !record.eventId) return null;
  return {
    id,
    memberId: record.memberId,
    memberName:
      typeof record.memberName === 'string' ? record.memberName : '',
    pairType: record.pairType,
    exhibitorId:
      typeof record.exhibitorId === 'string' && record.exhibitorId
        ? record.exhibitorId
        : null,
    exhibitorName:
      typeof record.exhibitorName === 'string' && record.exhibitorName
        ? record.exhibitorName
        : null,
    eventId: record.eventId,
    eventName: typeof record.eventName === 'string' ? record.eventName : '',
    lastMessageText:
      typeof record.lastMessageText === 'string'
        ? record.lastMessageText
        : '',
    lastSender:
      typeof record.lastSender === 'string' ? record.lastSender : '',
    lastMessageAt: toIso(record.lastMessageAt) || toIso(record.updatedAt),
    unreadForMember: parseCount(record.unreadForMember),
    archivedAt: toIso(record.archivedAt),
    createdAt: toIso(record.createdAt),
    updatedAt: toIso(record.updatedAt),
  };
}
