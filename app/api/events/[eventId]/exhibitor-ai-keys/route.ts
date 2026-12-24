// app/api/events/[eventId]/exhibitor-ai-keys/route.ts
// 参加店・協賛の自分専用AIキー: 自分の画面（店舗専用ページ）からの
// 発行・一覧。実行できるのは参加店セッションだけ（自分の分のみ）。
// 発行時に返すのは、AI連携URL用のトークンだけ（連携URL自体が
// API ベースURL。本文は最初に開いてから30分表示、発行から24時間以内に
// 開く）。発行画面に出すのは連携URLだけで、接続メッセージやキー平文は
// 表示しない（キー平文はこの応答にも入れず、連携URL本文の表示猶予内
// でのみ渡す。lib/ai-connect-token.ts）。
// 権限は自分のレコードだけに限定される（lib/exhibitor-ai-key.ts）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventExhibitor } from '@/lib/event-auth';
import { parseAiEditKeyLabel } from '@/lib/event-ai-edit';
import { issueAiConnectToken } from '@/lib/ai-connect-token';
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
  const connect = await issueAiConnectToken(db, {
    eventId,
    kind: 'exhibitor',
    keyId: material.keyId,
    key: material.key,
    exhibitorId: guard.exhibitor.id,
    // 接続メッセージの文面（お店／広告）を開くときに決めるため。
    exhibitorKind:
      guard.exhibitor.kind === 'advertiser' ? 'advertiser' : 'shop',
  });
  return NextResponse.json(
    {
      keyId: material.keyId,
      connectToken: connect.token,
      connectExpiresAt: connect.expiresAt,
    },
    { status: 201 },
  );
}
