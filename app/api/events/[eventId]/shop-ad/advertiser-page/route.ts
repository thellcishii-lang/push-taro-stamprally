// app/api/events/[eventId]/shop-ad/advertiser-page/route.ts
// 広告主（協賛）自身が自分の広告主ページ（説明・画像・リンク・
// ベーシック/LP風とLP風ページのスロット）を保存する。実行できるのは
// 広告主セッションだけ（参加店は店舗ページ側でプロフィールを編集する）。
// pageStyle が 'lp' になるときは、LP必須スロットがそろっていないと
// 400 で断る（不足は lpMissing）。
import { NextResponse } from 'next/server';
import { requireEventExhibitor } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import { validateAdvertiserPageInput } from '@/lib/event-advertiser';
import { saveAdvertiserPage } from '@/lib/event-ads';
import {
  missingLpSlots,
  normalizeLpPageInput,
} from '@/lib/event-lp-page';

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
  const record =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  let nextLpPage = exhibitor.lpPage;
  if (record.lpPage !== undefined) {
    try {
      nextLpPage = normalizeLpPageInput(record.lpPage, 'advertiser');
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : 'LPページの形式が不正です',
        },
        { status: 400 },
      );
    }
  }
  if (validation.pageStyle === 'lp') {
    const missing = missingLpSlots(nextLpPage, 'advertiser', {
      url: validation.value.linkUrl,
    });
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: `LP風ページの必須項目が不足しています: ${missing.join('、')}`,
          lpMissing: missing,
        },
        { status: 400 },
      );
    }
  }
  const result = await saveAdvertiserPage(
    db,
    eventId,
    exhibitor.id,
    validation.value,
    validation.pageStyle,
    record.lpPage !== undefined ? nextLpPage : undefined,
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
    lpPage: result.state.lpPage,
  });
}
