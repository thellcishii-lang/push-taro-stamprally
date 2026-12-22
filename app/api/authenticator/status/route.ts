// app/api/authenticator/status/route.ts
/**
 * Authenticator 連携の状態を返す
 *
 * 参照元: components/VisitorAuthenticatorLink.tsx
 * 本人確認は端末認証の ID トークン（uid）で判定する。本家と同じ方式。
 *
 * この製品自身の連携に加え、共通ポータル（push-taro.com）で連携済みかも
 * 返す（portalCovered / portalRecoveryId）。ポータルで1回連携すれば
 * 全製品が自動で対象になるため、画面は「連携済み（ポータル）」表示に
 * 切り替えて、この製品での連携手順を出さない。ポータルの確認に失敗した
 * 場合は portalCovered: false に倒し、従来表示のままにする。
 * portalSessionUrl は「ポータルで連携する」リンクの飛び先
 * （lib/portal-link はサーバー専用のため URL はここで組み立てる）。
 * link_key はタイル同期（registration-status / event-register）と
 * 同じく別名解決済みの本人キーにすること。別名解決前の端末キーを
 * 渡すと本家の索引と食い違い、クッキー無しの入口で別の共通会員が
 * 作られてしまう。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  findActiveLinkByUid,
  formatRecoveryId,
  getVerifiedIdentity,
} from '@/lib/authenticator';
import { fetchPortalCoverage } from '@/lib/portal-authenticator-client';
import { buildUnifiedPortalSessionUrl } from '@/lib/portal-link';
import { getMemberAlias } from '@/lib/member-alias';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'authenticator-status', 30, 60 * 1000);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'しばらく待ってから再度お試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }

  try {
    const identity = await getVerifiedIdentity(request);
    if (!identity) {
      return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
    }

    const link = await findActiveLinkByUid(identity.uid);
    const memberId =
      (await getMemberAlias(identity.memberId).catch(() => null)) ??
      identity.memberId;
    const coverage = await fetchPortalCoverage(memberId).catch(() => null);
    const portalCovered = coverage?.authenticatorLinked === true;
    return NextResponse.json({
      linked: !!link,
      recoveryId: link ? formatRecoveryId(link.recoveryId) : null,
      portalCovered,
      portalRecoveryId: portalCovered ? coverage.recoveryId : null,
      portalSessionUrl: buildUnifiedPortalSessionUrl(memberId),
    });
  } catch (error: any) {
    console.error('[authenticator-status] エラー:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
