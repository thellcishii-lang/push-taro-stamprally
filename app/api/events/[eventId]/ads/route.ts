// app/api/events/[eventId]/ads/route.ts
// 管理画面（広告管理）用: 広告を持つ店の一覧。プロジェクト所有者だけ。
// 申請中の店が先に並ぶ（lib/event-ads.ts の listAdsForAdmin）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import {
  listAdvertisersForAdmin,
  listAdsForAdmin,
  resolveAdAvailability,
  resolveAdsOptionEnabled,
} from '@/lib/event-ads';
import { listAdApplicationsForAdmin } from '@/lib/event-apply';
import { findOrganizerByOwnerUid } from '@/lib/organizers';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const [ads, advertisers, applications, adsOptionEnabled, availability, organizer] =
    await Promise.all([
      listAdsForAdmin(db, eventId),
      listAdvertisersForAdmin(db, eventId),
      listAdApplicationsForAdmin(db, eventId),
      resolveAdsOptionEnabled(guard.event.ownerUid),
      resolveAdAvailability(db, guard.event.ownerUid),
      findOrganizerByOwnerUid(guard.event.ownerUid),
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
