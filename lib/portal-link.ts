// lib/portal-link.ts
// 共通ポータル（push-taro.com の「Push-taro ポータル」）への参加先登録。
//
// 本家側の契約（本家 lib/unified-portal.ts / app/api/portal/link/route.ts）:
// - POST https://push-taro.com/api/portal/link
//   ヘッダー x-portal-secret に製品ごとの共有シークレットを入れる。
//   このアプリ側では環境変数 PORTAL_LINK_SECRET から読む（本家側では
//   PORTAL_LINK_SECRET_STAMPRALLY に同じ値を置く）。未設定の間は連携が
//   まだ有効化されていないものとして、全ての関数は静かに何もしない
//   （シークレットの用意は別段の運用作業で行う）。
// - action は link / upsert / remove。product は 'stamprally' 固定。
// - 本人キー（identityKey）はこのアプリの memberId（端末 uid / 電話番号の
//   ハッシュ）そのもの。電話番号・メール等の個人情報は送らない。
// - 参加先（destination）の destinationId はプロジェクトの eventId。
//
// バッジ数（未読のお知らせ・使えるクーポン）の計算は、お客さんポータルの
// ホーム取得（app/api/portal/home/route.ts）と同じ式で数える。
// 送信タイミングは「参加登録のとき」と「プロジェクトのトップを開いた
// とき（登録状態確認）」に絞り、購読者レコードに控えた前回送信分
// （portalTileSnapshot）と変わったときだけ送る（毎回は送らない）。
// 控えには最後に送信できた日（JST）も残し、内容が同じでも日が
// 変われば送り直す（1日1回）。ポータル側で会員の付け替え等が起きて
// タイルが移っていない場合でも、翌日に本人の画面を開いた時点で
// タイルが戻るようにするため。
// 参加先の追加は本人の1タップ（addParticipationToPortal）が起点。
// 未追加の人は自動同期せず、追加済みの人だけバッジ同期を続ける。
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, jstDateString, type EventConfig } from './event';
import { eventVisitorUrl } from './app-origin';
import { HONKE_BASE_URL } from './special-site';
import { resolveLocale } from './i18n';
import { buildNotices, listCampaigns } from './event-push';
import { listClaimsByMember } from './event-coupon';
import { EVENT_FREE_COUPONS_COLLECTION } from './event-stamp';
import { countUnreadNotices } from './portal';

/** 共通ポータルへ登録する際の製品 ID（本家 PORTAL_PRODUCTS の 'stamprally'）。 */
export const PORTAL_LINK_PRODUCT = 'stamprally';

/** 共通ポータルの登録 API（本家側）。 */
export const PORTAL_LINK_API_URL = `${HONKE_BASE_URL}/api/portal/link`;

/** 共通ポータルの入口（セッション発行）。連携ボタンの飛び先。 */
export const PORTAL_SESSION_URL = `${HONKE_BASE_URL}/api/portal/session`;

/** 購読者レコードに控える、前回送信したタイルの項目名。 */
export const PORTAL_TILE_SNAPSHOT_FIELD = 'portalTileSnapshot';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PortalLinkDeps {
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
}

/** 共通ポータルへ送る参加先タイル1件分（本家 LinkRequestDestination と同形）。 */
export interface UnifiedPortalTile {
  destinationId: string;
  name: string;
  iconUrl: string;
  themeColor: string | null;
  url: string;
  unreadCount: number;
  couponCount: number;
}

/** 連携が有効かどうか（共有シークレットが用意されているか）。 */
export function portalLinkSecret(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const value = env.PORTAL_LINK_SECRET?.trim();
  return value ? value : null;
}

/**
 * 連携ボタンの飛び先 URL（純粋関数）。
 * 本家 /api/portal/session が link_product / link_key を受けて、来た人の
 * 共通会員へこのアプリの本人キーを紐付けてから /portal へ戻す。
 */
