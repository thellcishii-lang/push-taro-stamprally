// app/api/member-friends/blocks/[otherMemberId]/route.ts
// 自分のブロックを解除する。自分がブロックしていない相手は
// 存在を隠して 404 に倒す（相手だけがブロックしている場合も含む）。
import { NextResponse } from 'next/server';
import { isChatIdentityKey } from '@/lib/member-chat';
import { requireFriendMember } from '@/lib/member-friend-api';
import { unblockMemberFriend } from '@/lib/member-friend-store';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ otherMemberId: string }> },
) {
  const { otherMemberId } = await params;
  const auth = await requireFriendMember(request);
  if ('error' in auth) return auth.error;
  if (!isChatIdentityKey(otherMemberId) || otherMemberId === auth.memberId) {
    return NextResponse.json(
      { error: 'ブロックが見つかりません' },
      { status: 404 },
    );
  }
  const unblocked = await unblockMemberFriend(auth.memberId, otherMemberId);
  if (!unblocked) {
    return NextResponse.json(
      { error: 'ブロックが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}
