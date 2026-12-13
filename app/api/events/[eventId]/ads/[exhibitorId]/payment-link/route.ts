// app/api/events/[eventId]/ads/[exhibitorId]/payment-link/route.ts
// 主催者が広告主（協賛）へ渡す支払いリンク（Stripe Checkout）を発行する。
// 広告主自身の申込（shop-ad/checkout）と同じ startAdPlacement を通すため、
// 支払い完了後の反映は既存の広告 Webhook が担う（自動で支払い済みに
// なるのは Webhook の支払い記録が入ってから。ここではリンク発行だけ）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import { getExhibitor } from '@/lib/event-coupon';
import {
  getAdPlacement,
  isAdsActionAllowed,
  resolveAdAvailability,
  resolveAdsOptionEnabled,
  startAdPlacement,
} from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const { event } = guard;

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor) {
    return NextResponse.json({ error: '広告主が見つかりません' }, { status: 404 });
  }
  if (exhibitor.kind !== 'advertiser') {
    return NextResponse.json(
      { error: '支払いリンクの発行は広告主だけが対象です' },
      { status: 403 },
    );
  }
  if (!event.adsEnabled || event.adsPrice === null || event.adsPrice <= 0) {
    return NextResponse.json(
      { error: '有料の広告料金が設定されていないため、支払いリンクを発行できません' },
      { status: 404 },
    );
  }
  const adsOptionEnabled = await resolveAdsOptionEnabled(event.ownerUid);
  if (
    !isAdsActionAllowed('checkout', {
      adsOptionEnabled,
      adsEnabled: event.adsEnabled,
    })
  ) {
    return NextResponse.json(
      { error: '広告オプションが有効でないため、支払いリンクを発行できません' },
      { status: 403 },
    );
  }
  const availability = await resolveAdAvailability(db, event.ownerUid);
  if (!availability.available || !availability.organizer) {
    return NextResponse.json(
      { error: 'Stripe設定が未完了のため、支払いリンクを発行できません' },
      { status: 404 },
    );
  }
  const existing = await getAdPlacement(db, eventId, exhibitorId);
  if (
    existing?.stripeSubscriptionId &&
    (existing.status === 'active' || existing.status === 'past_due')
  ) {
    return NextResponse.json(
      { error: '既にStripeでお支払い中のため、新しい支払いリンクは発行できません' },
      { status: 409 },
    );
  }

  try {
    const result = await startAdPlacement(db, {
      contractId: availability.organizer.contractId,
      eventId,
      exhibitorId,
      exhibitorName: exhibitor.name,
      monthlyAmount: event.adsPrice,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }
    return NextResponse.json({
      ok: true,
      checkoutUrl: result.checkoutUrl,
      placement: result.placement,
    });
  } catch {
    return NextResponse.json(
      { error: 'Stripeとの通信に失敗しました。時間をおいて再度お試しください' },
      { status: 502 },
    );
  }
}
