// app/api/member-friends/qr/route.ts
// 相手の QR コードを読み取った本人の即接続。申請・承諾は挟まない。
// QR には memberId ではなく推測困難なコードを入れるため、
// コードを知ること自体が「その場で見せてもらった」合言葉になる。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';
import { consumeMemberChatPostQuota } from '@/lib/member-chat-store';
import { recordMemberDisplayName } from '@/lib/member-display-name';
import {
  friendBodyError,
  friendDisplayName,
  friendViewResponse,
  isRegisteredForEvent,
  needsRegistrationError,
  readFriendJsonBody,
  requireFriendMember,
} from '@/lib/member-friend-api';
import {
  buildMemberFriendSnapshot,
  connectMemberFriendByQr,
  findMemberIdByFriendCode,
} from '@/lib/member-friend-store';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireFriendMember(request);
  if ('error' in auth) return auth.error;
  const body = await readFriendJsonBody(request);
  if (!body || typeof body.eventId !== 'string' || !body.eventId) {
    return friendBodyError();
  }
  const event = await getEvent(body.eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  if (!(await isRegisteredForEvent(body.eventId, auth.memberId))) {
    return needsRegistrationError();
  }
  const quota = await consumeMemberChatPostQuota(auth.memberId);
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: '操作が続いています。少し待ってから試してください。',
        retryAfterSeconds: quota.retryAfterSeconds,
      },
      { status: 429 },
    );
  }
  const otherMemberId = await findMemberIdByFriendCode(body.code);
  if (!otherMemberId) {
    return NextResponse.json(
      { error: 'QRコードが正しくありません' },
      { status: 404 },
    );
  }
  if (otherMemberId === auth.memberId) {
    return NextResponse.json(
      { error: '自分のQRコードです' },
      { status: 400 },
    );
  }
  // 自分の名前は正本へ書き戻し、既存の友達・スレッドへも反映させる
  await recordMemberDisplayName({
    eventId: body.eventId,
    memberId: auth.memberId,
    name: friendDisplayName(body.name),
  });
  const snapshot = await buildMemberFriendSnapshot({
    memberIds: [auth.memberId, otherMemberId],
    eventId: body.eventId,
    names: { [auth.memberId]: friendDisplayName(body.name) },
  });
  const result = await connectMemberFriendByQr({
    myMemberId: auth.memberId,
    otherMemberId,
    snapshot,
  });
  if (!result.ok) {
    // ブロック関係では QR でもつながれない（理由は伏せる）
    return NextResponse.json(
      { error: 'QRコードが正しくありません' },
      { status: 404 },
    );
  }
  return NextResponse.json({
    friend: await friendViewResponse(result.friendship, auth.memberId),
  });
}
