// lib/portal-notify-relay.ts
// 共通ポータル（マイポータル）への通知中継（サーバー側）。
//
// - 製品側の通知（チャット返信・友達チャット・主催者配信）を送る
//   タイミングで、本家の中継 API（POST /api/portal/notify）へも同じ
//   内容を渡す。マイポータルを入れた人は、スタンプラリーの画面を
//   開いていなくてもポータルのアイコン側で通知を受け取れる。
// - 製品側の通知は従来どおり送る（ポータル分は追加）。失敗しても
//   例外は投げず、製品側の送信を止めない（fail-soft）。
// - シークレット（PORTAL_LINK_SECRET）未設定の環境では完全に無動作
//   （lib/portal-link.ts の連携と同じ）。
// - 配信の中継は、ポータル連携の控え（購読者レコードの
//   portalTileSnapshot）がある購読者だけに絞る（未連携の全員へ
//   中継を叩かないため）。通知オフ（pushOptOut）の購読者には中継
//   しない。ポータル側の参加先ミュート・通知オフは本家側でも
//   判定される（delivered:0 で返る）。
//
// lib/portal-link.ts は lib/event-push.ts を import しているため、
// event-push から中継を呼ぶと循環になる。ボディ組み立てと POST は
// このファイルに置き、portal-link へは依存しない。
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, type EventConfig } from './event';
import { resolveLocale, type Locale } from './i18n';
import { HONKE_BASE_URL } from './special-site';

/** 共通ポータルへ登録する際の製品 ID（lib/portal-link.ts と同じ）。 */
export const PORTAL_NOTIFY_PRODUCT = 'stamprally';

/** 通知中継 API（マイポータルの購読へ同じ通知を届ける）。 */
export const PORTAL_NOTIFY_API_URL = `${HONKE_BASE_URL}/api/portal/notify`;

/** 購読者レコードに控える、ポータル連携タイルの項目名（portal-link と同じ）。 */
export const PORTAL_TILE_SNAPSHOT_FIELD = 'portalTileSnapshot';

/** 通知中継で送る内容（本家 PortalNotifyRequest と同形） */
export interface PortalNotifyInput {
  title: string;
  body: string;
  /** 参加先ID（イベントID）。タップ先とポータル側ミュート判定に使う */
  destinationId?: string;
  iconUrl?: string;
}

/** 通知中継のリクエストボディを組み立てる（純粋関数）。 */
export function buildPortalNotifyBody(
  identityKey: string,
  input: PortalNotifyInput,
): Record<string, unknown> {
  return {
    product: PORTAL_NOTIFY_PRODUCT,
    identityKey,
    title: input.title,
    body: input.body,
    ...(input.destinationId ? { destinationId: input.destinationId } : {}),
    ...(input.iconUrl ? { iconUrl: input.iconUrl } : {}),
  };
}

type FetchFn = (
  url: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number }>;

/**
 * 通知中継 API へ POST する。シークレット未設定なら何もせず false。
 * 失敗しても例外は投げない（製品側の通知送信を止めないため）。
 */
export async function postPortalNotify(
  body: Record<string, unknown>,
  options?: { secret?: string | null; fetchFn?: FetchFn },
): Promise<boolean> {
  const secret =
    options?.secret ??
    (typeof process !== 'undefined'
      ? process.env.PORTAL_LINK_SECRET?.trim() || null
      : null);
  if (!secret) return false;
  const doFetch: FetchFn = options?.fetchFn ?? ((url, init) => fetch(url, init));
  try {
    const res = await doFetch(PORTAL_NOTIFY_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.warn('[portal-notify] 共通ポータルへの中継が失敗:', res.status);
      return false;
    }
    return true;
  } catch (error) {
    console.warn('[portal-notify] 共通ポータルへの中継でエラー:', error);
    return false;
  }
}

/** 連携が有効か（シークレット設定済みか）。 */
export function isPortalNotifyEnabled(): boolean {
  return Boolean(process.env.PORTAL_LINK_SECRET?.trim());
}

/** 1人分の中継。失敗しても false を返すだけ。 */
export async function relayPortalNotification(
  memberId: string,
  input: PortalNotifyInput,
): Promise<boolean> {
  if (!isPortalNotifyEnabled()) return false;
  try {
    return await postPortalNotify(buildPortalNotifyBody(memberId, input));
  } catch (error) {
    console.warn('[portal-notify] 中継をスキップ:', error);
    return false;
  }
}

/** 中継先として選ばれた購読者（本人キーと言語） */
export interface PortalRelayRecipient {
  memberId: string;
  locale: Locale;
}

/**
 * 購読者ドキュメント群から中継先を選ぶ（純粋関数）。
 * - ポータル連携の控え（portalTileSnapshot）がある人だけ
 * - 通知オフ（pushOptOut）の人は除く
 * 言語は購読者の lang をイベント既定で解決する。
 */
export function selectPortalRelayRecipients(
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  eventDefaultLocale: unknown,
): PortalRelayRecipient[] {
  const recipients: PortalRelayRecipient[] = [];
  for (const doc of docs) {
    if (doc.data.pushOptOut === true) continue;
    if (!doc.data[PORTAL_TILE_SNAPSHOT_FIELD]) continue;
    recipients.push({
      memberId: doc.id,
      locale: resolveLocale(doc.data.lang, eventDefaultLocale),
    });
  }
  return recipients;
}

const MEMBER_PAGE_SIZE = 450;
const RELAY_CONCURRENCY = 20;

/**
 * 配信（主催者プッシュ）をポータル連携済みの購読者へ中継する。
 * 言語ごとの文面は呼び出し側が用意する。戻り値は中継できた件数。
 * 失敗しても例外は投げない（配信本体は成立させる）。
 */
export async function relayBroadcastToPortal(
  event: Pick<EventConfig, 'id' | 'defaultLocale' | 'appIconUrl' | 'siteIconUrl'>,
  textForLocale: (locale: Locale) => { title: string; body: string },
): Promise<number> {
  if (!isPortalNotifyEnabled()) return 0;
  try {
    const subscribersRef = db
      .collection('events')
      .doc(event.id)
      .collection(EVENT_SUBCOLLECTIONS.subscribers);
    // ポータルのタイルと同じアイコン（特設サイトのアイコン）を優先する
    const iconUrl = event.siteIconUrl || event.appIconUrl || '';
    let relayed = 0;
    let lastId: string | null = null;
    for (;;) {
      let query = subscribersRef.orderBy('__name__').limit(MEMBER_PAGE_SIZE);
      if (lastId) query = query.startAfter(lastId);
      const snap = await query.get();
      if (snap.empty) break;
      const recipients = selectPortalRelayRecipients(
        snap.docs.map((doc) => ({
          id: doc.id,
          data: (doc.data() ?? {}) as Record<string, unknown>,
        })),
        event.defaultLocale,
      );
      for (let i = 0; i < recipients.length; i += RELAY_CONCURRENCY) {
        const chunk = recipients.slice(i, i + RELAY_CONCURRENCY);
        const results = await Promise.all(
          chunk.map((recipient) => {
            const text = textForLocale(recipient.locale);
            return relayPortalNotification(recipient.memberId, {
              title: text.title,
              body: text.body,
              destinationId: event.id,
              ...(iconUrl ? { iconUrl } : {}),
            });
          }),
        );
        relayed += results.filter(Boolean).length;
      }
      lastId = snap.docs[snap.docs.length - 1].id;
      if (snap.size < MEMBER_PAGE_SIZE) break;
    }
    return relayed;
  } catch (error) {
    console.warn('[portal-notify] 配信の中継をスキップ:', error);
    return 0;
  }
}
