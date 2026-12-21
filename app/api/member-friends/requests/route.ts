// app/api/member-friends/requests/route.ts
// 全体チャットで選んだ相手への友達申請。相手は発言 ID から
// サーバー側で特定し、投稿者 memberId はクライアントへ出さない。
// 相手の申請受付設定がオフなら送れない（既定はオフ）。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';
import { consumeMemberChatPostQuota } from '@/lib/member-chat-store';
import { SITE_OPEN_ROOM_ID } from '@/lib/event-chat';
import { getOpenChatMessage } from '@/lib/event-chat-store';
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
  isMemberPairBlocked,
  requestMemberFriend,
} from '@/lib/member-friend-store';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await requireFriendMember(request);
  if ('error' in auth) return auth.error;
  const body = await readFriendJsonBody(request);
  if (
    !body ||
    typeof body.eventId !== 'string' ||
    !body.eventId ||
    body.roomId !== SITE_OPEN_ROOM_ID ||
    typeof body.messageId !== 'string' ||
    !body.messageId
  ) {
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
  const message = await getOpenChatMessage(body.eventId, body.messageId);
  if (
    !message ||
    message.roomId !== SITE_OPEN_ROOM_ID ||
    message.hidden ||
    !message.memberId
  ) {
    return NextResponse.json(
      { error: '発言が見つかりません' },
      { status: 404 },
    );
  }
  if (message.memberId === auth.memberId) {
    return NextResponse.json(
      { error: '自分自身には申請できません' },
      { status: 400 },
    );
  }
  // ブロック関係では発言自体が見えない扱い（存在を隠す）
  if (await isMemberPairBlocked(auth.memberId, message.memberId)) {
    return NextResponse.json(
      { error: '発言が見つかりません' },
      { status: 404 },
    );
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
  // 自分の名前は正本へ書き戻し、既存の友達・スレッドへも反映させる
  await recordMemberDisplayName({
    eventId: body.eventId,
    memberId: auth.memberId,
    name: friendDisplayName(body.name),
  });
  const snapshot = await buildMemberFriendSnapshot({
    memberIds: [auth.memberId, message.memberId],
    eventId: body.eventId,
    names: {
      [auth.memberId]: friendDisplayName(body.name),
      [message.memberId]: message.name,
    },
    iconUrls: message.posterIconUrl
      ? { [message.memberId]: message.posterIconUrl }
      : {},
  });
  const result = await requestMemberFriend({
    myMemberId: auth.memberId,
    otherMemberId: message.memberId,
    snapshot,
  });
  if (!result.ok) {
    if (result.reason === 'blocked') {
      return NextResponse.json(
        { error: '発言が見つかりません' },
        { status: 404 },
      );
    }
    return NextResponse.json(
      {
        error: 'この方は友達申請を受け付けていません',
        code: 'requests-off',
      },
      { status: 403 },
    );
  }
  return NextResponse.json({
    friend: await friendViewResponse(result.friendship, auth.memberId),
    accepted: result.accepted,
  });
}
