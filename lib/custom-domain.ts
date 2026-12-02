// lib/custom-domain.ts
// 特設サイトの独自ドメイン（主催者申請）の純粋ロジック。
//
// 正（マスター）は本家 Firestore の customDomains/{hostname} レジストリで、
// 申請・状態取得・解除は本家の受付 API（POST/GET/DELETE /api/custom-domains、
// 本家 PR #107）経由で行う。呼び出し側の署名付きクライアントは
// lib/custom-domain-client.ts（サーバー専用）に置き、このファイルは
// クライアントコンポーネントからも import できる純粋関数のみを持つ。
//
// ホスト名の正規化・検証・予約済み判定は本家 lib/custom-domains.ts と
// 同じ規則に揃える（本家側でも同じ検証が走るため、ここは事前検証）。
// プロジェクトドキュメント側には表示用ミラー（customDomain /
// customDomainStatus）をトップレベル項目として持つ。

/** 本家レジストリのドメイン状態。 */
export const CUSTOM_DOMAIN_STATUSES = ['pending', 'active', 'disabled'] as const;
export type CustomDomainStatus = (typeof CUSTOM_DOMAIN_STATUSES)[number];

/** 本家 apiStatus（App Hosting 側の接続状態）。未取得は null。 */
export interface CustomDomainApiStatus {
  hostState: string;
  ownershipState: string;
  certState: string;
}

/** DNS 案内1件（requiredAction: 'ADD' は追加、'REMOVE' は削除）。 */
export interface CustomDomainDnsRecord {
  domainName: string;
  type: string;
  rdata: string;
  requiredAction: 'ADD' | 'REMOVE';
}

/** 本家受付 API が返すドメイン情報（serializeDoc の形）。 */
export interface CustomDomainInfo {
  hostname: string;
  status: CustomDomainStatus;
  apiStatus: CustomDomainApiStatus | null;
  dnsRecords: CustomDomainDnsRecord[];
  lastError: string | null;
  lastCheckedAt: string | null;
  verifiedAt: string | null;
}

/** Host をレジストリのキー形式（小文字・ポートなし・末尾ドットなし）へ正規化する。本家 normalizeHostname と同じ。 */
export function normalizeCustomDomainHostname(
  host: string | null | undefined,
): string | null {
  if (!host) return null;
  let h = host.trim().toLowerCase();
  if (h.startsWith('[')) {
    // IPv6 リテラル: [::1]:3000 → ::1
    const end = h.indexOf(']');
    if (end < 0) return null;
    h = h.slice(1, end);
  } else {
    h = h.split(':')[0];
  }
  h = h.replace(/\.$/, '');
  return h.length > 0 ? h : null;
}

const HOSTNAME_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** 独自ドメインとして登録できるホスト名か（スキーム・パス・ポートなし、ドット必須）。本家 isValidHostname と同じ。 */
export function isValidCustomDomainHostname(hostname: string): boolean {
  if (hostname.length === 0 || hostname.length > 253) return false;
  if (!hostname.includes('.')) return false;
  return hostname.split('.').every((label) => HOSTNAME_LABEL.test(label));
}

/** 本家自身のホスト（独自ドメインには使えない）。本家 isDefaultHost と同じ。 */
export function isDefaultCustomDomainHost(hostname: string): boolean {
  return (
    hostname === 'push-taro.com' ||
    hostname === 'www.push-taro.com' ||
    hostname.endsWith('.hosted.app') ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '::1'
  );
}

/** 予約済みで登録できないホスト名か。本家 isReservedHostname と同じ。 */
export function isReservedCustomDomainHostname(hostname: string): boolean {
  if (isDefaultCustomDomainHost(hostname)) return true;
  if (hostname === 'push-taro.com') return true;
  if (hostname.endsWith('.push-taro.com')) return true;
  return false;
}

function parseDnsRecord(value: unknown): CustomDomainDnsRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.domainName !== 'string' ||
    typeof record.type !== 'string' ||
    typeof record.rdata !== 'string'
  ) {
    return null;
  }
  return {
    domainName: record.domainName,
    type: record.type,
    rdata: record.rdata,
    requiredAction: record.requiredAction === 'REMOVE' ? 'REMOVE' : 'ADD',
  };
}

