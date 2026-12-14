// app/api/authenticator/confirm/route.ts
/**
 * Authenticator 連携の確定（6桁コードの確認）
 *
 * 参照元: components/VisitorAuthenticatorLink.tsx
 * 検証は lib/authenticator のトランザクションで行い、試行制限
 * （5回失敗で30分ロック）とリプレイ防止が効く。本家と同じ方式。
 * 確定時に、その端末の本人キー（memberId）を連携ドキュメントへ
 * 補助キーとして記録する（引き継ぎ時の旧端末解決に使う）。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  confirmLink,
  findPendingLinkByUid,
  formatRecoveryId,
  getVerifiedIdentity,
} from '@/lib/authenticator';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'authenticator-confirm', 10, 60 * 1000);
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

    const body = await request.json().catch(() => ({}));
    const code = typeof body?.code === 'string' ? body.code : '';
    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      return NextResponse.json(
        { error: '6桁のコードをご入力ください' },
        { status: 400 },
      );
    }

    const pending = await findPendingLinkByUid(identity.uid);
    if (!pending) {
      return NextResponse.json(
        { error: '連携の準備ができていません。最初からやり直してください' },
        { status: 400 },
      );
    }

    const result = await confirmLink(pending, code, { memberId: identity.memberId });

    if (!result.ok) {
      if (result.reason === 'locked') {
        return NextResponse.json(
          { error: '試行回数が上限に達しました。しばらく待ってから再度お試しください' },
          { status: 429 },
        );
      }
      return NextResponse.json(
        { error: 'コードが正しくありません。認証アプリに表示されている最新のコードをご入力ください' },
        { status: 400 },
      );
    }

    return NextResponse.json({
      recoveryId: formatRecoveryId(pending.recoveryId),
    });
  } catch (error: any) {
    console.error('[authenticator-confirm] エラー:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
