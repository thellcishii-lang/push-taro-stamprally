// app/api/events/[eventId]/site-pages/[pageId]/route.ts
// 特設サイトの説明ページ1件の取得・更新・削除（主催者本人だけ）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { normalizeSitePageInput } from '@/lib/event-site';
import {
  deleteSitePage,
  getSitePage,
  updateSitePage,
} from '@/lib/event-site-pages';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; pageId: string }> },
) {
  const { eventId, pageId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const page = await getSitePage(eventId, pageId);
  if (!page) {
    return NextResponse.json(
      { error: 'ページが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ page });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; pageId: string }> },
) {
  const { eventId, pageId } = await params;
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

  let input;
  try {
    input = normalizeSitePageInput(body);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力内容が不正です' },
      { status: 400 },
    );
  }

  const page = await updateSitePage(eventId, pageId, input);
  if (!page) {
    return NextResponse.json(
      { error: 'ページが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ page });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; pageId: string }> },
) {
  const { eventId, pageId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const deleted = await deleteSitePage(eventId, pageId);
  if (!deleted) {
    return NextResponse.json(
      { error: 'ページが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ deleted: true });
}
