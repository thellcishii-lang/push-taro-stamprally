// app/api/ai/v1/events/[eventId]/advertisers/[exhibitorId]/reject/route.ts
// AI編集: 広告の却下（申請版の破棄。掲載版は残る）。
// 承認と同じく主催者の確認（confirmed: true）を必須にする。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import {
  getShopAd,
  isAdsActionAllowed,
  rejectShopAd,
  resolveAdsOptionEnabled,
} from '@/lib/event-ads';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor || exhibitor.kind !== 'advertiser') {
    return NextResponse.json(
      { error: 'その広告主は見つかりません。' },
      { status: 404 },
    );
  }
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object') {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // body は任意。確認が無ければ下で止める。
  }
  const ad = await getShopAd(db, eventId, exhibitorId);
  if (!ad.pending) {
    return NextResponse.json(
      { error: '承認待ちの広告がありません。' },
      { status: 409 },
    );
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      {
        error:
          '広告の却下は主催者の確認が必要です。対象の広告（広告主・タイトル）を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        pendingAd: ad.pending,
        summary: `広告主「${exhibitor.name}」の広告「${ad.pending.title}」を却下します`,
      },
      { status: 409 },
    );
  }
  const adsOptionEnabled = await resolveAdsOptionEnabled(guard.event.ownerUid);
  if (
    !isAdsActionAllowed('review', {
      adsOptionEnabled,
      adsEnabled: guard.event.adsEnabled,
    })
  ) {
    return NextResponse.json(
      { error: '広告オプションが有効でないため、却下できません。' },
      { status: 403 },
    );
  }
  const result = await rejectShopAd(db, eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const summary = `広告を却下しました（${exhibitor.name}：「${ad.pending.title}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `advertisers/${exhibitorId}/reject`,
    summary,
  });
  return NextResponse.json({ ok: true, ad: result.ad, summary });
}
