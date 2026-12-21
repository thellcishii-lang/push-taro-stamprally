// lib/portal.ts
// マルチテナント（お客さんポータル）: 参加中のプロジェクトを、ホーム画面の
// アイコン1つに集約する仕組み。本家（Push-taro本体）のポータルと同じ形を
// アプリ側でも持つための、プロフィールと参加先の管理。
//
// - 本人キーは端末認証の memberId（端末 uid のハッシュ）。同じアプリ内では
//   どのプロジェクトでも同じ memberId になるため、これが集約キーになる。
//   電話番号などの個人情報は集めない（名前は本人が自分で決める表示名）。
// - プロフィール: portalProfiles/{memberId}
// - 参加先の逆引き: portalMembers/{memberId}（登録時に eventId を積む）
// - 主催者側の設定作業は無い。追加料金も無い（全製品の標準装備）。
import { FieldValue } from 'firebase-admin/firestore';
import { authAdmin, db } from './firebase-admin';
import { resolveMemberIdFromClaims } from './event-member-auth';
import { getMemberAlias } from './member-alias';
import { EVENT_SUBCOLLECTIONS } from './event';
import { getEvent } from './event-store';
import { buildNotices, listCampaigns } from './event-push';
import { listClaimsByMember } from './event-coupon';
import { EVENT_FREE_COUPONS_COLLECTION } from './event-stamp';
import { resolveLocale } from './i18n';

export const PORTAL_PROFILES_COLLECTION = 'portalProfiles';
export const PORTAL_MEMBERS_COLLECTION = 'portalMembers';

/** ポータルの見た目（デザイン6種）。色は themeColor で上書きできる。 */
export const PORTAL_DESIGNS = [
  'simple',
  'ocean',
  'forest',
  'sunset',
  'sakura',
  'night',
] as const;
export type PortalDesign = (typeof PORTAL_DESIGNS)[number];
export const DEFAULT_PORTAL_DESIGN: PortalDesign = 'simple';

export interface PortalProfile {
  memberId: string;
  /** 本人が自分で決めた表示名。未作成なら空文字 */
  name: string;
  /** 本人が選んだアイコン画像の URL。未設定なら空文字 */
  iconUrl: string;
  designId: PortalDesign;
  /** カラーホイールで選んだ色（#rrggbb）。未設定なら null */
  themeColor: string | null;
  /** 通知を止めた参加先（プロジェクト）の ID */
  mutedEventIds: string[];
}

export interface PortalProfileInput {
  name: string;
  iconUrl: string;
  designId: PortalDesign;
  themeColor: string | null;
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** ポータル作成・編集の入力を検証する（純粋関数）。 */
export function parsePortalProfileInput(
  body: unknown,
): { ok: true; input: PortalProfileInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name) return { ok: false, error: '名前を入力してください' };
  if (name.length > 30) {
    return { ok: false, error: '名前は30文字以内にしてください' };
  }
  const iconUrl = typeof b.iconUrl === 'string' ? b.iconUrl.trim() : '';
  if (iconUrl.length > 2048) {
    return { ok: false, error: 'アイコンのURLが長すぎます' };
  }
  const designId = (PORTAL_DESIGNS as readonly string[]).includes(
    b.designId as string,
  )
    ? (b.designId as PortalDesign)
    : DEFAULT_PORTAL_DESIGN;
  const themeColor =
    typeof b.themeColor === 'string' && HEX_COLOR_PATTERN.test(b.themeColor)
      ? b.themeColor
      : null;
  return { ok: true, input: { name, iconUrl, designId, themeColor } };
}

/** Firestore のデータを PortalProfile に寄せる（欠けた項目は既定値）。 */
export function toPortalProfile(
  memberId: string,
  data: Record<string, unknown> | undefined,
): PortalProfile {
  const d = data ?? {};
  return {
    memberId,
    name: typeof d.name === 'string' ? d.name : '',
    iconUrl: typeof d.iconUrl === 'string' ? d.iconUrl : '',
    designId: (PORTAL_DESIGNS as readonly string[]).includes(
      d.designId as string,
    )
      ? (d.designId as PortalDesign)
      : DEFAULT_PORTAL_DESIGN,
    themeColor:
      typeof d.themeColor === 'string' && HEX_COLOR_PATTERN.test(d.themeColor)
        ? d.themeColor
        : null,
    mutedEventIds: Array.isArray(d.mutedEventIds)
      ? d.mutedEventIds.filter((v): v is string => typeof v === 'string')
      : [],
  };
}

function profileRef(memberId: string) {
  return db.collection(PORTAL_PROFILES_COLLECTION).doc(memberId);
}

export async function getPortalProfile(
  memberId: string,
): Promise<PortalProfile | null> {
  const snap = await profileRef(memberId).get();
  if (!snap.exists) return null;
  return toPortalProfile(memberId, snap.data());
}

/** プロフィールを作成・更新する。通知オフの参加先と作成日時は引き継ぐ。 */
export async function upsertPortalProfile(
  memberId: string,
  input: PortalProfileInput,
): Promise<PortalProfile> {
  const ref = profileRef(memberId);
  const snap = await ref.get();
  const base = snap.exists
    ? toPortalProfile(memberId, snap.data())
    : null;
  const profile: PortalProfile = {
    memberId,
    name: input.name,
    iconUrl: input.iconUrl,
    designId: input.designId,
    themeColor: input.themeColor,
    mutedEventIds: base?.mutedEventIds ?? [],
  };
  await ref.set(
    {
      name: profile.name,
      iconUrl: profile.iconUrl,
      designId: profile.designId,
      themeColor: profile.themeColor,
      mutedEventIds: profile.mutedEventIds,
      updatedAt: FieldValue.serverTimestamp(),
      ...(snap.exists
        ? {}
        : { createdAt: FieldValue.serverTimestamp() }),
    },
    { merge: true },
  );
  return profile;
}

