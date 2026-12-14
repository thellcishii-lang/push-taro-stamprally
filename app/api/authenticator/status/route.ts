// app/api/authenticator/status/route.ts
/**
 * Authenticator 連携の状態を返す
 *
 * 参照元: components/VisitorAuthenticatorLink.tsx
 * 本人確認は端末認証の ID トークン（uid）で判定する。本家と同じ方式。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  findActiveLinkByUid,
  formatRecoveryId,
  getVerifiedIdentity,
} from '@/lib/authenticator';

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
    return NextResponse.json({
      linked: !!link,
      recoveryId: link ? formatRecoveryId(link.recoveryId) : null,
    });
  } catch (error: any) {
    console.error('[authenticator-status] エラー:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
