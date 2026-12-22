// app/api/member-chat/threads/[threadId]/route.ts
// 参加者同士の会話: 発言の取得（GET・開いたら既読化）と投稿（POST）。
// 当事者でないスレッドは存在自体を隠して 404 に倒す（問い合わせと同じ）。
// スレッドはプロジェクトの外にあるため、プロジェクトの終了状態には影響されない。
import { NextResponse } from 'next/server';
import { deviceMemberIdFromRequest } from '@/lib/event-member-auth';
import { normalizeChatMessageInput } from '@/lib/event-chat';
import { resolveChatIdentity } from '@/lib/member-chat';
import {
  appendMemberChatMessage,
  consumeMemberChatPostQuota,
  getMemberChatThread,
  listMemberChatMessages,
  markMemberChatThreadRead,
  notifyMemberOfFriendChat,
} from '@/lib/member-chat-store';
import { buildMemberChatThreadView } from '@/lib/member-chat-view';
import { isMemberPairBlocked } from '@/lib/member-friend-store';

/** ブロック関係のペアか（相手が特定できないときは false）。 */
async function pairBlocked(
  memberIds: readonly string[],
  myMemberId: string,
): Promise<boolean> {
  const other = memberIds.find((id) => id !== myMemberId);
  if (!other) return false;
  return isMemberPairBlocked(myMemberId, other);
}

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ threadId: string }> },
) {
  const { threadId } = await params;
  const auth = await deviceMemberIdFromRequest(request);
  if ('error' in auth) return auth.error;
  const identity = resolveChatIdentity(auth.memberId);
  if (!identity) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const thread = await getMemberChatThread(threadId);
  const view = thread
    ? await buildMemberChatThreadView(thread, identity.identityKey)
    : null;
  if (
    !thread ||
    !view ||
    thread.hiddenForMemberIds.includes(identity.identityKey) ||
    (await pairBlocked(thread.memberIds, identity.identityKey))
  ) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
    );
  }
  const messages = await listMemberChatMessages(threadId);
  if (view.unread > 0) {
    await markMemberChatThreadRead(threadId, identity.identityKey);
  }
  return NextResponse.json({ thread: view, messages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ threadId: string }> },
) {
  const { threadId } = await params;
  const auth = await deviceMemberIdFromRequest(request);
  if ('error' in auth) return auth.error;
  const identity = resolveChatIdentity(auth.memberId);
  if (!identity) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const thread = await getMemberChatThread(threadId);
  if (
    !thread ||
    !thread.memberIds.includes(identity.identityKey) ||
    thread.hiddenForMemberIds.includes(identity.identityKey) ||
    (await pairBlocked(thread.memberIds, identity.identityKey))
  ) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  let input;
  try {
    input = normalizeChatMessageInput(body);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力が不正です' },
      { status: 400 },
    );
  }

  const quota = await consumeMemberChatPostQuota(identity.memberId);
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: '投稿が続いています。少し待ってから送ってください。',
        retryAfterSeconds: quota.retryAfterSeconds,
      },
      { status: 429 },
    );
  }

  const message = await appendMemberChatMessage(thread, {
    senderMemberId: identity.identityKey,
    text: input.text,
    imageUrl: input.imageUrl,
  });
  // 閉じている相手にも気づけるようプッシュで知らせる（失敗しても投稿は成立）
  await notifyMemberOfFriendChat(thread, identity.identityKey, {
    text: input.text,
    imageUrl: input.imageUrl,
  });
  return NextResponse.json({ message });
}
