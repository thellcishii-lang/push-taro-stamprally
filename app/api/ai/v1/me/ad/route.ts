// app/api/ai/v1/me/ad/route.ts
// 協賛の自分専用キー: 自分の広告の取得と、下書き（申請中の版）の保存。
// PUT で作れるのは「申請中（pending）」の版だけ。掲載中（live）は
// 主催者が管理画面で承認するまで変わらず、有料の間は課金（サブスク
// リプション）の契約もそろって初めて掲載される（承認・入金確認は
// 主催者だけの操作で、このキーでは一切できない）。そのため下書きの
// 保存自体は公開に直結せず、確認カード必須（confirmed: true）の
// 対象にはしていない（初詣と同じ扱い。ガイドに明記）。
// 参加店の広告は従来どおり店舗専用ページで編集するため、この
// エンドポイントは協賛専用にする。
// 申請可否の判定（広告オプション・プロジェクトの広告オンオフ）は
// 店舗専用ページの保存（PUT /api/events/{eventId}/shop-ad）と同じ
// lib/event-ads.ts の isAdsActionAllowed を通す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import type { EventConfig } from '@/lib/event';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import {
  adStatusOf,
  getAdPlacement,
  getShopAd,
  isAdEligible,
  isAdSubscribedForStatus,
  isAdsActionAllowed,
  resolveAdsOptionEnabled,
  submitShopAd,
  validateAdContentInput,
} from '@/lib/event-ads';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

const SHOP_ONLY_ERROR =
  'このエンドポイントは協賛専用です。参加店の広告は、店舗専用ページの広告セクションで編集してください。';

async function adState(guard: {
  eventId: string;
  event: EventConfig;
  exhibitor: { id: string };
}) {
  const { eventId, event, exhibitor } = guard;
  const [ad, placement, adsOptionEnabled] = await Promise.all([
    getShopAd(db, eventId, exhibitor.id),
    getAdPlacement(db, eventId, exhibitor.id),
    resolveAdsOptionEnabled(event.ownerUid),
  ]);
  const adsUsable = isAdsActionAllowed('submit', {
    adsOptionEnabled,
    adsEnabled: event.adsEnabled,
  });
  const eligible =
    adsUsable &&
    isAdEligible({
      adsEnabled: event.adsEnabled,
      adsPrice: event.adsPrice,
      subscriptionStatus: placement?.status ?? null,
    });
  return {
    ad,
    status: adStatusOf(ad),
    published: eligible && ad.live !== null,
    subscribed: placement ? isAdSubscribedForStatus(placement.status) : false,
    adsEnabled: adsUsable,
    price: event.adsPrice,
  };
}

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  if (guard.exhibitor.kind !== 'advertiser') {
    return NextResponse.json({ error: SHOP_ONLY_ERROR }, { status: 403 });
  }
  const state = await adState(guard);
  return NextResponse.json(state);
}

export async function PUT(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  if (guard.exhibitor.kind !== 'advertiser') {
    return NextResponse.json({ error: SHOP_ONLY_ERROR }, { status: 403 });
  }
  const { eventId, event, exhibitor } = guard;

  // 店舗専用ページの保存と同じ申請可否の判定。
  if (!event.adsEnabled) {
    return NextResponse.json(
      { error: 'このプロジェクトでは広告を受け付けていません' },
      { status: 403 },
    );
  }
  const adsOptionEnabled = await resolveAdsOptionEnabled(event.ownerUid);
  if (
    !isAdsActionAllowed('submit', {
      adsOptionEnabled,
      adsEnabled: event.adsEnabled,
    })
  ) {
    return NextResponse.json(
      { error: '広告オプションが有効でないため、広告を申請できません' },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const validated = validateAdContentInput(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const result = await submitShopAd(db, eventId, exhibitor.id, validated.value);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const summary = `広告の下書き（申請中）を保存しました（「${validated.value.title}」）。掲載には主催者の承認が必要です。`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `exhibitors/${exhibitor.id}/ad`,
    summary,
  });
  const state = await adState(guard);
  return NextResponse.json({ ...state, summary });
}
