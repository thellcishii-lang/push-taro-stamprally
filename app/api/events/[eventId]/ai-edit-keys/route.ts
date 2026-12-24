// app/api/events/[eventId]/ai-edit-keys/route.ts
// AI編集キーの発行と一覧（主催者）。
// このキーは、主催者自身の AI が AI側 API（/api/ai/v1/...）を叩くための
// 認証情報。発行時（POST）に返すのは、AI連携URL用のトークンだけ
// （連携URL自体が API ベースURL。本文は最初に開いてから30分表示、
// 発行から24時間以内に開く）。発行画面に出すのは連携URLだけで、
// 接続メッセージやキー平文は表示しない（キー平文はこの応答にも
// 入れず、連携URL本文の表示猶予内でのみ渡す。lib/ai-connect-token.ts）。
// GET ではメタ情報（ラベル・発行日時・最終利用・失効状態）だけを返す
// （平文・ハッシュは絶対に返さない）。保存はハッシュのみ
// （lib/event-ai-edit.ts。SNS 投稿キューキーと同じ方式）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import { issueAiConnectToken } from '@/lib/ai-connect-token';
import {
  issueAiEditKey,
  listAiEditKeys,
  parseAiEditKeyLabel,
} from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // ラベルなしの発行も許可するため、本文が無くてもエラーにしない
    body = {};
  }
  const parsed = parseAiEditKeyLabel(body.label);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const material = await issueAiEditKey(db, eventId, parsed.label);
  const connect = await issueAiConnectToken(db, {
    eventId,
    kind: 'organizer',
    keyId: material.keyId,
    key: material.key,
  });
  return NextResponse.json({
    ok: true,
    keyId: material.keyId,
    connectToken: connect.token,
    connectExpiresAt: connect.expiresAt,
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const keys = await listAiEditKeys(db, eventId);
  return NextResponse.json({ keys });
}
