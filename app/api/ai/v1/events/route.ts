// app/api/ai/v1/events/route.ts
// AI編集: キーからのプロジェクト発見（読み取り専用）。
// 主催者はプロジェクトIDを知らないのが普通なので、AI はキーだけで
// ここに接続し、自分のキーが使えるイベントを特定してから、
// イベント配下の各エンドポイントへ進む（2026-12-05 石井さんの決定）。
// キーは発行したプロジェクトにだけ効くため、返るのは通常ちょうど1件。
import { NextResponse } from 'next/server';
import { requireAiEditKeyDiscovery } from '@/lib/event-auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const guard = await requireAiEditKeyDiscovery(request);
  if ('error' in guard) return guard.error;
  const event = guard.event;

  return NextResponse.json({
    events: [
      {
        id: event.id,
        name: event.name,
        status: event.status,
        startDate: event.startDate,
        endDate: event.endDate,
      },
    ],
  });
}
