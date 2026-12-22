// app/api/events/[eventId]/registration-status/route.ts
// 来場者本人の登録状態確認: この端末がこのプロジェクトに登録済みかを返す。
// 来場者ページが開いた直後に呼び、登録済みの端末には登録バナー
// （通知許可の段階）を出さず、そのまま利用画面へ進めるために使う。
// 認証は他の来場者 API と同じ作法: ID トークンから memberId を導き
// （lib/event-member-auth.ts）、購読者レコードの有無で判定する。
// スタンプラリーのプロジェクトは常設で、スケジューラ（event-tick）は日次
// リセットを行わないため、購読者レコードが存在することがそのまま
// 「登録済み」を意味する（リセットやラウンドでの絞り込みは無い）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { subscriberTokens } from '@/lib/event-register';
import { getEvent } from '@/lib/event-store';
import { isPortalEventMuted } from '@/lib/portal';
import {
  buildUnifiedPortalSessionUrl,
  syncUnifiedPortalTile,
} from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;

  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;
  const memberId = auth.memberId;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json({ error: 'イベントが見つかりません' }, { status: 404 });
  }

  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId)
    .get();
  const registered = subscriberSnap.exists;
  // pushEnabled は、本人の実際の購読（トークン）の有無。「登録済み」
  // （購読者レコードの有無）の意味は変えず、画面は現在の開き方ではなく
  // こちらで「通知が有効か」を表示する。本人が通知をオフにした場合は
  // レコードが残っても pushEnabled は false になる。
  const subData = subscriberSnap.exists ? subscriberSnap.data() : undefined;
  // ポータルで通知オフにした先も「通知は有効でない」として返す。
  // ミュート判定に失敗したときはオフ側に倒す（付け直しの誤作動防止）。
  const portalMuted = registered
    ? await isPortalEventMuted(memberId, eventId).catch(() => true)
    : false;
  const pushEnabled =
    registered &&
    subData?.pushOptOut !== true &&
    !portalMuted &&
    subscriberTokens(subData).length > 0;

  // 登録済みの来場者がトップを開いたタイミングで、共通ポータルの
  // バッジ数を最新に寄せる。前回送信分と変わったときだけ送られ、
  // 失敗してもこの応答には影響しない。
  if (subscriberSnap.exists) {
    try {
      await syncUnifiedPortalTile({
        eventId,
        memberId,
        event,
        subscriberData: subscriberSnap.data(),
      });
    } catch (error) {
      console.warn('[portal-link] タイル同期をスキップしました:', error);
    }
  }

  // portalSessionUrl は「マイポータルに戻る」導線用。タイル同期と
  // 同じ本人キーを link_key に付け、クッキーが見えない開き方でも
  // 別の共通会員を作らない。
  return NextResponse.json({
    registered,
    pushEnabled,
    portalSessionUrl: buildUnifiedPortalSessionUrl(memberId),
  });
}
