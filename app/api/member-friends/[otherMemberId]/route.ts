// app/api/member-friends/[otherMemberId]/route.ts
// 友達の削除。関係は1ドキュメントのため、消すと相手側からも消える。
// 会話履歴は消さず、両者から非表示にする（再接続で戻る）。
import { NextResponse } from 'next/server';
import { isChatIdentityKey } from '@/lib/member-chat';
import { requireFriendMember } from '@/lib/member-friend-api';
import { deleteMemberFriendship } from '@/lib/member-friend-store';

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
      { error: '友達が見つかりません' },
      { status: 404 },
    );
  }
  const deleted = await deleteMemberFriendship(auth.memberId, otherMemberId);
  if (!deleted) {
    return NextResponse.json(
      { error: '友達が見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ deleted: true });
}
