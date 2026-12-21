// app/api/events/[eventId]/chat/profile/route.ts
// 参加者本人のチャット用プロフィール（アイコン画像と名前）の保存。
// アイコンは events/{eventId}/chatProfiles/{memberId} に持ち、
// 問い合わせ・オープンチャットの相手側の表示で使う。
// 画像そのもののアップロードは既存の /chat/images を使い、ここは
// アップロード済み URL の登録だけを行う（主催者はチャット設定、
// 参加店は参加店ドキュメントに持つ。3ロールとも「画像を選んで
// アップロード → URL を自分のアイコンとして登録」の同じ作法）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import {
  deviceMemberIdFromRequest,
  memberIdFromRequest,
} from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { normalizeChatIconUrl, normalizeChatName } from '@/lib/event-chat';
import { setChatProfileIconUrl } from '@/lib/event-chat-store';
import { recordMemberDisplayName } from '@/lib/member-display-name';
import { refreshMemberIconSnapshots } from '@/lib/member-friend-store';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  if (event.status === 'ended' || event.finalizedAt) {
    return NextResponse.json(
      { error: 'プロジェクトは終了しました' },
      { status: 403 },
    );
  }
  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(auth.memberId)
    .get();
  if (!subscriberSnap.exists) {
    return NextResponse.json(
      { error: '参加登録が完了していません' },
      { status: 403 },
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

  const hasIcon = 'iconUrl' in body;
  const hasName = 'name' in body;
  if (!hasIcon && !hasName) {
    return NextResponse.json(
      { error: '入力が不正です' },
      { status: 400 },
    );
  }

  let iconUrl: string | null = null;
  let name = '';
  try {
    if (hasIcon) iconUrl = normalizeChatIconUrl(body.iconUrl);
    if (hasName) name = normalizeChatName(body.name);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力が不正です' },
      { status: 400 },
    );
  }

  // 友達・ポータル側の控えは端末認証の本人キーで持つ
  const deviceAuth = await deviceMemberIdFromRequest(request);
  const deviceMemberId =
    'memberId' in deviceAuth ? deviceAuth.memberId : auth.memberId;

  if (hasIcon) {
    await setChatProfileIconUrl(eventId, auth.memberId, iconUrl);
    // 友達側の表示（控え）へもアイコン変更を反映する
    await refreshMemberIconSnapshots(deviceMemberId, iconUrl).catch(() => {});
  }
  if (hasName && name) {
    // 名前は正本へ書き戻し、友達・スレッド・発言の表示へ反映させる
    await recordMemberDisplayName({
      eventId,
      memberId: auth.memberId,
      deviceMemberId,
      name,
    });
  }
  return NextResponse.json({ iconUrl, name });
}
