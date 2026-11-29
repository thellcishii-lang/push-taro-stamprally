// app/api/events/[eventId]/notices/route.ts
// 来場者本人の「お知らせ」一覧: 送信済みプッシュを読み返すための取得専用 API。
// 認証はクーポン取得と同じ作法: 認証方式に応じたトークンから memberId を
// 導き（lib/event-member-auth.ts）、購読者レコードがある来場者にだけ返す
// （未登録の来場者では読めない）。
// 文面は本人の言語（購読者レコードの lang、無ければイベントのデフォルト）で
// 解決し、添付ファイル（宣伝 PDF / 画像）のリンク先もあわせて返す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { getCoupon } from '@/lib/event-coupon';
import { buildNotices, listCampaigns } from '@/lib/event-push';
import { isLocale, pickLocalizedText, resolveLocale } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;

  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;
  const memberId = auth.memberId;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json({ error: 'イベントが見つかりません' }, { status: 404 });
  }

  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId)
    .get();
  if (!subscriberSnap.exists) {
    return NextResponse.json(
      { error: 'このイベントに登録していません' },
      { status: 403 },
    );
  }

  // 表示言語: 画面の指定 > 購読者の言語 > イベントのデフォルト > 日本語
  const langParam = new URL(request.url).searchParams.get('lang');
  const locale = isLocale(langParam)
    ? langParam
    : resolveLocale(subscriberSnap.data()?.lang, event.defaultLocale);

  const campaigns = await listCampaigns(eventId);
  const notices = buildNotices(campaigns, locale, event.defaultLocale);

  // 添付クーポンを解決する: 実在し公開中のクーポンだけ、タイトル付きで返す
  // （参加者はお知らせからそのまま取得できる）。
  const couponIds = [
    ...new Set(notices.map((n) => n.couponId).filter((id) => id !== null)),
  ] as string[];
  const couponMap = new Map<string, { id: string; title: string }>();
  await Promise.all(
    couponIds.map(async (couponId) => {
      const coupon = await getCoupon(eventId, couponId);
      if (coupon && coupon.active) {
        couponMap.set(couponId, {
          id: couponId,
          title:
            pickLocalizedText(coupon.titleI18n, locale, event.defaultLocale) ||
            coupon.title,
        });
      }
    }),
  );
  const enriched = notices.map((notice) => ({
    ...notice,
    coupon: notice.couponId ? (couponMap.get(notice.couponId) ?? null) : null,
  }));

  // マルチテナント: ポータルの未読バッジ用に、最終確認時刻を記録する
  // （失敗してもお知らせの取得自体は止めない）。
  try {
    await subscriberSnap.ref.update({
      lastNoticeSeenAt: new Date().toISOString(),
    });
  } catch (error) {
    console.warn('[EVENT] お知らせの最終確認記録をスキップ:', error);
  }

  return NextResponse.json({ notices: enriched });
}
