// app/api/ai/v1/events/[eventId]/advertisers/route.ts
// AI編集: 広告主（協賛）の取得・作成。
// 作成は管理画面と同じ registerExhibitor を通す（広告主ログイン用の
// パスワードがメールで送られる）。広告の承認・入金確認はお金に触れる
// 操作のため、advertisers/[exhibitorId] 配下で確認（confirmed: true）を
// 必須にしている（接続ガイドの確認ルール参照）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { listAdPlacements, listAdvertisersForAdmin } from '@/lib/event-ads';
import {
  listAdApplicationsForAdmin,
  listPendingApplications,
} from '@/lib/event-apply';
import { listShopBillings } from '@/lib/event-billing';
import { reconcileEventPayments } from '@/lib/stripe-reconcile';
import {
  ExhibitorAccessError,
  parseRegistrationAddress,
  registerExhibitor,
} from '@/lib/exhibitor-access';
import { findOrganizerByOwnerUid } from '@/lib/organizers';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  // 管理画面と同じく、未入金分の Stripe 突き合わせを先に行う。
  const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
  if (organizer?.billingOptionEnabled) {
    const [billings, placements, pendingApplications] = await Promise.all([
      listShopBillings(db, eventId),
      listAdPlacements(db, eventId),
      listPendingApplications(db, eventId),
    ]);
    await reconcileEventPayments(db, organizer.contractId, {
      billings,
      placements,
      applications: pendingApplications,
    });
  }
  const [advertisers, applications] = await Promise.all([
    listAdvertisersForAdmin(db, eventId),
    listAdApplicationsForAdmin(db, eventId),
  ]);
  return NextResponse.json({
    advertisers: advertisers.map((item) => ({
      exhibitorId: item.exhibitorId,
      name: item.name,
      email: item.email,
      hasAccessCode: item.hasAccessCode,
      page: item.page,
      pageStyle: item.pageStyle,
      ad: item.ad,
      adStatus: item.adStatus,
      placementStatus: item.placementStatus,
      monthlyAmount: item.monthlyAmount,
      stripeSubscribed: item.stripeSubscribed,
    })),
    applications,
    ads: {
      enabled: guard.event.adsEnabled,
      price: guard.event.adsPrice,
      slots: guard.event.adsSlots,
      applicationEnabled: guard.event.adsApplicationEnabled,
    },
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const name = typeof body.name === 'string' ? body.name : '';
  const email = typeof body.email === 'string' ? body.email : '';
  if (!name.trim() || !email.trim()) {
    return NextResponse.json(
      { error: 'name（広告主名）と email（メールアドレス）が必要です。' },
      { status: 400 },
    );
  }
  const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
  const addressRequired = organizer?.billingOptionEnabled === true;
  const addressResult = parseRegistrationAddress(body.address, addressRequired);
  if (!addressResult.ok) {
    return NextResponse.json({ error: addressResult.error }, { status: 400 });
  }

  try {
    const result = await registerExhibitor({
      eventId,
      name,
      email,
      eventName: guard.event.name,
      ...(addressResult.value ? { address: addressResult.value } : {}),
      kind: 'advertiser',
    });
    const summary = `広告主を作成しました（${name.trim()}・広告主ログイン用のパスワードをメール送信${result.mailSent ? '済み' : '失敗（管理画面から再発行できます）'}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'advertisers',
      summary,
    });
    return NextResponse.json(
      { exhibitorId: result.exhibitorId, mailSent: result.mailSent, summary },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '広告主の作成に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
