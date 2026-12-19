// lib/portal-authenticator-client.ts
// 共通ポータル（push-taro.com）の Authenticator 連携を、この製品から
// 参照するためのサーバー専用クライアント。
//
// 石井さんの設計: 連携は共通ポータルで1回だけ行う。ポータルに入っている
// 製品は、後から追加されたものも自動で対象になり、機種変更時の引き継ぎも
// ポータルの復旧ID＋コード1回で全製品分が戻る。この製品側は:
//   - 連携画面の状態表示で「連携済み（ポータル）」に切り替える（coverage）
//   - 引き継ぎ画面で、この製品の復旧IDが無い場合にポータルの復旧IDでも
//     引き継げるようにする（verify-recovery）
// の2点だけを担う。この製品自身の連携（lib/authenticator）はそのまま残す。
//
// 本家側の契約（本家 app/api/portal/authenticator/{coverage,verify-recovery}）:
//   POST https://push-taro.com/api/portal/authenticator/coverage
//     ヘッダー x-portal-secret: <PORTAL_LINK_SECRET>
//     body { product: 'stamprally', identityKey: <memberId> }
//     → { success: true, portalLinked, authenticatorLinked, recoveryId }
//   POST https://push-taro.com/api/portal/authenticator/verify-recovery
//     body { product, recoveryId, code, newIdentityKey: <新 memberId> }
//     → { success: true, identityKey: <旧 memberId|null>, rebound }
//     失敗 → { success: false, error }（400 一般 / 429 ロック）
//
// 失敗の扱い: シークレット未設定・通信失敗・想定外の応答では例外を投げず
// null を返す（呼び出し側は従来の表示・従来の引き継ぎに倒す）。検証の
// 「コードが違う」（400）と「ロック」（429）だけは結果として区別して返す。
import { PORTAL_LINK_PRODUCT, portalLinkSecret } from './portal-link';

/** 本家のカバレッジ確認 API */
export const PORTAL_AUTHENTICATOR_COVERAGE_URL =
  'https://push-taro.com/api/portal/authenticator/coverage';
/** 本家のポータル復旧検証 API */
export const PORTAL_AUTHENTICATOR_VERIFY_RECOVERY_URL =
  'https://push-taro.com/api/portal/authenticator/verify-recovery';

/** ポータル連携のカバレッジ（この製品の本人キーが守られているか） */
export interface PortalAuthenticatorCoverage {
  /** 本人キーが共通ポータルへ紐付いているか */
  portalLinked: boolean;
  /** ポータルの Authenticator 連携が有効か（＝この製品も自動で対象） */
  authenticatorLinked: boolean;
  /** 有効なポータル連携の復旧ID（表示用。無ければ null） */
  recoveryId: string | null;
}

/** ポータル復旧検証の結果（null は「確認できなかった」＝従来動作に倒す） */
export type PortalRecoveryVerifyResult =
  | { ok: true; identityKey: string | null; rebound: boolean }
  | { ok: false; locked: boolean };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PortalAuthenticatorClientDeps {
  /** 共有シークレット（省略時は環境変数 PORTAL_LINK_SECRET。null なら無動作） */
  secret?: string | null;
  fetchFn?: FetchLike;
  env?: Record<string, string | undefined>;
}

function resolveSecret(deps?: PortalAuthenticatorClientDeps): string | null {
  if (deps && deps.secret !== undefined) return deps.secret;
  return portalLinkSecret(deps?.env);
}

function resolveFetch(deps?: PortalAuthenticatorClientDeps): FetchLike {
  return deps?.fetchFn ?? ((url, init) => fetch(url, init));
}

/** coverage のリクエストボディを組み立てる（純粋関数） */
export function buildPortalCoverageBody(memberId: string): Record<string, unknown> {
  return { product: PORTAL_LINK_PRODUCT, identityKey: memberId };
}

/** verify-recovery のリクエストボディを組み立てる（純粋関数） */
export function buildPortalRecoveryBody(
  recoveryId: string,
  code: string,
  newMemberId: string,
): Record<string, unknown> {
  return {
    product: PORTAL_LINK_PRODUCT,
    recoveryId,
    code,
    newIdentityKey: newMemberId,
  };
}

/**
 * coverage の応答をカバレッジに寄せる（純粋関数）。
 * 200 かつ success:true のときだけ値を返し、それ以外は null
 * （＝確認できなかった。呼び出し側は「対象外」表示に倒す）。
 */
export function parsePortalCoverageResponse(
  status: number,
  body: unknown,
): PortalAuthenticatorCoverage | null {
  if (status !== 200 || !body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.success !== true) return null;
  return {
    portalLinked: b.portalLinked === true,
    authenticatorLinked: b.authenticatorLinked === true,
    recoveryId: typeof b.recoveryId === 'string' && b.recoveryId ? b.recoveryId : null,
  };
}

/**
 * verify-recovery の応答を検証結果に寄せる（純粋関数）。
 * - 200 + success:true → ok（identityKey は旧本人キー。null のこともある）
 * - 429 → ロック（試行上限）
 * - 400 → 一般の失敗（復旧IDかコードが違う。区別しない）
 * - それ以外（401/500/想定外）→ null（確認できなかった）
 */
export function parsePortalRecoveryResponse(
  status: number,
  body: unknown,
): PortalRecoveryVerifyResult | null {
  if (status === 429) return { ok: false, locked: true };
  if (status === 400) return { ok: false, locked: false };
  if (status !== 200 || !body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.success !== true) return null;
  return {
    ok: true,
    identityKey: typeof b.identityKey === 'string' && b.identityKey ? b.identityKey : null,
    rebound: b.rebound === true,
  };
}

async function postPortalAuthenticator(
  url: string,
  body: Record<string, unknown>,
  deps?: PortalAuthenticatorClientDeps,
): Promise<{ status: number; body: unknown } | null> {
  const secret = resolveSecret(deps);
  if (!secret) return null;
  try {
    const res = await resolveFetch(deps)(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify(body),
    });
    const parsed = await res.json().catch(() => null);
    return { status: res.status, body: parsed };
  } catch (error) {
    console.warn('[portal-authenticator-client] ポータルへの確認でエラー:', error);
    return null;
  }
}

/**
 * この製品の本人キーがポータルの連携で守られているかを確認する。
 * シークレット未設定・通信失敗・想定外応答では null（従来表示に倒す）。
 */
export async function fetchPortalCoverage(
  memberId: string,
  deps?: PortalAuthenticatorClientDeps,
): Promise<PortalAuthenticatorCoverage | null> {
  if (!memberId) return null;
  const res = await postPortalAuthenticator(
    PORTAL_AUTHENTICATOR_COVERAGE_URL,
    buildPortalCoverageBody(memberId),
    deps,
  );
  if (!res) return null;
  return parsePortalCoverageResponse(res.status, res.body);
}

/**
 * ポータルの復旧ID＋6桁コードを検証し、この製品の旧本人キーをもらう。
 * newMemberId を渡すと、ポータル側の紐付けも新キーへ付け替わる。
 * シークレット未設定・通信失敗・想定外応答では null（従来動作に倒す）。
 */
export async function verifyPortalRecovery(
  recoveryId: string,
  code: string,
  newMemberId: string,
  deps?: PortalAuthenticatorClientDeps,
): Promise<PortalRecoveryVerifyResult | null> {
  const res = await postPortalAuthenticator(
    PORTAL_AUTHENTICATOR_VERIFY_RECOVERY_URL,
    buildPortalRecoveryBody(recoveryId, code, newMemberId),
    deps,
  );
  if (!res) return null;
  return parsePortalRecoveryResponse(res.status, res.body);
}
