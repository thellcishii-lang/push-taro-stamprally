// app/api/events/[eventId]/coupons/[couponId]/approval/route.ts
// 主催者向け: 参加店が発行したクーポンの承認・却下。
// - 承認: 公開条件（発行手数料の支払い待ちでない・方式「課金」なら
//   クーポン可）が揃っていないクーポンは承認できない（409）。
//   先に入金確認（手動入金・クーポン可の切り替え）が要る。
// - 却下: クーポンを削除する。お客さんの取得記録があるクーポンは
//   削除できない（409）。旧ドキュメントの却下済み（rejected）も
//   同じ削除で扱う（読み取り側の表示は従来どおり残る）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import {
  deleteCoupon,
  evaluateCouponApproval,
  getCoupon,
  getExhibitor,
  setCouponApproval,
} from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
  const decision = body.decision;
  if (decision !== 'approved' && decision !== 'rejected') {
    return NextResponse.json(
      { error: 'decision は approved / rejected のいずれかです' },
      { status: 400 },
    );
  }

  const existing = await getCoupon(eventId, couponId);
  if (!existing) {
    return NextResponse.json({ error: 'クーポンが見つかりません' }, { status: 404 });
  }

  if (decision === 'rejected') {
    const result = await deleteCoupon(eventId, couponId);
    if (!result.ok) {
      if (result.reason === 'not-found') {
        return NextResponse.json({ error: 'クーポンが見つかりません' }, { status: 404 });
      }
      return NextResponse.json(
        {
          error:
            'お客さんが取得済みのクーポンは却下（削除）できません。取得記録があるため、非公開化で対応してください',
          claimedCount: result.claimedCount,
          redeemedCount: result.redeemedCount,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ coupon: result.coupon, deleted: true });
  }

  const exhibitor = await getExhibitor(eventId, existing.exhibitorId);
  const approval = evaluateCouponApproval(
    existing,
    guard.event.couponSettings,
    exhibitor?.couponPaid === true,
  );
  if (!approval.allowed) {
    return NextResponse.json(
      {
        error:
          approval.reason === 'payment-pending'
            ? '発行手数料の支払い待ちのため承認できません。入金確認後に承認してください'
            : '未入金のため承認できません。入金確認後に承認してください',
      },
      { status: 409 },
    );
  }

  const coupon = await setCouponApproval(eventId, couponId, 'approved');
  if (!coupon) {
    return NextResponse.json({ error: 'クーポンが見つかりません' }, { status: 404 });
  }
  return NextResponse.json({ coupon });
}