export function buildUnifiedPortalSessionUrl(
  identityKey: string,
  options?: { addedDestinationId?: string },
): string {
  const params = new URLSearchParams({
    link_product: PORTAL_LINK_PRODUCT,
    link_key: identityKey,
  });
  // 1タップ追加の遷移では、追加した参加先（プロジェクトID）を渡す。
  // 本家は紐付け後にそのタイルが実際に会員へ入っていることを確認
  // してから、ポータル画面へ追加完了の確認表示を渡す（タイルが
  // 無ければ確認表示は出ない＝嘘の完了表示をしない）。
  if (options?.addedDestinationId) {
    params.set('added_destination', options.addedDestinationId);
  }
  return `${PORTAL_SESSION_URL}?${params.toString()}`;
}

/**
 * この参加先（プロジェクト）がマイポータルへ追加済みか（純粋関数）。
 *
 * 正はサーバー側の購読者レコード:
 * - portalAddedAt … 本人が「マイポータルに追加」を押してタイル送信が
 *   成功した時刻（ISO 文字列）
 * - portalTileSnapshot … タイル送信の控え。明示追加の形になる前に
 *   自動同期で既にタイルが入っている人は、控えがあれば追加済みとして
 *   扱う（既存の人のタイルを取り上げない）
 * どちらも無ければ未追加。端末側の保存（localStorage 等）では判定しない。
 */
export function isParticipationAddedToPortal(
  subscriber: {
    portalAddedAt?: unknown;
    portalTileSnapshot?: unknown;
  } | null | undefined,
): boolean {
  if (!subscriber) return false;
  if (
    typeof subscriber.portalAddedAt === 'string' &&
    subscriber.portalAddedAt.trim()
  ) {
    return true;
  }
  const snapshot = subscriber.portalTileSnapshot;
  if (!snapshot || typeof snapshot !== 'object') return false;
  const s = snapshot as Record<string, unknown>;
  return typeof s.destinationId === 'string' && typeof s.url === 'string';
}

/** タイルの組み立て（純粋関数）。URL は来場者ページの絶対 URL。 */
export function buildUnifiedPortalTile(input: {
  eventId: string;
  name: string;
  iconUrl: string;
  themeColor: string | null;
  unreadCount: number;
  couponCount: number;
}): UnifiedPortalTile {
  return {
    destinationId: input.eventId,
    name: input.name,
    iconUrl: input.iconUrl,
    themeColor: input.themeColor,
    url: eventVisitorUrl(input.eventId),
    unreadCount: input.unreadCount,
    couponCount: input.couponCount,
  };
}

/** 前回送信分（控え）と今回のタイルが同じ内容かどうか（純粋関数）。 */
export function isSameUnifiedPortalTile(
  snapshot: unknown,
  tile: UnifiedPortalTile,
): boolean {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const s = snapshot as Record<string, unknown>;
  return (
    s.destinationId === tile.destinationId &&
    s.name === tile.name &&
    s.iconUrl === tile.iconUrl &&
    s.themeColor === tile.themeColor &&
    s.url === tile.url &&
    s.unreadCount === tile.unreadCount &&
    s.couponCount === tile.couponCount
  );
}

/**
 * 控えが「今日すでに送れている」状態かどうか（純粋関数）。
 * 内容が同じでも、控えの送信日（JST）が今日でなければ送り直す。
 * 送信日を持たない旧控えも送り直しになる。
 */
export function isPortalTileSnapshotFresh(
  snapshot: unknown,
  tile: UnifiedPortalTile,
  todayJst: string,
): boolean {
  if (!isSameUnifiedPortalTile(snapshot, tile)) return false;
  const s = snapshot as Record<string, unknown>;
  return s.syncedDate === todayJst;
}

/** 登録 API への POST 本体。成功したら true。失敗は飲み込んで false。 */
async function postPortalLink(
  body: Record<string, unknown>,
  deps: PortalLinkDeps = {},
): Promise<boolean> {
  const secret = portalLinkSecret(deps.env);
  if (!secret) return false;
  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(PORTAL_LINK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.warn('[portal-link] 登録 API がエラーを返しました:', res.status);
      return false;
    }
    return true;
  } catch (error) {
    console.warn('[portal-link] 登録 API への送信に失敗しました:', error);
    return false;
  }
}

/** 参加先タイルを共通ポータルへ登録・更新する。 */
export async function upsertUnifiedPortalTile(
  memberId: string,
  tile: UnifiedPortalTile,
  deps: PortalLinkDeps = {},
): Promise<boolean> {
  return postPortalLink(
    {
      action: 'upsert',
      product: PORTAL_LINK_PRODUCT,
      identityKey: memberId,
      destination: tile,
    },
    deps,
  );
}

