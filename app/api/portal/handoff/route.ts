// app/api/portal/handoff/route.ts
/**
 * 共通ポータルのタイルから開かれたときの本人引き継ぎ。
 *
 * ポータルのリンクに付いた署名付きトークンを検証し、本家の本人キー
 * 解決で「ポータルの誰か」をスタンプラリーの memberId に変換して、
 * 今の端末キー（ブラウザ側の uid ハッシュ）を本人の memberId へ
 * 結び付ける（lib/member-alias.ts）。これでブラウザで開かれても
 * 登録済みの本人として表示される。
 *
 * 今の端末キーですでにこのプロジェクトに登録済みの場合は、登録
 * データを隠さないよう結び付けず、そのまま返す（ok: false）。
 * SMS 認証（電話番号キー）のプロジェクトでは端末キーの付け替えが
 * 本人キーにならないため対象外（ok: false）。
 */
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import { baseMemberIdFromRequest } from '@/lib/event-member-auth';
import { setMemberAlias } from '@/lib/member-alias';
import {
  resolvePortalMemberId,
  verifyPortalHandoffToken,
} from '@/lib/portal-handoff';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    eventId?: unknown;
  } | null;
  const eventId = typeof body?.eventId === 'string' ? body.eventId : '';
  const verified = verifyPortalHandoffToken(body?.token);
  if (!verified || !eventId || verified.destinationId !== eventId) {
    return NextResponse.json({ ok: false, reason: 'invalid-token' });
  }

  const auth = await baseMemberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;
  if (auth.smsEnabled) {
    return NextResponse.json({ ok: false, reason: 'sms-event' });
  }

  const memberId = await resolvePortalMemberId(verified.portalMemberId);
  if (!memberId) {
    return NextResponse.json({ ok: false, reason: 'not-linked' });
  }
  if (memberId === auth.memberId) {
    return NextResponse.json({ ok: true, memberId });
  }

  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(auth.memberId)
    .get();
  if (subscriberSnap.exists) {
    return NextResponse.json({ ok: false, reason: 'already-registered' });
  }

  await setMemberAlias(auth.memberId, memberId, 'portal-handoff');
  return NextResponse.json({ ok: true, memberId });
}
