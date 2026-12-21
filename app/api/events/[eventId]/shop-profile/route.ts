// app/api/events/[eventId]/shop-profile/route.ts
// 店舗プロフィールの取得・保存（店舗専用ページ用）。
// 実行できるのは参加店セッションだけ（自店のプロフィールのみ）。
// 店がここで入れた情報は、特設サイトの店舗ページとアプリの店舗表示に
// そのまま反映される（データは exhibitor ドキュメントの profile 1つ）。
import { NextResponse } from 'next/server';
import { requireEventExhibitor } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import {
  getShopProfile,
  updateShopProfile,
  validateShopProfileInput,
} from '@/lib/event-shop';
import { updateExhibitorLpPage } from '@/lib/event-coupon';
import {
  missingLpSlots,
  normalizeLpPageInput,
} from '@/lib/event-lp-page';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;

  const profile = await getShopProfile(db, eventId, guard.exhibitor.id);
  return NextResponse.json({
    profile,
    lpPage: guard.exhibitor.lpPage,
    pageStyle: guard.exhibitor.pageStyle,
    exhibitor: { id: guard.exhibitor.id, name: guard.exhibitor.name },
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;
  // 協賛（広告専用）アカウントは店舗プロフィールを持たない
  if (guard.exhibitor.kind === 'advertiser') {
    return NextResponse.json(
      { error: '協賛アカウントは店舗プロフィールを編集できません' },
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
  const validation = validateShopProfileInput(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  // LP風ページ（pageStyle / lpPage）はプロフィールと一緒に送れる。
  // 結果として 'lp' になるときは必須スロットの不足で断る。
  // チェックポイント（spot）はLPページを持たない。
  const record =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const wantsLpChange =
    record.lpPage !== undefined || record.pageStyle !== undefined;
  if (wantsLpChange && guard.exhibitor.kind === 'spot') {
    return NextResponse.json(
      { error: 'チェックポイントはLP風ページを持ちません' },
      { status: 400 },
    );
  }
  let nextLpPage = guard.exhibitor.lpPage;
  let nextPageStyle = guard.exhibitor.pageStyle;
  if (wantsLpChange) {
    if (
      record.pageStyle !== undefined &&
      record.pageStyle !== 'basic' &&
      record.pageStyle !== 'lp'
    ) {
      return NextResponse.json(
        { error: 'pageStyle は basic か lp のどちらかで送ってください' },
        { status: 400 },
      );
    }
    try {
      if (record.lpPage !== undefined) {
        nextLpPage = normalizeLpPageInput(record.lpPage, 'shop');
      }
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : 'LPページの形式が不正です',
        },
        { status: 400 },
      );
    }
    if (record.pageStyle !== undefined) {
      nextPageStyle = record.pageStyle as 'basic' | 'lp';
    }
    if (nextPageStyle === 'lp') {
      const missing = missingLpSlots(nextLpPage, 'shop');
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
  }

  const result = await updateShopProfile(
    db,
    eventId,
    guard.exhibitor.id,
    validation.value,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  if (wantsLpChange) {
    await updateExhibitorLpPage(
      eventId,
      guard.exhibitor.id,
      nextLpPage,
      nextPageStyle,
    );
  }
  return NextResponse.json({
    profile: result.profile,
    lpPage: nextLpPage,
    pageStyle: nextPageStyle,
  });
}