/** 参加先タイルを共通ポータルから消す。 */
export async function removeUnifiedPortalTile(
  memberId: string,
  eventId: string,
  deps: PortalLinkDeps = {},
): Promise<boolean> {
  return postPortalLink(
    {
      action: 'remove',
      product: PORTAL_LINK_PRODUCT,
      identityKey: memberId,
      destinationId: eventId,
    },
    deps,
  );
}

/**
 * 本人のバッジ数を数える。お客さんポータルのホーム取得
 * （app/api/portal/home/route.ts）と同じ式:
 * - 未読のお知らせ: 配信済みお知らせのうち最終確認時刻より後のもの
 * - 使えるクーポン: 取得済み（claimed）のクーポン＋有効なフリークーポン
 */
export async function computeMemberBadgeCounts(
  eventId: string,
  memberId: string,
  event: Pick<EventConfig, 'defaultLocale'>,
  subscriberData: Record<string, unknown>,
): Promise<{ unreadCount: number; couponCount: number }> {
  const locale = resolveLocale(subscriberData.lang, event.defaultLocale);
  const campaigns = await listCampaigns(eventId);
  const notices = buildNotices(campaigns, locale, event.defaultLocale);
  const lastSeenAt =
    typeof subscriberData.lastNoticeSeenAt === 'string'
      ? subscriberData.lastNoticeSeenAt
      : null;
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

  return { unreadCount, couponCount: claimedCount + freeCount };
}

function subscriberRef(eventId: string, memberId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId);
}

/**
 * この参加先がマイポータルへ追加済みかをサーバーの控えで判定する。
 * 購読者レコードが無い（未登録）場合は registered: false。
 * 画面の「マイポータルに追加／追加済み」表示の正はここ。
 */
export async function getPortalAddedState(
  eventId: string,
  memberId: string,
): Promise<{ registered: boolean; added: boolean }> {
  const snap = await subscriberRef(eventId, memberId).get();
  if (!snap.exists) return { registered: false, added: false };
  return {
    registered: true,
    added: isParticipationAddedToPortal(snap.data() ?? {}),
  };
}

export type PortalAddResult =
  | 'added'
  | 'already-added'
  | 'not-registered'
  | 'failed';

/**
 * 本人のタイルを共通ポータルへ同期する（参加登録時・トップ表示時）。
 *
 * 追加は本人の1タップ（「マイポータルに追加」）が起点:
 * - 未追加の人は、登録・画面を開くたびの自動同期ではタイルを送らない。
 *   explicitAdd（追加ボタンの明示操作）のときだけ送り、送信成功後に
 *   portalAddedAt を控える。
 * - 追加済みの人（portalAddedAt あり、または自動同期時代の控え
 *   portalTileSnapshot あり）は従来どおり自動でバッジ同期する。
 *   購読者レコードの控えと変わっておらず、今日すでに送れている
 *   場合は送らない（force で常時送る）。内容が同じでも日が変われば
 *   送り直す。送信できたら控えを更新する。
 * 連携が未設定・未登録・失敗のときは何も起きない（呼び出し側の
 * 処理は止めない）。戻り値は送信したかどうか。
 */
export async function syncUnifiedPortalTile(input: {
  eventId: string;
  memberId: string;
  event: EventConfig;
  subscriberData: Record<string, unknown> | undefined;
  deps?: PortalLinkDeps;
  force?: boolean;
  explicitAdd?: boolean;
}): Promise<boolean> {
  const result = await syncPortalTileInternal(input);
  return result.sent;
}

/**
 * 「マイポータルに追加」の明示操作。タイルを本家へ送り、成功したら
 * 追加済みの控え（portalAddedAt）を残す。既に追加済みでも送り直す
 * （タイルがポータル側で欠けていた場合の自己修復を兼ねる）。
 */
