// app/api/events/[eventId]/site-pages/route.ts
// 特設サイトの説明ページの一覧・作成（主催者本人だけ）。
// 説明ページは events/{eventId}/sitePages 配下に持ち、公開側は
// 公開済みのものだけを /api/events/[eventId]/public と
// /api/events/[eventId]/site/pages/[pageId] で返す。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { normalizeSitePageInput } from '@/lib/event-site';
import { createSitePage, listSitePages } from '@/lib/event-site-pages';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const pages = await listSitePages(eventId);
  return NextResponse.json({ pages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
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

  const page = await createSitePage(eventId, input);
  return NextResponse.json({ page }, { status: 201 });
}
