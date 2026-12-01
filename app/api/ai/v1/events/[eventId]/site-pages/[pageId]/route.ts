// app/api/ai/v1/events/[eventId]/site-pages/[pageId]/route.ts
// AI編集: 説明ページ1件の取得・更新。削除は v1 では扱わない。
// 検証・保存は管理画面の API と同じ経路
// （normalizeSitePageInput → updateSitePage）を通す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { normalizeSitePageInput } from '@/lib/event-site';
import { getSitePage, updateSitePage } from '@/lib/event-site-pages';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; pageId: string }> },
) {
  const { eventId, pageId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const page = await getSitePage(eventId, pageId);
  if (!page) {
    return NextResponse.json(
      {
        error:
          'そのページは見つかりません。先にページ一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }
  return NextResponse.json({ page });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; pageId: string }> },
) {
  const { eventId, pageId } = await params;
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

  const page = await updateSitePage(eventId, pageId, input);
  if (!page) {
    return NextResponse.json(
      {
        error:
          'そのページは見つかりません。先にページ一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }
  const summary = `説明ページを変更しました（「${page.title}」${page.published ? '・公開' : '・未公開'}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `site-pages/${pageId}`,
    summary,
  });
  return NextResponse.json({ page, summary });
}
