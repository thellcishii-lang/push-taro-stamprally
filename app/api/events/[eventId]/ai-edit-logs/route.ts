// app/api/events/[eventId]/ai-edit-logs/route.ts
// AI編集の履歴一覧（主催者）。AI がいつ・どのキーで・何を変えたかを
// 管理画面で確認するための取得専用 API（新しい順、最大50件）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import { listAiEditLogs } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const logs = await listAiEditLogs(db, eventId);
  return NextResponse.json({ logs });
}
