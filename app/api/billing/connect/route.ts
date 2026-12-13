// app/api/billing/connect/route.ts
// Stripe Connect の接続（主催者単位）。
// - GET: 現在の接続状態。接続済みなら Stripe API から読み直して保存し、
//   最新の状態を返す（状態の正は Stripe 側。保存値は表示と発行判定用）。
// - POST: 接続を始める。アカウントが無ければ作り、オンボーディング
//   （本人確認・入金口座）のリンクを返す。未完了の続きも同じ POST で
//   新しいリンクを発行する。
// プラットフォームのキーが未設定の環境では available: false を返し、
// 画面には接続 UI を出さない（従来経路だけが動く）。
// オプション OFF の契約では 404 にして機能の存在自体を隠す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { getUidFromRequest, passwordChangeBlock } from '@/lib/event-auth';
import { resolveAppOrigin } from '@/lib/app-origin';
import { findEnabledBillingOrganizer } from '@/lib/event-billing';
import {
  asConnectClient,
  createConnectedAccount,
  createConnectClient,
  createOnboardingLink,
  fetchConnectStatus,
  getConnectState,
  isConnectAvailable,
  saveConnectState,
  toConnectPublicState,
  type StripeConnectState,
} from '@/lib/stripe-connect';

export const dynamic = 'force-dynamic';

/** Stripe API から読み直して保存する。失敗したら保存済みの状態を返す。 */
async function refreshConnectState(
  contractId: string,
  state: StripeConnectState,
): Promise<StripeConnectState> {
  try {
    const fetched = await fetchConnectStatus(
      asConnectClient(createConnectClient()),
      state.accountId,
    );
    return await saveConnectState(db, contractId, fetched);
  } catch (error) {
    console.error('[stripe-connect] status refresh failed:', error);
    return state;
  }
}

export async function GET(request: Request) {
  const uid = await getUidFromRequest(request);
  if (!uid) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }
  const organizer = await findEnabledBillingOrganizer(uid);
  if (!organizer) {
    return NextResponse.json({ error: '見つかりません' }, { status: 404 });
  }
  if (!isConnectAvailable()) {
    return NextResponse.json(toConnectPublicState(null));
  }
  const stored = await getConnectState(db, organizer.contractId);
  const state = stored
    ? await refreshConnectState(organizer.contractId, stored)
    : null;
  return NextResponse.json(toConnectPublicState(state));
}

export async function POST(request: Request) {
  const uid = await getUidFromRequest(request);
  if (!uid) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }
  const organizer = await findEnabledBillingOrganizer(uid);
  if (!organizer) {
    return NextResponse.json({ error: '見つかりません' }, { status: 404 });
  }
  const block = await passwordChangeBlock(uid);
  if (block) return block;
  if (!isConnectAvailable()) {
    return NextResponse.json(
      { error: 'Stripe接続は現在利用できません' },
      { status: 400 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    eventId?: unknown;
  };
  const eventId =
    typeof body.eventId === 'string' && body.eventId ? body.eventId : null;
  const origin = resolveAppOrigin();
  const returnUrl = eventId
    ? `${origin}/event-admin/${eventId}/billing?connect=return`
    : `${origin}/event-admin?connect=return`;

  try {
    const client = asConnectClient(createConnectClient());
    let state = await getConnectState(db, organizer.contractId);
    if (!state) {
      const accountId = await createConnectedAccount(client, {
        displayName: organizer.companyName || organizer.email,
        contactEmail: organizer.email,
      });
      state = await saveConnectState(db, organizer.contractId, {
        accountId,
        readyToProcessPayments: false,
        onboardingComplete: false,
        requirementsStatus: null,
      });
    }
    const url = await createOnboardingLink(client, {
      accountId: state.accountId,
      returnUrl,
      refreshUrl: returnUrl,
    });
    return NextResponse.json({
      url,
      ...toConnectPublicState(state),
    });
  } catch (error) {
    console.error('[stripe-connect] onboarding link failed:', error);
    return NextResponse.json(
      { error: 'Stripe接続の開始に失敗しました。時間をおいて再度お試しください' },
      { status: 502 },
    );
  }
}