export async function addParticipationToPortal(
  event: EventConfig,
  memberId: string,
  deps?: PortalLinkDeps,
): Promise<PortalAddResult> {
  const snap = await subscriberRef(event.id, memberId).get();
  if (!snap.exists) return 'not-registered';
  const result = await syncPortalTileInternal({
    eventId: event.id,
    memberId,
    event,
    subscriberData: snap.data() ?? {},
    deps,
    force: true,
    explicitAdd: true,
  });
  if (result.status === 'not-registered') return 'not-registered';
  if (!result.sent) return 'failed';
  return result.wasAdded ? 'already-added' : 'added';
}

async function syncPortalTileInternal(input: {
  eventId: string;
  memberId: string;
  event: EventConfig;
  subscriberData: Record<string, unknown> | undefined;
  deps?: PortalLinkDeps;
  force?: boolean;
  explicitAdd?: boolean;
}): Promise<{
  sent: boolean;
  wasAdded: boolean;
  status: 'sent' | 'unchanged' | 'not-registered' | 'failed';
}> {
  const { eventId, memberId, event, subscriberData } = input;
  if (!subscriberData) {
    return { sent: false, wasAdded: false, status: 'not-registered' };
  }
  if (!portalLinkSecret(input.deps?.env)) {
    return { sent: false, wasAdded: false, status: 'failed' };
  }
  const added = isParticipationAddedToPortal(subscriberData);
  // 未追加の人は自動同期しない（追加は本人の1タップから）
  if (!added && !input.explicitAdd) {
    return { sent: false, wasAdded: false, status: 'unchanged' };
  }
  try {
    const counts = await computeMemberBadgeCounts(
      eventId,
      memberId,
      event,
      subscriberData,
    );
    const tile = buildUnifiedPortalTile({
      eventId,
      name: event.name,
      iconUrl: event.siteIconUrl ?? '',
      themeColor: event.themeColor,
      unreadCount: counts.unreadCount,
      couponCount: counts.couponCount,
    });
    const todayJst = jstDateString(new Date());
    if (
      !input.force &&
      !input.explicitAdd &&
      isPortalTileSnapshotFresh(
        subscriberData[PORTAL_TILE_SNAPSHOT_FIELD],
        tile,
        todayJst,
      )
    ) {
      return { sent: false, wasAdded: added, status: 'unchanged' };
    }
    const sent = await upsertUnifiedPortalTile(memberId, tile, input.deps);
    if (!sent) {
      return { sent: false, wasAdded: added, status: 'failed' };
    }
    await subscriberRef(eventId, memberId).set(
      {
        [PORTAL_TILE_SNAPSHOT_FIELD]: { ...tile, syncedDate: todayJst },
        // 明示追加の控え。送信が成功したときだけ付ける
        // （付ける前に失敗したら「追加済み」と嘘をつかないため）。
        ...(input.explicitAdd && !added
          ? { portalAddedAt: new Date().toISOString() }
          : {}),
      },
      { merge: true },
    );
    return { sent: true, wasAdded: added, status: 'sent' };
  } catch (error) {
    console.warn('[portal-link] タイル同期をスキップしました:', error);
    return { sent: false, wasAdded: false, status: 'failed' };
  }
}

/**
 * プロジェクト削除の前に、参加者全員の memberId を集める。
 * 連携が未設定なら空（削除後のタイル消しも不要）。失敗しても空を返す。
 */
export async function listUnifiedPortalMemberIds(
  eventId: string,
  deps: PortalLinkDeps = {},
): Promise<string[]> {
  if (!portalLinkSecret(deps.env)) return [];
  try {
    const snap = await db
      .collection('events')
      .doc(eventId)
      .collection(EVENT_SUBCOLLECTIONS.subscribers)
      .get();
    return snap.docs.map((doc) => doc.id);
  } catch (error) {
    console.warn('[portal-link] 参加者一覧の取得に失敗しました:', error);
    return [];
  }
}

/** プロジェクト削除の後に、参加者全員のタイルを共通ポータルから消す。 */
export async function removeUnifiedPortalTilesForMembers(
  eventId: string,
  memberIds: string[],
  deps: PortalLinkDeps = {},
): Promise<void> {
  if (!portalLinkSecret(deps.env)) return;
  await Promise.allSettled(
    memberIds.map((memberId) =>
      removeUnifiedPortalTile(memberId, eventId, deps),
    ),
  );
}
