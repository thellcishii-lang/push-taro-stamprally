// app/api/ai/v1/events/[eventId]/setup-status/route.ts
// AI編集: ガイド付きセットアップ用のセットアップ状況（読み取り専用）。
// 主催者が AI を連携した直後、AI が「まず何からやるか」を判断し、
// 未完了の項目を順に質問していくための入口。項目の導出は
// lib/event-setup-status.ts（実データから完了／未完了を導く）。
import { NextResponse } from 'next/server';
import { requireAiEditKey } from '@/lib/event-auth';
import { listExhibitors, listCoupons } from '@/lib/event-coupon';
import { listSitePages } from '@/lib/event-site-pages';
import { listCampaigns } from '@/lib/event-push';
import { deriveSetupStatus } from '@/lib/event-setup-status';
import { resolvePublicOrigin } from '@/lib/app-origin';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const event = guard.event;

  const [exhibitors, coupons, pages, campaigns] = await Promise.all([
    listExhibitors(eventId),
    listCoupons(eventId),
    listSitePages(eventId),
    listCampaigns(eventId),
  ]);

  // 応答内のURLには公開 origin を使う（内部ホストを漏らさない）
  const origin = resolvePublicOrigin(request);
  const status = deriveSetupStatus(
    event,
    {
      shops: exhibitors.filter((e) => e.kind === 'shop').length,
      spots: exhibitors.filter((e) => e.kind === 'spot').length,
      advertisers: exhibitors.filter((e) => e.kind === 'advertiser').length,
      coupons: coupons.length,
      activeCoupons: coupons.filter((coupon) => coupon.active).length,
      publishedSitePages: pages.filter((page) => page.published).length,
      pushDrafts: campaigns.filter((c) => c.status === 'draft').length,
      pushScheduled: campaigns.filter((c) => c.status === 'scheduled').length,
    },
    origin,
  );

  return NextResponse.json({
    event: { id: event.id, name: event.name, status: event.status },
    ...status,
    summary: status.next
      ? `セットアップは ${status.progress.requiredDone}/${status.progress.requiredTotal} 項目（必須）まで進んでいます。次は「${status.next.label}」です。`
      : 'セットアップ項目はすべて完了しています。',
  });
}
