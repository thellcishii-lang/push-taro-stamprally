// app/api/events/[eventId]/exhibitor-ai-keys/route.ts
// 参加店・協賛の自分専用AIキー: 自分の画面（店舗専用ページ）からの
// 発行・一覧。実行できるのは参加店セッションだけ（自分の分のみ）。
// キーの平文は発行直後のレスポンスで一度だけ返す（再表示できない）。
// 権限は自分のレコードだけに限定される（lib/exhibitor-ai-key.ts）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventExhibitor } from '@/lib/event-auth';
import { parseAiEditKeyLabel } from '@/lib/event-ai-edit';
import {
  issueExhibitorAiKey,
  listExhibitorAiKeys,
} from '@/lib/exhibitor-ai-key';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;
  const keys = await listExhibitorAiKeys(db, eventId, guard.exhibitor.id);
  return NextResponse.json({ keys });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // ラベル無しの発行も許可する（形式エラーにはしない）
    body = {};
  }
  const parsed = parseAiEditKeyLabel(body.label);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const material = await issueExhibitorAiKey(
    db,
    eventId,
    guard.exhibitor.id,
    parsed.label,
  );
  // 平文キーはこの一度だけ返す。画面側は接続メッセージとして
  // その場で表示し、保存はしない。
  return NextResponse.json(
    { keyId: material.keyId, key: material.key },
    { status: 201 },
  );
}
