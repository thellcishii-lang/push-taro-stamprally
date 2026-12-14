// app/api/member-friends/settings/route.ts
// 友達申請を受けるかどうかの本人設定。既定はオフ。
// QR の即接続は申請ではないため、この設定では止まらない。
import { NextResponse } from 'next/server';
import {
  friendBodyError,
  readFriendJsonBody,
  requireFriendMember,
} from '@/lib/member-friend-api';
import { setMemberFriendAcceptRequests } from '@/lib/member-friend-store';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request) {
  const auth = await requireFriendMember(request);
  if ('error' in auth) return auth.error;
  const body = await readFriendJsonBody(request);
  if (!body || typeof body.acceptRequests !== 'boolean') {
    return friendBodyError();
  }
  const settings = await setMemberFriendAcceptRequests(
    auth.memberId,
    body.acceptRequests,
  );
  return NextResponse.json({
    acceptRequests: settings.acceptRequests,
    friendCode: settings.friendCode,
  });
}
