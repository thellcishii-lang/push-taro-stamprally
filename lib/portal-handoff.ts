// lib/portal-handoff.ts
/**
 * 共通ポータル → スタンプラリーへの引き継ぎトークンの検証（サーバー専用）。
 *
 * ポータル（push-taro.com）のタイルから開かれたとき、リンクに付いた
 * 署名付きトークンを自前の PORTAL_LINK_SECRET で検証し、本家の
 * 本人キー解決 API で「ポータルの誰か」をスタンプラリーの memberId に
 * 変換する。変換できたら lib/member-alias.ts で今の端末キーを本人の
 * memberId へ結び付ける（app/api/portal/handoff/route.ts）。
 *
 * トークン形式は本家 lib/portal-handoff.ts と同じ:
 * base64url(payload) + '.' + base64url(HMAC-SHA256)
 * payload: { v: 1, pm: 共通会員ID, pr: 'stamprally', d: 参加先ID, exp: 失効(秒) }
 */
import crypto from 'crypto';
import { PORTAL_LINK_PRODUCT } from './portal-link';

export const PORTAL_IDENTITY_RESOLVE_URL =
  'https://push-taro.com/api/portal/identity/resolve';

export interface VerifiedPortalHandoff {
  portalMemberId: string;
  destinationId: string;
}

function base64UrlDecode(part: string): Buffer | null {
  try {
    return Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  } catch {
    return null;
  }
}

/**
 * 引き継ぎトークンを検証する。署名・失効・製品が合わなければ null。
 * シークレット未設定の環境でも null（引き継ぎなしで従来どおり開く）。
 */
export function verifyPortalHandoffToken(
  token: unknown,
  options?: { secret?: string | null; nowSeconds?: number },
): VerifiedPortalHandoff | null {
  if (typeof token !== 'string' || !token) return null;
  const secret =
    options?.secret ??
    (typeof process !== 'undefined'
      ? process.env.PORTAL_LINK_SECRET?.trim() || null
      : null);
  if (!secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadPart, signaturePart] = parts;
  const signature = base64UrlDecode(signaturePart);
  const payloadBuffer = base64UrlDecode(payloadPart);
  if (!signature || !payloadBuffer) return null;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(payloadPart)
    .digest();
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(signature, expected)) return null;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(payloadBuffer.toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (
    payload.v !== 1 ||
    payload.pr !== PORTAL_LINK_PRODUCT ||
    typeof payload.pm !== 'string' ||
    !payload.pm ||
    typeof payload.d !== 'string' ||
    !payload.d ||
    typeof payload.exp !== 'number' ||
    payload.exp < nowSeconds
  ) {
    return null;
  }
  return { portalMemberId: payload.pm, destinationId: payload.d };
}

type ResolveFetchFn = (
  url: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/**
 * 本家の本人キー解決 API で、共通会員IDをスタンプラリーの memberId に
 * 変換する。未連携・失敗時は null（例外は投げない）。
 */
export async function resolvePortalMemberId(
  portalMemberId: string,
  options?: { secret?: string | null; fetchFn?: ResolveFetchFn },
): Promise<string | null> {
  const secret =
    options?.secret ??
    (typeof process !== 'undefined'
      ? process.env.PORTAL_LINK_SECRET?.trim() || null
      : null);
  if (!secret) return null;
  const doFetch: ResolveFetchFn =
    options?.fetchFn ?? ((url, init) => fetch(url, init));
  try {
    const res = await doFetch(PORTAL_IDENTITY_RESOLVE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify({
        product: PORTAL_LINK_PRODUCT,
        portalMemberId,
      }),
    });
    if (!res.ok) {
      console.warn('[portal-handoff] 本人キー解決が失敗:', res.status);
      return null;
    }
    const data = (await res.json().catch(() => null)) as {
      memberId?: unknown;
    } | null;
    return typeof data?.memberId === 'string' && data.memberId
      ? data.memberId
      : null;
  } catch (error) {
    console.warn('[portal-handoff] 本人キー解決でエラー:', error);
    return null;
  }
}
