// lib/custom-domain-client.ts
// 特設サイトの独自ドメイン申請を本家の受付 API へ中継するクライアント
// （サーバー専用）。純粋ロジックは lib/custom-domain.ts。
//
// 本家受付 API（本家 PR #107、app/api/custom-domains）:
//   POST   { product: 'stamprally', siteId, hostname, ownerUid? } → { domain }
//   GET    ?hostname=                                             → { domain } / 404
//   DELETE { hostname }                                           → { ok, status, apiDeleted }
//
// 認証はプロビジョニングと同じ HMAC 方式（lib/hmac.ts）:
//   X-Event-Key-Id / X-Event-Timestamp / X-Event-Signature、
//   署名は HMAC-SHA256(hex) over `${timestamp}.${rawBody}`（GET は rawBody=''）。
//   本家は env STAMPRALLY_PROVISIONING_KEY_ID / STAMPRALLY_PROVISIONING_SECRET
//   （本家が保持する、このアプリ発行の連携APIキーのコピー）で検証する。
//   アプリ側は SMS 消費報告（lib/sms-mirror.ts）と同じく、自前発行の
//   連携APIキー（lib/api-keys.ts）で署名する。キーIDは環境変数
//   HONKE_CUSTOM_DOMAIN_KEY_ID で指定でき、無ければ有効な最新キーを使う。
import { computeSignature } from './hmac';
import {
  findActiveApiKey,
  findLatestActiveApiKey,
  type ApiKeyRecord,
} from './api-keys';
import { HONKE_BASE_URL } from './special-site';
import {
  parseCustomDomainInfo,
  type CustomDomainInfo,
} from './custom-domain';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface CustomDomainClientDeps {
  /** 署名キー。未指定なら Firestore の発行キーから解決し、null は「キー無し」を明示する。 */
  key?: ApiKeyRecord | null;
  fetchImpl?: FetchLike;
  nowSec?: number;
}

/** 本家受付 API のエラーをそのまま運ぶ（status は本家の HTTP ステータス。0 は送信前エラー）。 */
export class CustomDomainHonkeError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'CustomDomainHonkeError';
    this.status = status;
  }
}

/**
 * 独自ドメイン申請の署名に使う連携APIキー。
 * 環境変数 HONKE_CUSTOM_DOMAIN_KEY_ID でキーIDを指定できればそれを使い、
 * 無ければ有効なキーのうち最も新しいものを使う（本家は通常、最新の
 * 発行キーを保持して検証するため。SMS 消費報告と同じ考え方）。
 */
export async function resolveCustomDomainSigningKey(
  env: Record<string, string | undefined> = process.env,
): Promise<ApiKeyRecord | null> {
  const specified = env.HONKE_CUSTOM_DOMAIN_KEY_ID;
  if (specified) {
    const key = await findActiveApiKey(specified);
    if (key) return key;
  }
  return findLatestActiveApiKey();
}

/** 署名ヘッダーを作る（純粋関数）。 */
export function buildCustomDomainHeaders(
  key: ApiKeyRecord,
  timestamp: string,
  rawBody: string,
): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Event-Key-Id': key.id,
    'X-Event-Timestamp': timestamp,
    'X-Event-Signature': computeSignature(key.secret, timestamp, rawBody),
  };
}

async function callHonke(
  deps: CustomDomainClientDeps,
  method: 'POST' | 'GET' | 'DELETE',
  path: string,
  rawBody: string,
): Promise<unknown> {
  const key =
    deps.key !== undefined ? deps.key : await resolveCustomDomainSigningKey();
  if (!key) {
    throw new CustomDomainHonkeError(
      0,
      '本家連携用のAPIキーが発行されていません',
    );
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timestamp = String(deps.nowSec ?? Math.floor(Date.now() / 1000));
  const res = await fetchImpl(`${HONKE_BASE_URL}${path}`, {
    method,
    headers: buildCustomDomainHeaders(key, timestamp, rawBody),
    ...(method === 'GET' ? {} : { body: rawBody }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new CustomDomainHonkeError(
      res.status,
      typeof data.error === 'string' && data.error
        ? data.error
        : `本家へのリクエストに失敗しました（${res.status}）`,
    );
  }
  return data;
}

function toInfo(data: unknown): CustomDomainInfo {
  const info = parseCustomDomainInfo(
    (data as Record<string, unknown>)?.domain,
  );
  if (!info) {
    throw new CustomDomainHonkeError(0, '本家からの応答が不正です');
  }
  return info;
}

/** ドメインを申請する（本家レジストリ作成＋App Hosting 登録開始まで進む）。 */
export async function applyCustomDomain(
  input: { siteId: string; hostname: string; ownerUid?: string | null },
  deps: CustomDomainClientDeps = {},
): Promise<CustomDomainInfo> {
  const rawBody = JSON.stringify({
    product: 'stamprally',
    siteId: input.siteId,
    hostname: input.hostname,
    ...(input.ownerUid ? { ownerUid: input.ownerUid } : {}),
  });
  const data = await callHonke(deps, 'POST', '/api/custom-domains', rawBody);
  return toInfo(data);
}

/** ドメインの状態と DNS 案内を取得する。本家に無ければ null。 */
export async function fetchCustomDomainStatus(
  hostname: string,
  deps: CustomDomainClientDeps = {},
): Promise<CustomDomainInfo | null> {
  try {
    const data = await callHonke(
      deps,
      'GET',
      `/api/custom-domains?hostname=${encodeURIComponent(hostname)}`,
      '',
    );
    return toInfo(data);
  } catch (error) {
    if (error instanceof CustomDomainHonkeError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

/** ドメインを解除する（本家側の API 削除＋レジストリ disabled）。 */
export async function removeCustomDomain(
  hostname: string,
  deps: CustomDomainClientDeps = {},
): Promise<{ apiDeleted: boolean }> {
  const rawBody = JSON.stringify({ hostname });
  const data = (await callHonke(
    deps,
    'DELETE',
    '/api/custom-domains',
    rawBody,
  )) as Record<string, unknown>;
  return { apiDeleted: data.apiDeleted === true };
}
