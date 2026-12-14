// app/api/authenticator/unlink/route.ts
/**
 * Authenticator 連携の解除
 *
 * 参照元: components/VisitorAuthenticatorLink.tsx（トグルをオフにする操作）
 * 連携ドキュメントをシードごと削除する。解除後は、復旧IDとコードによる
 * 引き継ぎはできなくなる（再連携は新しい復旧IDで最初から）。本家と同じ方式。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { deleteLinksByUid, getVerifiedIdentity } from '@/lib/authenticator';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'authenticator-unlink', 10, 60 * 1000);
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

    await deleteLinksByUid(identity.uid);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[authenticator-unlink] エラー:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
