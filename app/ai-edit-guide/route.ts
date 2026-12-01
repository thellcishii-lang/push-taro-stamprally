// app/ai-edit-guide/route.ts
// AI編集の「AI向け接続ガイド」（公開・認証なし）。
// 主催者が自分の AI にこの URL を渡すと、AI がガイドを読んで
// 接続方法とエンドポイントを覚える（AI取説と同じ渡し方）。
// text/plain の Markdown で返し、AI がそのまま読める形にする。
// キー自体は載せない（キーは主催者が別途渡す）。
import { buildAiEditGuide } from '@/lib/event-ai-edit-guide';
import { resolveAppOrigin } from '@/lib/app-origin';

export const dynamic = 'force-dynamic';

export async function GET() {
  return new Response(buildAiEditGuide(resolveAppOrigin()), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
