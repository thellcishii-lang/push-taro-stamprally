// app/api/ai/v1/events/[eventId]/route.ts
// AI編集: プロジェクトの現状まとめ（読み取り専用）。
// AI が編集を始める前に、プロジェクトの状態・サイト設定（表示内容）・
// 各コンテンツの件数と、参加店（クーポン作成時に exhibitorId が要る）の
// 一覧を1回で把握するための入口。
import { NextResponse } from 'next/server';
import { requireAiEditKey } from '@/lib/event-auth';
import { listExhibitors, listCoupons } from '@/lib/event-coupon';
import { listSitePages } from '@/lib/event-site-pages';
import { listCampaigns } from '@/lib/event-push';
import { pickAiSiteSettings } from '@/lib/event-ai-edit';
import { listThreadsAwaitingAiReply } from '@/lib/event-chat-store';
import { AI_CHAT_THREAD_LIST_LIMIT } from '@/lib/event-chat';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const event = guard.event;

  const [exhibitors, coupons, pages, campaigns, chatAwaiting] =
    await Promise.all([
      listExhibitors(eventId),
      listCoupons(eventId),
      listSitePages(eventId),
      listCampaigns(eventId),
      listThreadsAwaitingAiReply(eventId, AI_CHAT_THREAD_LIST_LIMIT),
    ]);

  return NextResponse.json({
    event: {
      id: event.id,
      name: event.name,
      status: event.status,
      startDate: event.startDate,
      endDate: event.endDate,
      defaultLocale: event.defaultLocale,
      couponCap: event.couponCap,
      // クーポン投稿設定（参加店からの投稿のオンオフ・方式）。AI編集の
      // 作成はこの設定の影響を受けないが、参加店発行クーポンの状態
      // （承認待ち・未入金）を読み解くために出す。
      couponSettings: event.couponSettings,
      // 広告の設定（広告主の管理に使う）。申込フォームの出し分けも出す。
      adsEnabled: event.adsEnabled,
      adsPrice: event.adsPrice,
      adsSlots: event.adsSlots,
      adsApplicationEnabled: event.adsApplicationEnabled,
      portalEnabled: event.portalEnabled,
      // ガチャの設定（等位は /gacha で読み書きする）。
      gachaEnabled: event.gachaEnabled,
      gachaPrizes: event.gachaPrizes,
    },
    siteSettings: pickAiSiteSettings(event),
    // 参加者画面設定（/visitor-settings で読み書きする）。
    visitorSettings: {
      bandDisplayName: event.bandDisplayName,
      appIconUrl: event.appIconUrl,
    },
    counts: {
      exhibitors: exhibitors.length,
      advertisers: exhibitors.filter((e) => e.kind === 'advertiser').length,
      coupons: coupons.length,
      sitePages: pages.length,
      notices: event.siteNotes.length,
      pushScheduled: campaigns.filter((c) => c.status === 'scheduled').length,
      pushDrafts: campaigns.filter((c) => c.status === 'draft').length,
      pushSent: campaigns.filter((c) => c.status === 'sent').length,
      // 問い合わせチャットの返信待ち（AI自動返信の対象。最大20件まで数える）
      chatAwaitingReply: chatAwaiting.length,
    },
    exhibitors: exhibitors.map((exhibitor) => ({
      id: exhibitor.id,
      name: exhibitor.name,
      kind: exhibitor.kind,
      // クーポン可（入金確認済み）。方式「課金」のときの公開条件の読み解き用。
      couponPaid: exhibitor.couponPaid,
    })),
  });
}
