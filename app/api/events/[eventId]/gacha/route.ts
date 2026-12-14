// app/api/events/[eventId]/gacha/route.ts
// 参加者本人のガチャ状態取得。認証方式に応じたトークンから本人を
// 特定する（my-stamps と同じ作法、lib/event-member-auth.ts）。
// 抽選済みなら結果（当選なら当選クーポンの状態も）を返す。
// 抽選記録は日次リセットの対象外に置かれるため、登録レコードが
// リセットされた後でも結果は読み返せる。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getGachaView } from '@/lib/event-gacha';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;

  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;

  const view = await getGachaView(db, eventId, auth.memberId);
  if (!view) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ gacha: view });
}
