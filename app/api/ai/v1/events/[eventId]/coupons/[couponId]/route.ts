// app/api/ai/v1/events/[eventId]/coupons/[couponId]/route.ts
// AI編集: クーポン1件の編集・公開/非公開の切り替え。
// 保存は lib/event-coupon.ts の updateCoupon を通す（翻訳の作り直しと
// 取得/使用期間の検証、公開可否の判定はそちら側）。削除は v1 では
// 扱わない。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getCoupon, updateCoupon } from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

/** 期間の入力（'YYYY-MM-DD' の文字列か null のどちらかだけ通す）。 */
function windowInput(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return undefined;
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const existing = await getCoupon(eventId, couponId);
  if (!existing) {
    return NextResponse.json(
      {
        error:
          'そのクーポンは見つかりません。先にクーポン一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  try {
    const coupon = await updateCoupon(eventId, couponId, {
      title: typeof body.title === 'string' ? body.title : undefined,
      description:
        typeof body.description === 'string' ? body.description : undefined,
      keywords: Array.isArray(body.keywords)
        ? body.keywords.filter((k): k is string => typeof k === 'string')
        : undefined,
      active: typeof body.active === 'boolean' ? body.active : undefined,
      claimFrom: windowInput(body.claimFrom),
      claimUntil: windowInput(body.claimUntil),
      useFrom: windowInput(body.useFrom),
      useUntil: windowInput(body.useUntil),
    });
    if (!coupon) {
      return NextResponse.json(
        { error: 'そのクーポンは見つかりません。' },
        { status: 404 },
      );
    }
    const summary = `クーポンを変更しました（${coupon.exhibitorName}：「${coupon.title}」・${coupon.active ? '公開中' : '非公開'}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'update',
      target: `coupons/${couponId}`,
      summary,
    });
    return NextResponse.json({ coupon, summary });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'クーポンの変更に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
