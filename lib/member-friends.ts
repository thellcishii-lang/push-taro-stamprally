// lib/member-friends.ts
// 参加者同士の友達関係のモデルと純粋関数。
//
// 設計（2026-12-10 石井さん決定）:
// - QR を読み取った場合は申請を挟まず即つながる。
// - 全体チャットからは友達申請を送り、相手が承諾して初めてつながる。
// - 友達申請を受けるかどうかは本人設定で、既定はオフ。QR の即接続は
//   申請ではないため、この設定では止めない。
// - 友達を削除すると、関係は1ドキュメントで持つため両者から同時に消える。
//   過去の会話自体は消さず、スレッドを両者から非表示にする
//   （再びつながれば同じ会話に戻れる）。
import { parseChatImageUrl } from './event-chat';
import { isChatIdentityKey, memberPairThreadId } from './member-chat';

/** 友達関係（トップレベル。pairKey がドキュメント ID）。 */
export const MEMBER_FRIENDSHIPS_COLLECTION = 'memberFriendships';
/** 友達申請の受付設定と QR コード（トップレベル。memberId が ID）。 */
export const MEMBER_FRIEND_SETTINGS_COLLECTION = 'memberFriendSettings';

export type MemberFriendshipStatus = 'pending' | 'accepted';
export type MemberFriendshipSource = 'qr' | 'request';

export interface MemberFriendship {
  id: string;
  memberIds: [string, string];
  status: MemberFriendshipStatus;
  /** 申請した本人。QR 即接続では読み取った本人。 */
  requestedBy: string;
  source: MemberFriendshipSource;
  /** 表示名の控え（memberId → 名前）。ポータルプロフィールが正。 */
  names: Record<string, string>;
  /** アイコンの控え（memberId → URL）。ポータルプロフィールが正。 */
  iconUrls: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  acceptedAt: string;
}

export interface MemberFriendSettings {
  memberId: string;
  /** 友達申請を受けるか。未設定は false。 */
  acceptRequests: boolean;
  /** QR に入れる推測困難なコード。memberId 自体は QR に出さない。 */
  friendCode: string;
}

export type MemberFriendState =
  | 'none'
  | 'pending-outgoing'
  | 'pending-incoming'
  | 'accepted';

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

function parseNames(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (!record) return {};
  const result: Record<string, string> = {};
  for (const [key, name] of Object.entries(record)) {
    if (isChatIdentityKey(key) && typeof name === 'string' && name.trim()) {
      result[key] = name.trim().slice(0, 30);
    }
  }
  return result;
}

function parseIconUrls(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (!record) return {};
  const result: Record<string, string> = {};
  for (const [key, iconUrl] of Object.entries(record)) {
    const parsed = parseChatImageUrl(iconUrl);
    if (isChatIdentityKey(key) && parsed) result[key] = parsed;
  }
  return result;
}

/** 友達関係の決定的な ID（参加者同士スレッドと同じ pairKey）。 */
export function memberFriendshipId(
  memberIdA: string,
  memberIdB: string,
): string {
  return memberPairThreadId(memberIdA, memberIdB);
}

/** Firestore のデータを MemberFriendship に寄せる。壊れていたら null。 */
export function parseMemberFriendship(
  id: string,
  data: Record<string, unknown> | null | undefined,
): MemberFriendship | null {
  const record = asRecord(data);
  if (!record || !Array.isArray(record.memberIds)) return null;
  const memberIds = record.memberIds.filter(isChatIdentityKey);
  if (memberIds.length !== 2 || memberIds[0] === memberIds[1]) return null;
  const sorted = [...memberIds].sort() as [string, string];
  if (id !== memberFriendshipId(sorted[0], sorted[1])) return null;
  if (record.status !== 'pending' && record.status !== 'accepted') {
    return null;
  }
  if (!isChatIdentityKey(record.requestedBy)) return null;
  if (!sorted.includes(record.requestedBy)) return null;
  return {
    id,
    memberIds: sorted,
    status: record.status,
    requestedBy: record.requestedBy,
    source: record.source === 'qr' ? 'qr' : 'request',
    names: parseNames(record.names),
    iconUrls: parseIconUrls(record.iconUrls),
    createdAt: toIso(record.createdAt),
    updatedAt: toIso(record.updatedAt),
    acceptedAt: toIso(record.acceptedAt),
  };
}

/** Firestore のデータを設定に寄せる。申請受付の既定はオフ。 */
export function parseMemberFriendSettings(
  memberId: string,
  data: Record<string, unknown> | null | undefined,
): MemberFriendSettings {
  const record = asRecord(data);
  return {
    memberId,
    acceptRequests: record?.acceptRequests === true,
    friendCode:
      typeof record?.friendCode === 'string' &&
      /^[A-Za-z0-9_-]{24,128}$/.test(record.friendCode)
        ? record.friendCode
        : '',
  };
}

/** QR コードとして受け付ける形か。 */
export function isMemberFriendCode(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[A-Za-z0-9_-]{24,128}$/.test(value)
  );
}

/** 関係の相手。自分が当事者でなければ null。 */
export function otherFriendMemberId(
  friendship: Pick<MemberFriendship, 'memberIds'>,
  myMemberId: string,
): string | null {
  if (friendship.memberIds[0] === myMemberId) return friendship.memberIds[1];
  if (friendship.memberIds[1] === myMemberId) return friendship.memberIds[0];
  return null;
}

/** 自分から見た友達関係の状態。 */
export function memberFriendState(
  friendship: MemberFriendship | null,
  myMemberId: string,
): MemberFriendState {
  if (!friendship || !friendship.memberIds.includes(myMemberId)) {
    return 'none';
  }
  if (friendship.status === 'accepted') return 'accepted';
  return friendship.requestedBy === myMemberId
    ? 'pending-outgoing'
    : 'pending-incoming';
}
