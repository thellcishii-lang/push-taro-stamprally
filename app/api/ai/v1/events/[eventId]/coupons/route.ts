// app/api/ai/v1/events/[eventId]/coupons/route.ts
// AI編集: クーポンの取得・作成。
// 作成は管理画面と同じ createCoupon を通す（参加店の確認・件数上限・
// 翻訳・取得/使用期間の検証はそちら側）。AI が作るクーポンは主催者発行
// として扱われ、その場で公開（active）になるため、接続ガイドでは
// 「公開前に内容を主催者へ提示して確認を取る」運用を必須としている。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { createCoupon, listCoupons } from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

/** 期間の入力（'YYYY-MM-DD' の文字列か null のどちらかだけ通す）。 */
function windowInput(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return undefined;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const coupons = await listCoupons(eventId);
  return NextResponse.json({ coupons });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const exhibitorId =
    typeof body.exhibitorId === 'string' ? body.exhibitorId : '';
  const title = typeof body.title === 'string' ? body.title : '';
  if (!exhibitorId || !title) {
    return NextResponse.json(
      {
        error:
          'exhibitorId と title が必要です。exhibitorId はプロジェクトの現状まとめ（GET /api/ai/v1/events/{eventId}）の exhibitors から、種類が shop の参加店を選んでください。',
      },
      { status: 400 },
    );
  }

  try {
    const coupon = await createCoupon(eventId, {
      exhibitorId,
      title,
      description:
        typeof body.description === 'string' ? body.description : undefined,
      keywords: Array.isArray(body.keywords)
        ? body.keywords.filter((k): k is string => typeof k === 'string')
        : undefined,
      claimFrom: windowInput(body.claimFrom),
      claimUntil: windowInput(body.claimUntil),
      useFrom: windowInput(body.useFrom),
      useUntil: windowInput(body.useUntil),
    });
    const summary = `クーポンを作成しました（${coupon.exhibitorName}：「${coupon.title}」・公開中）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'coupons',
      summary,
    });
    return NextResponse.json({ coupon, summary }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'クーポンの作成に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
