// app/api/member-friends/requests/[otherMemberId]/route.ts
// 届いた友達申請への承諾・辞退。自分宛ての申請中だけを扱い、
// それ以外は存在を隠して 404 に倒す。
import { NextResponse } from 'next/server';
import { isChatIdentityKey } from '@/lib/member-chat';
import {
  friendBodyError,
  friendDisplayName,
  friendViewResponse,
  readFriendJsonBody,
  requireFriendMember,
} from '@/lib/member-friend-api';
import {
  buildMemberFriendSnapshot,
  respondMemberFriendRequest,
} from '@/lib/member-friend-store';
import { buildMemberFriendBlockView } from '@/lib/member-friend-view';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ otherMemberId: string }> },
) {
  const { otherMemberId } = await params;
  const auth = await requireFriendMember(request);
  if ('error' in auth) return auth.error;
  if (!isChatIdentityKey(otherMemberId) || otherMemberId === auth.memberId) {
    return NextResponse.json(
      { error: '申請が見つかりません' },
      { status: 404 },
    );
  }
  const body = await readFriendJsonBody(request);
  if (!body || (body.action !== 'accept' && body.action !== 'decline')) {
    return friendBodyError();
  }
  const snapshot = await buildMemberFriendSnapshot({
    memberIds: [auth.memberId, otherMemberId],
    eventId: typeof body.eventId === 'string' ? body.eventId : undefined,
    names: { [auth.memberId]: friendDisplayName(body.name) },
  });
  const result = await respondMemberFriendRequest({
    myMemberId: auth.memberId,
    otherMemberId,
    accept: body.action === 'accept',
    // 辞退のときだけ「この人をブロックする」を受け付ける
    block: body.action === 'decline' && body.block === true,
    snapshot,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: '申請が見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({
    friend: result.friendship
      ? await friendViewResponse(result.friendship, auth.memberId)
      : null,
    blocked: result.block
      ? await buildMemberFriendBlockView(result.block, auth.memberId)
      : null,
  });
}
