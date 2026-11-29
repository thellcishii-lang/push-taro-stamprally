// app/api/portal/home/route.ts
// マルチテナント（お客さんポータル）のホーム取得: プロフィールと、参加中の
// プロジェクトのタイル（未読数・使えるクーポン数・通知オンオフ）を返す。
// 本人確認は端末認証の ID トークンから導く memberId（lib/portal.ts）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import { getEvent } from '@/lib/event-store';
import { buildNotices, listCampaigns } from '@/lib/event-push';
import { listClaimsByMember } from '@/lib/event-coupon';
import { EVENT_FREE_COUPONS_COLLECTION } from '@/lib/event-stamp';
import { resolveLocale } from '@/lib/i18n';
import {
  countUnreadNotices,
  getPortalProfile,
  listPortalEventIds,
  resolvePortalMember,
  type PortalTile,
} from '@/lib/portal';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await resolvePortalMember(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }
  const { memberId } = auth;

  const profile = await getPortalProfile(memberId);
  const eventIds = await listPortalEventIds(memberId);

  const tiles = (
    await Promise.all(
      eventIds.map(async (eventId): Promise<PortalTile | null> => {
        const event = await getEvent(eventId);
        if (!event) return null;
        const subscriberSnap = await db
          .collection('events')
          .doc(eventId)
          .collection(EVENT_SUBCOLLECTIONS.subscribers)
          .doc(memberId)
          .get();
        if (!subscriberSnap.exists) return null;
        const sub = subscriberSnap.data() ?? {};
        const locale = resolveLocale(sub.lang, event.defaultLocale);

        const campaigns = await listCampaigns(eventId);
        const notices = buildNotices(campaigns, locale, event.defaultLocale);
        const lastSeenAt =
          typeof sub.lastNoticeSeenAt === 'string'
            ? sub.lastNoticeSeenAt
            : null;
        const unreadCount = countUnreadNotices(notices, lastSeenAt);

        const claims = await listClaimsByMember(eventId, memberId);
        const claimedCount = claims.filter(
          (c) => c.status === 'claimed',
        ).length;
        const freeSnap = await db
          .collection('events')
          .doc(eventId)
          .collection(EVENT_FREE_COUPONS_COLLECTION)
          .where('memberId', '==', memberId)
          .get();
        const freeCount = freeSnap.docs.filter(
          (d) => d.data().status === 'active',
        ).length;

        return {
          eventId,
          name: event.name,
          themeColor: event.themeColor,
          url: `/e/${eventId}`,
          unreadCount,
          couponCount: claimedCount + freeCount,
          muted: profile?.mutedEventIds.includes(eventId) ?? false,
        };
      }),
    )
  ).filter((t): t is PortalTile => t !== null);

  return NextResponse.json({ profile, tiles });
}
