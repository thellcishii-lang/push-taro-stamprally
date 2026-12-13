// app/api/manifest/event/[eventId]/route.ts
/**
 * 参加者ページ専用の Web App Manifest。
 *
 * 本体の組み立ては lib/event-manifest.ts（主催者が設定した
 * ホーム画面アイコン event.appIconUrl があればそれを指し、
 * 無ければ全ラリー共通の既定アイコンになる）。
 */

import { eventManifestResponse } from '@/lib/event-manifest';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  return eventManifestResponse(eventId);
}
