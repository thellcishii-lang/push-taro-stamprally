// lib/member-friend-api.ts
// 友達 API の共通処理（本人確認・参加登録確認・応答の組み立て）。
import { NextResponse } from 'next/server';
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS } from './event';
import { deviceMemberIdFromRequest } from './event-member-auth';
import { resolveChatIdentity } from './member-chat';
import { buildMemberFriendView } from './member-friend-view';
import type { MemberFriendship } from './member-friends';

export async function requireFriendMember(
  request: Request,
): Promise<{ memberId: string } | { error: NextResponse }> {
  const auth = await deviceMemberIdFromRequest(request);
  if ('error' in auth) return auth;
  const identity = resolveChatIdentity(auth.memberId);
  if (!identity) {
    return {
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    };
  }
  return { memberId: identity.identityKey };
}

export async function readFriendJsonBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body = (await request.json()) as unknown;
    return typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function friendBodyError(): NextResponse {
  return NextResponse.json(
    { error: 'リクエスト形式が不正です' },
    { status: 400 },
  );
}

/** そのラリーへ参加登録済みか（QR・申請の前提）。 */
export async function isRegisteredForEvent(
  eventId: string,
  memberId: string,
): Promise<boolean> {
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId)
    .get();
  return snap.exists;
}

export function needsRegistrationError(): NextResponse {
  return NextResponse.json(
    {
      error: '先に参加登録をしてください',
      code: 'needs-registration',
    },
    { status: 403 },
  );
}

/** 本人が申告した表示名（任意・上限つき）。 */
export function friendDisplayName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 30) : '';
}

/** 関係1件を応答用に組み立てる。 */
export async function friendViewResponse(
  friendship: MemberFriendship,
  myMemberId: string,
) {
  return buildMemberFriendView(friendship, myMemberId);
}
