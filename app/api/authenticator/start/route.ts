// app/api/authenticator/start/route.ts
/**
 * Authenticator 連携の開始（シードと復旧IDの発行）
 *
 * 参照元: components/VisitorAuthenticatorLink.tsx
 *
 * otpauth URI（シードを含む）を返すのはこのAPIの一度きり。
 * アカウントラベルには復旧IDを埋め込む（Authenticator の一覧で
 * コードと復旧IDが同じ行に並ぶ形）。本家と同じ方式。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  createPendingLink,
  findActiveLinkByUid,
  formatRecoveryId,
  getVerifiedIdentity,
} from '@/lib/authenticator';
import { buildOtpAuthUri } from '@/lib/totp';

export const dynamic = 'force-dynamic';

const ISSUER = 'Push-taro';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'authenticator-start', 10, 60 * 1000);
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

    const active = await findActiveLinkByUid(identity.uid);
    if (active) {
      return NextResponse.json({ error: '既に連携済みです' }, { status: 400 });
    }

    const { recoveryId, seedBase32 } = await createPendingLink(identity.uid);
    const displayId = formatRecoveryId(recoveryId);
    const otpauthUri = buildOtpAuthUri({
      issuer: ISSUER,
      account: displayId,
      secretBase32: seedBase32,
    });

    return NextResponse.json({ recoveryId: displayId, otpauthUri, secretBase32: seedBase32 });
  } catch (error: any) {
    console.error('[authenticator-start] エラー:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