/**
 * プロフィールの名前だけを差し替える（チャットの名前入力からの
 * 書き戻し用）。プロフィールが無い場合は作らない（ポータル作成は
 * 本人の操作が前提）。更新したら true。
 */
export async function setPortalProfileName(
  memberId: string,
  name: string,
): Promise<boolean> {
  const ref = profileRef(memberId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.set(
    { name, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return true;
}

/** 複数人のプロフィール名をまとめて引く（表示時の名前解決用）。 */
export async function getPortalProfileNames(
  memberIds: string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  await Promise.all(
    [...new Set(memberIds.filter(Boolean))].map(async (memberId) => {
      const profile = await getPortalProfile(memberId);
      if (profile?.name) result.set(memberId, profile.name);
    }),
  );
  return result;
}

/** 参加先ごとの通知オン・オフをプロフィールに記録する。 */
export async function setPortalEventMuted(
  memberId: string,
  eventId: string,
  muted: boolean,
): Promise<void> {
  await profileRef(memberId).set(
    {
      mutedEventIds: muted
        ? FieldValue.arrayUnion(eventId)
        : FieldValue.arrayRemove(eventId),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

export async function isPortalEventMuted(
  memberId: string,
  eventId: string,
): Promise<boolean> {
  const profile = await getPortalProfile(memberId);
  return profile?.mutedEventIds.includes(eventId) ?? false;
}

/** 登録したプロジェクトを、本人の参加先一覧に積む（登録フローから呼ぶ）。 */
export async function recordPortalMembership(
  memberId: string,
  eventId: string,
): Promise<void> {
  await db
    .collection(PORTAL_MEMBERS_COLLECTION)
    .doc(memberId)
    .set(
      {
        eventIds: FieldValue.arrayUnion(eventId),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
}

/** 本人が参加しているプロジェクトの ID 一覧。 */
export async function listPortalEventIds(
  memberId: string,
): Promise<string[]> {
  const snap = await db
    .collection(PORTAL_MEMBERS_COLLECTION)
    .doc(memberId)
    .get();
  const ids = snap.data()?.eventIds;
  return Array.isArray(ids)
    ? ids.filter((v): v is string => typeof v === 'string')
    : [];
}

/**
 * ポータル系 API の本人確認。端末認証（匿名認証）の ID トークンから
 * memberId を導く。SMS 認証の契約では導けないため null（=認証エラー）。
 */
export async function resolvePortalMember(
  request: Request,
): Promise<{ memberId: string; uid: string } | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice(7));
    const baseMemberId = resolveMemberIdFromClaims(decoded, false);
    if (!baseMemberId || typeof decoded.uid !== 'string' || !decoded.uid) {
      return null;
    }
    // ポータル引き継ぎで別名が付いた端末は、本人の memberId として扱う
    const memberId =
      (await getMemberAlias(baseMemberId).catch(() => null)) ?? baseMemberId;
    return { memberId, uid: decoded.uid };
  } catch {
    return null;
  }
}

/** ポータルに並ぶ参加先1件分（タイル）。 */
export interface PortalTile {
  eventId: string;
  name: string;
  themeColor: string | null;
  url: string;
  /** 未読のお知らせ件数（赤バッジ） */
  unreadCount: number;
  /** 使えるクーポン件数（青バッジ） */
  couponCount: number;
  /** 通知オフかどうか */
  muted: boolean;
}

/** 未読のお知らせ件数（純粋関数）。最終確認時刻より後に届いたものを数える。 */
export function countUnreadNotices(
  notices: { sentAt: string | null }[],
  lastSeenAt: string | null,
): number {
  if (!lastSeenAt) return notices.length;
  return notices.filter((n) => (n.sentAt ?? '') > lastSeenAt).length;
}

/**
 * ポータルホームのプロジェクトタイルを組み立てる（未読数・使える
 * クーポン数・通知オンオフ）。参加者でない（購読レコードが無い）
 * プロジェクトは null。ホーム取得 API と共通ポータルへの同期で
 * 共用する単一の計算元。
 */
export async function buildPortalTile(
  eventId: string,
  memberId: string,
  profile: PortalProfile | null,
): Promise<PortalTile | null> {
  const event = await getEvent(eventId);
  if (!event) return null;
  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId)
    .get();
  if (!subscriberSnap.exists) return null;
  const sub = subscriberSnap.data() ?? {};
  const locale = resolveLocale(sub.lang, event.defaultLocale);

  const campaigns = await listCampaigns(eventId);
  const notices = buildNotices(campaigns, locale, event.defaultLocale);
  const lastSeenAt =
    typeof sub.lastNoticeSeenAt === 'string' ? sub.lastNoticeSeenAt : null;
  const unreadCount = countUnreadNotices(notices, lastSeenAt);

  const claims = await listClaimsByMember(eventId, memberId);
  const claimedCount = claims.filter((c) => c.status === 'claimed').length;
  const freeSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_FREE_COUPONS_COLLECTION)
    .where('memberId', '==', memberId)
    .get();
  const freeCount = freeSnap.docs.filter(
    (d) => d.data().status === 'active',
  ).length;

  return {
    eventId,
    name: event.name,
    themeColor: event.themeColor,
    url: `/e/${eventId}`,
    unreadCount,
    couponCount: claimedCount + freeCount,
    muted: profile?.mutedEventIds.includes(eventId) ?? false,
  };
}
