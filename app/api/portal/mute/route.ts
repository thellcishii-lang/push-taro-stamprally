// app/api/portal/mute/route.ts
// 参加先ごとの通知オン・オフ。オフにした先からは、配信自体が止まる
// （FCM トピックから外す）。プロフィールにも記録し、来場者画面を
// 開いたときの自動の付け直しでもオフを保つ（lib/event-register.ts）。
import { NextResponse } from 'next/server';
import { db, messaging } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS, localeTopic } from '@/lib/event';
import { getEvent } from '@/lib/event-store';
import { subscriberTokens } from '@/lib/event-register';
import { resolveLocale } from '@/lib/i18n';
import { resolvePortalMember, setPortalEventMuted } from '@/lib/portal';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await resolvePortalMember(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  let body: { eventId?: unknown; muted?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: 'リクエストの形式が正しくありません' },
      { status: 400 },
    );
  }
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  const muted = body.muted === true;
  if (!eventId) {
    return NextResponse.json(
      { error: 'プロジェクトの指定が正しくありません' },
      { status: 400 },
    );
  }

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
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
      { error: 'このプロジェクトに登録していません' },
      { status: 403 },
    );
  }

  await setPortalEventMuted(auth.memberId, eventId, muted);

  // 配信自体を止める／再開する: 本人の全トークン（開く場所ごと）を
  // トピックから外す・付ける
  const sub = subscriberSnap.data() ?? {};
  const tokens = subscriberTokens(sub);
  if (tokens.length > 0) {
    const topic = localeTopic(
      eventId,
      resolveLocale(sub.lang, event.defaultLocale),
    );
    try {
      if (muted) {
        await messaging.unsubscribeFromTopic(tokens, topic);
      } else {
        await messaging.subscribeToTopic(tokens, topic);
      }
    } catch (error) {
      console.warn('[PORTAL] 通知オンオフのトピック操作をスキップ:', error);
    }
  }

  return NextResponse.json({ ok: true, muted });
}
