// app/api/events/[eventId]/advertisers/public/route.ts
// 公開用の広告主ページ一覧（特設サイト・アプリの広告主ページ向け）。
// 認証なし。掲載中の広告があり掲載可否を通った協賛だけを、
// pageStyle（ベーシック/LP風）と掲載中の広告つきで返す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { getEvent } from '@/lib/event-store';
import { listPublicAdvertisers } from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  const advertisers = await listPublicAdvertisers(db, eventId);
  return NextResponse.json({ advertisers });
}
