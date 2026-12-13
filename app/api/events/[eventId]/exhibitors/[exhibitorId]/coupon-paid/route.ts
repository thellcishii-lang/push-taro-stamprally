// app/api/events/[eventId]/exhibitors/[exhibitorId]/coupon-paid/route.ts
// 主催者向け: 参加店のクーポン可（入金確認済み）の切り替え。
// 投稿方式が「課金」のプロジェクトで、この参加店がクーポンを投稿・
// 公開できるかを決める。付け替えると、その参加店発行クーポンの
// 公開状態が再計算される（未入金にすると非公開、入金確認済みに
// すると承認済み・手数料支払い済みのものが公開に戻る）。
// 入金の記録そのものは店舗課金（shop-billings）の手動入金・Stripe が担い、
// ここでは「クーポンを出せる対象かどうか」の印だけを付け替える。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { getExhibitor, setExhibitorCouponPaid } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor) {
    return NextResponse.json(
      { error: '参加店が見つかりません' },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  if (typeof body.paid !== 'boolean') {
    return NextResponse.json(
      { error: 'paid（真偽値）が必要です' },
      { status: 400 },
    );
  }

  await setExhibitorCouponPaid(eventId, exhibitorId, body.paid);
  return NextResponse.json({ ok: true, couponPaid: body.paid });
}
