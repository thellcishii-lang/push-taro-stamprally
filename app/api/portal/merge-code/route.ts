// app/api/portal/merge-code/route.ts
/**
 * ポータル統合コードの発行・入力（お客さん画面「引き継ぎ・連携」）。
 *
 * 開く場所ごとに共通ポータルが分かれてしまったとき（ホーム画面の
 * マイポータルにこのプロジェクトが入っていない等）に1つにまとめる。
 * 仕組みは本家 lib/portal-merge-code.ts。
 *
 *   - POST { eventId, action: 'issue' }
 *       主案内の逆向き。このアプリ側で統合コードを発行して返す。
 *       ホーム画面のマイポータルの設定（「ポータルをまとめる」）に
 *       貼ってもらうと、貼った側の会員が残る。
 *       本人キーが未連携なら code: 'not_linked'（先に追加を案内）。
 *   - POST { eventId, code }（action 省略時は入力）
 *       従来の向き（予備）。残したいポータルで発行したコードを
 *       入力し、本人の会員をそちらへ統合する。このアプリで発行
 *       したコードが入力された場合は code: 'wrong_direction'。
 *
 * 本人キーはタイル同期・ポータル入口と同じキー（memberIdFromRequest:
 * SMS 認証は電話番号ハッシュ、端末認証は別名解決済みの端末キー）。
 * コード推測対策として発行・入力とも厳しめのレート制限を掛ける。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { issuePortalMergeCode, redeemPortalMergeCode } from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(
    request,
    'portal-merge-code',
    10,
    60 * 1000,
  );
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'しばらく待ってから再度お試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  const body = (await request.json().catch(() => ({}))) as {
    eventId?: unknown;
    action?: unknown;
    code?: unknown;
  };
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  const action = body.action === 'issue' ? 'issue' : 'redeem';
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!eventId || (action === 'redeem' && (!code || code.length > 32))) {
    return NextResponse.json(
      { error: '統合コードが正しくありません' },
      { status: 400 },
    );
  }
  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }

  if (action === 'issue') {
    const issued = await issuePortalMergeCode(event, auth.memberId);
    if (issued.status === 'not-registered') {
      return NextResponse.json(
        { error: 'このプロジェクトに登録してから表示できます' },
        { status: 403 },
      );
    }
    if (issued.status === 'not-linked') {
      return NextResponse.json(
        {
          error: '先にマイポータルへ追加してください',
          code: 'not_linked',
        },
        { status: 400 },
      );
    }
    if (issued.status === 'failed') {
      return NextResponse.json(
        { error: '統合コードを表示できませんでした' },
        { status: 502 },
      );
    }
    return NextResponse.json({
      code: issued.code,
      expiresAt: issued.expiresAt,
    });
  }

  const result = await redeemPortalMergeCode(event, auth.memberId, code);
  if (result === 'not-registered') {
    return NextResponse.json(
      { error: 'このプロジェクトに登録してから入力できます' },
      { status: 403 },
    );
  }
  if (result === 'wrong-direction') {
    return NextResponse.json(
      {
        error: 'このコードはマイポータルの設定画面で入力してください',
        code: 'wrong_direction',
      },
      { status: 400 },
    );
  }
  if (result === 'failed') {
    return NextResponse.json(
      { error: '統合コードが正しくありません' },
      { status: 400 },
    );
  }
  return NextResponse.json({ merged: true, added: true });
}
