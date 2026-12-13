// app/api/events/[eventId]/ads/route.ts
// 管理画面（広告管理）用: 広告を持つ店の一覧。プロジェクト所有者だけ。
// 申請中の店が先に並ぶ（lib/event-ads.ts の listAdsForAdmin）。
// 一覧を返す前に未入金分の Stripe 突き合わせを行う
// （lib/stripe-reconcile.ts。Webhook が届かなかった支払いを反映する）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import {
  listAdPlacements,
  listAdvertisersForAdmin,
  listAdsForAdmin,
  resolveAdAvailability,
  resolveAdsOptionEnabled,
} from '@/lib/event-ads';
import {
  listAdApplicationsForAdmin,
  listPendingApplications,
} from '@/lib/event-apply';
import { listShopBillings } from '@/lib/event-billing';
import { reconcileEventPayments } from '@/lib/stripe-reconcile';
import { findOrganizerByOwnerUid } from '@/lib/organizers';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
  if (organizer?.billingOptionEnabled) {
    const [billings, placements, applications] = await Promise.all([
      listShopBillings(db, eventId),
      listAdPlacements(db, eventId),
      listPendingApplications(db, eventId),
    ]);
    await reconcileEventPayments(db, organizer.contractId, {
      billings,
      placements,
      applications,
    });
  }

  const [ads, advertisers, applications, adsOptionEnabled, availability] =
    await Promise.all([
      listAdsForAdmin(db, eventId),
      listAdvertisersForAdmin(db, eventId),
      listAdApplicationsForAdmin(db, eventId),
      resolveAdsOptionEnabled(guard.event.ownerUid),
      resolveAdAvailability(db, guard.event.ownerUid),
    ]);
  return NextResponse.json({
    ads,
    // 広告主（協賛）の一覧と広告申込の一覧（広告管理の同格表示用）
    advertisers,
    applications,
    // 広告の設定も一緒に返す（管理画面の案内表示用）
    adsEnabled: guard.event.adsEnabled,
    adsSlots: guard.event.adsSlots,
    adsPrice: guard.event.adsPrice,
    adsApplicationEnabled: guard.event.adsApplicationEnabled,
    adsOptionEnabled,
    // 支払いリンク発行・手動入金の出し分け用
    stripeConfigured: availability.stripeConfigured,
    billingAddressRequired: organizer?.billingOptionEnabled === true,
  });
}
