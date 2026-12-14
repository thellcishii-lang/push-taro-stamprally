// app/api/events/[eventId]/chat/settings/route.ts
// チャット設定の取得・保存（主催者本人だけ）。
// 保存先はプロジェクトドキュメントのトップレベル項目 chat
// （updateEvent 経由で他の設定と一緒に持つ）。
// 有料（shopMode='paid'）は課金オプション契約が前提: 契約が無い
// 場合は code='billing_option_required' で弾き、管理画面は共通の
// ポップアップ（追加契約の案内）を出す。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import { normalizeSiteChatSettings } from '@/lib/event-site';
import { findOrganizerByOwnerUid } from '@/lib/organizers';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
  return NextResponse.json({
    chat: guard.event.chat,
    billingOptionEnabled: organizer?.billingOptionEnabled === true,
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  let chat;
  try {
    chat = normalizeSiteChatSettings(body.chat);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力が不正です' },
      { status: 400 },
    );
  }

  if (chat.shopMode === 'paid') {
    const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
    if (!organizer?.billingOptionEnabled) {
      return NextResponse.json(
        {
          error:
            '参加店チャットを有料にするには、課金オプションの契約が必要です',
          code: 'billing_option_required',
        },
        { status: 400 },
      );
    }
  }

  await updateEvent(eventId, { chat });
  return NextResponse.json({ chat });
}
