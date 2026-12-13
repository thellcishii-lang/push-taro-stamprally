// app/api/events/[eventId]/shop-ad/advertiser-page/route.ts
// 広告主（協賛）自身が自分の広告主ページ（説明・画像・リンク・
// ベーシック/LP風）を保存する。実行できるのは広告主セッションだけ
// （参加店は店舗ページ側でプロフィールを編集する）。
import { NextResponse } from 'next/server';
import { requireEventExhibitor } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import { validateAdvertiserPageInput } from '@/lib/event-advertiser';
import { saveAdvertiserPage } from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;
  const { exhibitor } = guard;

  if (exhibitor.kind !== 'advertiser') {
    return NextResponse.json(
      { error: '広告主ページは広告主アカウントだけが編集できます' },
      { status: 403 },
    );
  }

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
    exhibitor.id,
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
