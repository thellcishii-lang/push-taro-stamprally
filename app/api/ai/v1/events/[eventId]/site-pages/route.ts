// app/api/ai/v1/events/[eventId]/site-pages/route.ts
// AI編集: 特設サイトの説明ページの一覧・作成。
// 検証・保存は管理画面の API と同じ経路
// （normalizeSitePageInput → createSitePage / listSitePages）を通す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { normalizeSitePageInput } from '@/lib/event-site';
import { createSitePage, listSitePages } from '@/lib/event-site-pages';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const pages = await listSitePages(eventId);
  return NextResponse.json({ pages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  let input;
  try {
    input = normalizeSitePageInput(body);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '入力内容が不正です。内容を直して再送してください。',
      },
      { status: 400 },
    );
  }

  const page = await createSitePage(eventId, input);
  const summary = `説明ページを作成しました（「${page.title}」${page.published ? '・公開' : '・未公開'}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'create',
    target: 'site-pages',
    summary,
  });
  return NextResponse.json({ page, summary }, { status: 201 });
}
