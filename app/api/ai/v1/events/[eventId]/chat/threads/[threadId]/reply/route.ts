// app/api/ai/v1/events/[eventId]/chat/threads/[threadId]/reply/route.ts
// AI自動返信: スレッドへの返信投稿（主催者の AI 用）。
// - 送信者は 'ai' として記録され、画面では AI の返信と分かる。
// - 主催者が「AI自動返信」をオンにしているプロジェクトでのみ使える。
// - 返信は aiEditLogs に記録し、参加者へプッシュで知らせる。
// - 答えられない問い合わせには返信しないこと（ガイドに明記）。
//   返信しなければスレッドは返信待ちのまま残り、主催者が対応する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { recordAiEditLog } from '@/lib/event-ai-edit';
import {
  memberChatThreadUrl,
  normalizeChatMessageText,
  notifyMemberOfChatReply,
} from '@/lib/event-chat';
import {
  appendChatMessage,
  getChatThread,
} from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const event = guard.event;
  const chat = event.chat;

  if (!chat.aiAutoReply) {
    return NextResponse.json(
      {
        error:
          'このプロジェクトではAI自動返信がオフになっています。主催者に管理画面（特設サイト設定のチャット設定）でオンにしてもらってください。',
      },
      { status: 403 },
    );
  }
  if (!chat.enabled || !chat.inquiryEnabled) {
    return NextResponse.json(
      { error: '問い合わせチャットがオフになっています。' },
      { status: 403 },
    );
  }

  const thread = await getChatThread(eventId, threadId);
  if (!thread || thread.pairType !== 'member-organizer') {
    return NextResponse.json(
      { error: 'スレッドが見つかりません。スレッドIDを確認してください。' },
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
  let text: string;
  try {
    text = normalizeChatMessageText(body.text);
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

  const message = await appendChatMessage(eventId, thread, {
    sender: 'ai',
    text,
  });
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'chat-reply',
    target: threadId,
    summary: `問い合わせチャットへAIが返信しました: ${text.slice(0, 60)}`,
  });
  if (thread.memberId) {
    await notifyMemberOfChatReply(eventId, thread.memberId, {
      title: `${event.name}｜チャットに返信がありました`,
      body: text.slice(0, 80),
      url: memberChatThreadUrl(eventId, thread.id),
    });
  }
  return NextResponse.json({
    message,
    summary: '問い合わせチャットへ返信しました',
  });
}
