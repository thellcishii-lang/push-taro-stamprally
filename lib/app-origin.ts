// lib/app-origin.ts
// アプリの公開 origin と、イベント配下の公開 URL の組み立て。
//
// もとは lib/exhibitor-access.ts（サーバー専用）にあったが、主催者コンソール
// （クライアント側）でも来場者ページ URL が必要になったため、サーバー専用
// コードを含まない共有 lib に切り出した。lib/exhibitor-access.ts は互換の
// ため APP_ORIGIN / resolveAppOrigin を re-export している。

import { APP_HOSTING_ORIGIN } from './variant-identity';

/**
 * 本番の App Hosting origin。値は lib/variant-identity.ts で
 * バックエンド ID とプロジェクト ID から組み立てる（ここに直書きしない）。
 * 将来の独自ドメイン化に備え、環境変数 NEXT_PUBLIC_APP_ORIGIN があれば
 * そちらを優先する（末尾のスラッシュは取り除く）。
 */
export const APP_ORIGIN = APP_HOSTING_ORIGIN;

export function resolveAppOrigin(): string {
  const fromEnv = process.env.NEXT_PUBLIC_APP_ORIGIN?.trim();
  return (fromEnv || APP_ORIGIN).replace(/\/+$/, '');
}

/**
 * 外部に見せてよい公開ホストか。App Hosting の内部ホスト
 * （0.0.0.0:8080 等）や localhost・IP アドレスは公開 URL に
 * 絶対に出さない（2026-12-24: 連携URL本文に内部 origin が
 * 漏れて AI が接続できなかった）。
 */
function isPublicHost(host: string): boolean {
  const hostname = host.split(':')[0]?.trim().toLowerCase() ?? '';
  if (!hostname || hostname === 'localhost' || !hostname.includes('.')) {
    return false;
  }
  // IPv4 / IPv6 リテラルは内部アドレスの可能性があるため公開扱いしない
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) {
    return false;
  }
  return hostname
    .split('.')
    .every((label) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label));
}

/**
 * リクエストから「外部に見せる公開 origin」を決める。
 * request.url の origin は App Hosting 内部のホスト（0.0.0.0:8080）
 * になることがあるため、そのまま表示・配布用 URL に使わない。
 * 優先順: NEXT_PUBLIC_APP_ORIGIN → 転送ヘッダーの公開ホスト →
 * request.url の公開ホスト → 本番 App Hosting origin。
 */
export function resolvePublicOrigin(request: Request): string {
  const fromEnv = process.env.NEXT_PUBLIC_APP_ORIGIN?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');

  const forwardedHost = (request.headers.get('x-forwarded-host') ?? '')
    .split(',')[0]
    ?.trim();
  if (forwardedHost && isPublicHost(forwardedHost)) {
    return `https://${forwardedHost.toLowerCase()}`;
  }
  try {
    const url = new URL(request.url);
    if (isPublicHost(url.host)) {
      return `https://${url.host.toLowerCase()}`;
    }
  } catch {
    // 読めなければ本番 origin に倒す
  }
  return APP_ORIGIN;
}

/**
 * サーバー内部で自アプリの API を叩くための origin。
 * App Hosting では request.url が https://0.0.0.0:8080 のような
 * 内部ホストになり、そのまま fetch すると平文 HTTP で待ち受けている
 * 自プロセスへ TLS で接続しようとして失敗する（2026-12-24:
 * 連携URLの続きパス中継がこれで落ち、本文は読めるのに
 * /setup-status が叩けなかった）。内部ホストのときは
 * http://127.0.0.1:{port} へ倒し、公開ホストのときはそのまま使う。
 */
export function resolveInternalOrigin(request: Request): string {
  try {
    const url = new URL(request.url);
    if (isPublicHost(url.host)) {
      return `https://${url.host.toLowerCase()}`;
    }
    const port = url.port || process.env.PORT?.trim() || '8080';
    return `http://127.0.0.1:${port}`;
  } catch {
    return resolveAppOrigin();
  }
}


/** 来場者ページ（登録・クーポン画面）の URL。主催者向け登録用 QR の飛び先。 */
export function eventVisitorUrl(eventId: string): string {
  return `${resolveAppOrigin()}/e/${encodeURIComponent(eventId)}`;
}

/**
 * 場所QR（チェックポイントに貼る QR）の飛び先 URL。来場者ページが
 * stamp パラメータを検出すると、そのスポットのスタンプ付与に進む。
 */
export function eventStampQrUrl(eventId: string, stampCode: string): string {
  return `${eventVisitorUrl(eventId)}?stamp=${encodeURIComponent(stampCode)}`;
}

/**
 * 回転QR（固定ディスプレイ）の飛び先 URL。来場者ページが rstamp
 * パラメータを検出すると、そのチェックポイントのスタンプ付与に進む。
 */
export function eventRotatingStampUrl(eventId: string, code: string): string {
  return `${eventVisitorUrl(eventId)}?rstamp=${encodeURIComponent(code)}`;
}

/**
 * 回転QRの表示専用ページの URL（表示リンク）。チェックポイントに固定
 * するタブレット等で開く。表示用トークンを含むため、リンク自体が鍵。
 */
export function checkpointDisplayUrl(
  eventId: string,
  exhibitorId: string,
  displayToken: string,
): string {
  return (
    `${resolveAppOrigin()}/e/${encodeURIComponent(eventId)}` +
    `/display/${encodeURIComponent(exhibitorId)}?dt=${encodeURIComponent(displayToken)}`
  );
}

/**
 * 参加店の自己登録ページの URL。どこからもリンクされていないため、
 * 主催者がこの URL を店へ直接渡して案内する（管理画面に表示する）。
 */
export function eventShopApplyUrl(eventId: string): string {
  return `${resolveAppOrigin()}/e/${encodeURIComponent(eventId)}/apply`;
}
