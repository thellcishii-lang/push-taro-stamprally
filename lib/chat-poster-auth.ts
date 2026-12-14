// lib/chat-poster-auth.ts
// チャットのトーク一覧（ハブ）から投稿・アップロードする人の共通ガード。
// ハブは参加者と参加店の両方が使うため、どちらの身元でも通れる
// ようにする:
// - 参加店セッション（カスタムトークンのクレームが正本）
// - 登録済みの参加者（端末認証の memberId ＋購読者ドキュメント）
// 画像アップロードは主催者本人も対象に含む。
import { NextResponse } from 'next/server';
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS } from './event';
import { memberIdFromRequest } from './event-member-auth';
import { requireExhibitorSession } from './exhibitor-session';
import { requireEventOwner } from './event-auth';
import type { EventExhibitor } from './event-coupon';

export type ChatPoster =
  | { kind: 'member'; memberId: string }
  | { kind: 'exhibitor'; exhibitor: EventExhibitor };

async function memberPoster(
  request: Request,
  eventId: string,
): Promise<{ poster: ChatPoster } | { error: NextResponse }> {
  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth;
  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(auth.memberId)
    .get();
  if (!subscriberSnap.exists) {
    return {
      error: NextResponse.json(
        { error: 'このラリーに参加登録していません' },
        { status: 403 },
      ),
    };
  }
  return { poster: { kind: 'member', memberId: auth.memberId } };
}

/** 投稿者ガード: 参加店セッション優先、次に登録済み参加者。 */
export async function requireChatPoster(
  request: Request,
  eventId: string,
): Promise<{ poster: ChatPoster } | { error: NextResponse }> {
  const exhibitor = await requireExhibitorSession(request, eventId);
  if (!('error' in exhibitor)) {
    return { poster: { kind: 'exhibitor', exhibitor: exhibitor.exhibitor } };
  }
  return memberPoster(request, eventId);
}

/** 画像アップロード用ガード: 主催者・参加店・登録済み参加者のいずれか。 */
export async function requireChatImageUploader(
  request: Request,
  eventId: string,
): Promise<
  | { uploader: ChatPoster | { kind: 'organizer' } }
  | { error: NextResponse }
> {
  const owner = await requireEventOwner(request, eventId);
  if (!('error' in owner)) {
    return { uploader: { kind: 'organizer' } };
  }
  const poster = await requireChatPoster(request, eventId);
  if ('error' in poster) return poster;
  return { uploader: poster.poster };
}
