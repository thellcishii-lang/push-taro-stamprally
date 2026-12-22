// app/api/portal/add/route.ts
/**
 * 「マイポータルに追加」の状態取得と実行（お客さん画面の1タップ追加）。
 *
 * - GET  ?eventId=… … 追加済みかどうかをサーバーの控え
 *   （portalAddedAt / portalTileSnapshot）で返す。画面表示の
 *   正はここで、端末側の保存では判定しない。
 * - POST { eventId } … 参加先（プロジェクト）タイルを本家
 *   （push-taro.com）へ送って追加し、遷移先のポータル入口 URL
 *   （本人キー付き、追加完了の確認表示つき）を返す。画面はその URL へ
 *   遷移するだけ。本家側では既存の共通会員へ紐付ける／無ければ作る
 *   （重複ポータルは入口で統合される）。
 *
 * 本人キーはタイル同期・ポータル入口と同じキー（memberIdFromRequest:
 * SMS 認証は電話番号ハッシュ、端末認証は別名解決済みの端末キー）。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import {
  addParticipationToPortal,
  buildUnifiedPortalSessionUrl,
  getPortalAddedState,
} from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'portal-add', 30, 60 * 1000);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'しばらく待ってから再度お試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  const eventId = new URL(request.url).searchParams.get('eventId') ?? '';
  if (!eventId) {
    return NextResponse.json(
      { error: 'プロジェクトの指定が正しくありません' },
      { status: 400 },
    );
  }
  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;

  const state = await getPortalAddedState(eventId, auth.memberId);
  return NextResponse.json({
    registered: state.registered,
    added: state.added,
    memberId: auth.memberId,
  });
}

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'portal-add', 30, 60 * 1000);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'しばらく待ってから再度お試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  const body = (await request.json().catch(() => ({}))) as {
    eventId?: unknown;
  };
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  if (!eventId) {
    return NextResponse.json(
      { error: 'プロジェクトの指定が正しくありません' },
      { status: 400 },
    );
  }
  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }

  const result = await addParticipationToPortal(event, auth.memberId);
  if (result === 'not-registered') {
    return NextResponse.json(
      { error: 'このプロジェクトに登録してから追加できます' },
      { status: 403 },
    );
  }
  if (result === 'failed') {
    // シークレット未設定・本家への送信失敗。追加できていないので
    // ポータルへは遷移させず、画面に失敗を出す。
    return NextResponse.json(
      { error: 'マイポータルへ追加できませんでした' },
      { status: 502 },
    );
  }
  return NextResponse.json({
    added: true,
    alreadyAdded: result === 'already-added',
    memberId: auth.memberId,
    portalUrl: buildUnifiedPortalSessionUrl(auth.memberId, {
      addedDestinationId: eventId,
    }),
  });
}
