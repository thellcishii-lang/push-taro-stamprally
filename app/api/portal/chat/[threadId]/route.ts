// app/api/portal/chat/[threadId]/route.ts
// プロジェクト終了後もポータルに残る保持チャットの読み取り専用取得。
// 本人確認はポータルと同じ端末認証。保持チャットの当事者でない場合は
// 存在自体を隠して 404 に倒す。開いたら未読を既読にする。
import { NextResponse } from 'next/server';
import { resolvePortalMember } from '@/lib/portal';
import {
  getPortalChatThread,
  listPortalChatMessages,
  markPortalChatThreadRead,
} from '@/lib/portal-chat-archive';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ threadId: string }> },
) {
  const auth = await resolvePortalMember(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const { threadId } = await params;
  const thread = await getPortalChatThread(threadId);
  if (!thread || thread.memberId !== auth.memberId) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
    );
  }

  const messages = await listPortalChatMessages(threadId);
  if (thread.unreadForMember > 0) {
    await markPortalChatThreadRead(threadId);
  }

  return NextResponse.json({
    thread: {
      id: thread.id,
      eventId: thread.eventId,
      eventName: thread.eventName,
      pairType: thread.pairType,
      exhibitorName: thread.exhibitorName,
      memberName: thread.memberName,
      archivedAt: thread.archivedAt,
    },
    messages,
  });
}
