// lib/exhibitor-session.ts
// 参加店セッション（カスタムトークン）の所属確認ガード。
// exhibitor-me と同じ作法: トークンのクレーム（eventId / exhibitorId）が
// 正本で、ドキュメントの存在も確認する。チャットの参加店向け API が使う。
import { NextResponse } from 'next/server';
import { getRequestAuth } from './event-auth';
import { getExhibitor, type EventExhibitor } from './event-coupon';

export async function requireExhibitorSession(
  request: Request,
  eventId: string,
): Promise<{ exhibitor: EventExhibitor } | { error: NextResponse }> {
  const auth = await getRequestAuth(request);
  if (!auth) {
    return {
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    };
  }
  if (!auth.exhibitor || auth.exhibitor.eventId !== eventId) {
    return {
      error: NextResponse.json(
        { error: 'このプロジェクトの参加店として登録されていません' },
        { status: 403 },
      ),
    };
  }
  const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
  if (!exhibitor || exhibitor.kind !== 'shop' || exhibitor.closedAt) {
    return {
      error: NextResponse.json(
        { error: 'このプロジェクトの参加店として登録されていません' },
        { status: 403 },
      ),
    };
  }
  return { exhibitor };
}
