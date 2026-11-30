// app/api/events/[eventId]/site/pages/[pageId]/route.ts
// 特設サイトの説明ページ1件の公開データ（本家が描く用）。認証なし。
// 公開済みのページだけを返し、下書き・不存在は 404。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';
import { getSitePage } from '@/lib/event-site-pages';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string; pageId: string }> },
) {
  const { eventId, pageId } = await params;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  const page = await getSitePage(eventId, pageId);
  if (!page || !page.published || !page.title) {
    return NextResponse.json(
      { error: 'ページが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({
    page: {
      id: page.id,
      title: page.title,
      topImageUrl: page.topImageUrl,
      blocks: page.blocks,
    },
  });
}
