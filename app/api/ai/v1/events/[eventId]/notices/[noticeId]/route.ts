// app/api/ai/v1/events/[eventId]/notices/[noticeId]/route.ts
// AI編集: お知らせ（追加事項）1件の変更と削除。
// noticeId はサイト設定のお知らせ配列の並び順（0始まり、GET の id）。
// 保存は管理画面と同じ検証（normalizeSiteNotes）を通す。
// 削除は取り消せないため、主催者の確認（confirmed: true）が
// 無ければ実行しない。削除後は後ろのお知らせの id が繰り上がる。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import { normalizeSiteNotes } from '@/lib/event-site';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; noticeId: string }> },
) {
  const { eventId, noticeId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const current = guard.event.siteNotes;
  const index = Number(noticeId);
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= current.length
  ) {
    return NextResponse.json(
      {
        error:
          'そのお知らせは見つかりません。先にお知らせ一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const existing = current[index];
  const title =
    typeof body.title === 'string' ? body.title : existing.title;
  const noteBody =
    typeof body.body === 'string' ? body.body : existing.body;

  let siteNotes;
  try {
    siteNotes = normalizeSiteNotes(
      current.map((note, i) =>
        i === index ? { title, body: noteBody } : note,
      ),
    );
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

  try {
    await updateEvent(eventId, { siteNotes });
  } catch (error) {
    console.error('[ai/notices] 保存に失敗:', error);
    return NextResponse.json(
      { error: 'お知らせの保存に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const updated = siteNotes[index];
  const summary = `お知らせを変更しました（${updated.title}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `notices/${noticeId}`,
    summary,
  });
  return NextResponse.json({
    notice: { id: noticeId, ...updated },
    summary,
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; noticeId: string }> },
) {
  const { eventId, noticeId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const current = guard.event.siteNotes;
  const index = Number(noticeId);
  if (!Number.isInteger(index) || index < 0 || index >= current.length) {
    return NextResponse.json(
      {
        error:
          'そのお知らせは見つかりません。先にお知らせ一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object') {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // body は任意。確認が無ければ下で止める。
  }
  const target = current[index];
  if (body.confirmed !== true) {
    const summary = `お知らせ「${target.title}」を削除します`;
    return NextResponse.json(
      {
        error:
          'お知らせの削除は主催者の確認が必要です。見出しと本文を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        pendingNotice: { id: noticeId, ...target },
        summary,
      },
      { status: 409 },
    );
  }

  const siteNotes = normalizeSiteNotes(current.filter((_, i) => i !== index));
  try {
    await updateEvent(eventId, { siteNotes });
  } catch (error) {
    console.error('[ai/notices] 削除に失敗:', error);
    return NextResponse.json(
      { error: 'お知らせの削除に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const summary = `お知らせを削除しました（${target.title}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'delete',
    target: `notices/${noticeId}`,
    summary,
  });
  return NextResponse.json({ ok: true, summary });
}
