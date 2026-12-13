// app/api/events/[eventId]/ads/[exhibitorId]/advertiser-page/route.ts
// 主催者が広告主ページ（説明・画像・リンク・ベーシック/LP風）を編集する。
// 広告主自身の編集は shop-ad/advertiser-page 側。どちらも同じ
// saveAdvertiserPage を通す。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import { validateAdvertiserPageInput } from '@/lib/event-advertiser';
import { saveAdvertiserPage } from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const validation = validateAdvertiserPageInput(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }
  const result = await saveAdvertiserPage(
    db,
    eventId,
    exhibitorId,
    validation.value,
    validation.pageStyle,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({
    ok: true,
    advertiserPage: result.state.page,
    pageStyle: result.state.pageStyle,
  });
}
