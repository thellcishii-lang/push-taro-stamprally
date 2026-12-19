// app/api/member-chat/threads/route.ts
// 参加者同士のチャット: スレッド一覧（GET）と開始（POST）。
// スレッドはプロジェクトの外（トップレベル）にあり、プロジェクトをまたぐ。
// POST は友達関係が前提: QR 即接続または承諾済みの友達申請で
// つながった相手とだけ新しいスレッドを開ける。友達機能より前から
// あるスレッドはそのまま開ける（既存の会話を壊さない）。
// 同じペアは1スレッドに寄る（ID がペアから決定的に決まる）。
// 身元は端末認証の memberId を共通ポータルの連携キー（identityKey）
// として解決する（lib/member-chat.ts の設計）。
import { NextResponse } from 'next/server';
import { deviceMemberIdFromRequest } from '@/lib/event-member-auth';
import { getPortalProfile } from '@/lib/portal';
import {
  isChatIdentityKey,
  memberPairThreadId,
  otherMemberId as threadOtherMemberId,
  resolveChatIdentity,
} from '@/lib/member-chat';
import {
  findOrCreateMemberChatThread,
  findSharedEventIds,
  getMemberChatThread,
  listMemberChatThreadsForMember,
} from '@/lib/member-chat-store';
import {
  getMemberFriendship,
  isMemberPairBlocked,
  listBlockedOtherMemberIds,
} from '@/lib/member-friend-store';
import { buildMemberChatThreadView } from '@/lib/member-chat-view';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await deviceMemberIdFromRequest(request);
  if ('error' in auth) return auth.error;
  const identity = resolveChatIdentity(auth.memberId);
  if (!identity) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const [threads, blockedOthers] = await Promise.all([
    listMemberChatThreadsForMember(identity.identityKey),
    listBlockedOtherMemberIds(identity.identityKey),
  ]);
  const views = (
    await Promise.all(
      threads.map((thread) =>
        buildMemberChatThreadView(thread, identity.identityKey),
      ),
    )
  ).filter(
    (view) => view !== null && !blockedOthers.has(view.otherMemberId),
  );
  return NextResponse.json({ identity, threads: views });
}

export async function POST(request: Request) {
  const auth = await deviceMemberIdFromRequest(request);
  if ('error' in auth) return auth.error;
  const identity = resolveChatIdentity(auth.memberId);
  if (!identity) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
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

  const otherMemberId = body.otherMemberId;
  if (!isChatIdentityKey(otherMemberId)) {
    return NextResponse.json(
      { error: 'チャットの相手が不正です' },
      { status: 400 },
    );
  }
  if (otherMemberId === identity.identityKey) {
    return NextResponse.json(
      { error: '自分自身とはチャットできません' },
      { status: 400 },
    );
  }

  // ブロック関係では会話自体が無い扱い（存在を隠す）
  if (await isMemberPairBlocked(identity.identityKey, otherMemberId)) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
    );
  }

  const existing = await getMemberChatThread(
    memberPairThreadId(identity.identityKey, otherMemberId),
  );
  const friendship = await getMemberFriendship(
    identity.identityKey,
    otherMemberId,
  );
  const acceptedFriend = friendship?.status === 'accepted';
  if (
    existing &&
    threadOtherMemberId(existing, identity.identityKey) === otherMemberId &&
    !existing.hiddenForMemberIds.includes(identity.identityKey)
  ) {
    const view = await buildMemberChatThreadView(
      existing,
      identity.identityKey,
    );
    return NextResponse.json({ thread: view });
  }
  if (!acceptedFriend) {
    return NextResponse.json(
      { error: '友達になった方とだけチャットできます' },
      { status: 403 },
    );
  }
  const shared = await findSharedEventIds(
    identity.identityKey,
    otherMemberId,
  );

  // 名前の控えはポータルプロフィールから（両者分）
  const [myProfile, otherProfile] = await Promise.all([
    getPortalProfile(identity.identityKey),
    getPortalProfile(otherMemberId),
  ]);
  const names: Record<string, string> = {};
  if (myProfile?.name) names[identity.identityKey] = myProfile.name;
  if (otherProfile?.name) names[otherMemberId] = otherProfile.name;

  const thread = await findOrCreateMemberChatThread({
    myIdentityKey: identity.identityKey,
    otherIdentityKey: otherMemberId,
    sharedEventIds: shared,
    names,
  });
  const view = await buildMemberChatThreadView(thread, identity.identityKey);
  return NextResponse.json({ thread: view });
}