function parseApiStatus(value: unknown): CustomDomainApiStatus | null {
  if (typeof value !== 'object' || value === null) return null;
  const status = value as Record<string, unknown>;
  if (
    typeof status.hostState !== 'string' ||
    typeof status.ownershipState !== 'string' ||
    typeof status.certState !== 'string'
  ) {
    return null;
  }
  return {
    hostState: status.hostState,
    ownershipState: status.ownershipState,
    certState: status.certState,
  };
}

function parseStatus(value: unknown): CustomDomainStatus | null {
  return (CUSTOM_DOMAIN_STATUSES as readonly string[]).includes(
    value as string,
  )
    ? (value as CustomDomainStatus)
    : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** 本家受付 API の domain オブジェクトを防御的に解釈する。不正なら null。 */
export function parseCustomDomainInfo(value: unknown): CustomDomainInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const data = value as Record<string, unknown>;
  const hostname =
    typeof data.hostname === 'string'
      ? normalizeCustomDomainHostname(data.hostname)
      : null;
  const status = parseStatus(data.status);
  if (!hostname || !status) return null;
  const dnsRecords = Array.isArray(data.dnsRecords)
    ? data.dnsRecords
        .map(parseDnsRecord)
        .filter((r): r is CustomDomainDnsRecord => r !== null)
    : [];
  return {
    hostname,
    status,
    apiStatus: parseApiStatus(data.apiStatus),
    dnsRecords,
    lastError: stringOrNull(data.lastError),
    lastCheckedAt: stringOrNull(data.lastCheckedAt),
    verifiedAt: stringOrNull(data.verifiedAt),
  };
}

/** コンソール表示用の状態区分。 */
export type CustomDomainDisplayState =
  | 'none'
  | 'applying'
  | 'dns'
  | 'active'
  | 'error'
  | 'disabled';

/**
 * ドメイン情報から表示状態を決める（純粋関数）。
 * - active は接続完了（lastError が残っていても完了を優先する）
 * - pending で DNS レコードが案内されていれば「DNS設定待ち」、
 *   まだなら「申請中」。lastError があればエラー表示を優先する
 * - disabled は解除済み、null は未申請
 */
export function customDomainDisplayState(
  info: Pick<CustomDomainInfo, 'status' | 'dnsRecords' | 'lastError'> | null,
): CustomDomainDisplayState {
  if (!info) return 'none';
  if (info.status === 'disabled') return 'disabled';
  if (info.status === 'active') return 'active';
  if (info.lastError) return 'error';
  if (info.dnsRecords.length > 0) return 'dns';
  return 'applying';
}

// ─── プロジェクトドキュメント側の表示用ミラー ─────────────────────────────

/** ミラー項目（customDomain / customDomainStatus）の読み取り形。 */
export interface CustomDomainMirror {
  customDomain: string | null;
  customDomainStatus: CustomDomainStatus | null;
}

/** ドキュメントのミラー項目を防御的に読む（導入前の項目欠落は null に倒す）。 */
export function parseCustomDomainMirror(
  data: Record<string, unknown>,
): CustomDomainMirror {
  return {
    customDomain: normalizeCustomDomainMirrorHostname(data.customDomain),
    customDomainStatus: parseStatus(data.customDomainStatus),
  };
}

/** ミラーのホスト名の正規化（不正・欠落は null）。updateEvent の保存前にも使う。 */
export function normalizeCustomDomainMirrorHostname(
  value: unknown,
): string | null {
  if (typeof value !== 'string') return null;
  const normalized = normalizeCustomDomainHostname(value);
  if (!normalized || !isValidCustomDomainHostname(normalized)) return null;
  return normalized;
}

/** ミラーの状態の正規化（未知の値は null）。updateEvent の保存前にも使う。 */
export function normalizeCustomDomainMirrorStatus(
  value: unknown,
): CustomDomainStatus | null {
  return parseStatus(value);
}
