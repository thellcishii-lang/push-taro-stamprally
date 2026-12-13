// app/api/ai/v1/me/coupons/route.ts
// 参加店の自分専用キー: 自店のクーポンの取得・作成。
// 扱えるのはキーが指す参加店本人のクーポンだけ（他店のクーポンは
// 一覧に出さないし、作成時の exhibitorId はキーから決まる）。
// 協賛（広告専用）アカウントはクーポンを発行できない。
// 作成の判定は、店舗専用ページの発行（POST
// /api/events/{eventId}/shop-coupons）と同じ lib の判定が正本:
// - 投稿方式の判定は evaluateShopCouponSubmission（lib/event-coupon.ts）:
//   投稿オフは作成できない（403）、方式「課金」はクーポン可
//   （couponPaid）の参加店だけ、方式「承認制」「課金」は主催者の
//   承認待ち（approvalStatus: 'pending'）、「そのまま公開」は即公開。
// - 掲載中（プロフィール公開・課金停止でない）の参加店だけが発行できる
//   （isShopListedForCharges）。
// - 発行手数料（couponIssuePrice）が有料のときは、支払い待ちで作られ
//   支払いページ（checkoutUrl）が返る。お金が動く操作のため、
//   手数料が有料の作成は確認カード必須: body の confirmed: true が
//   無ければ実行せず、409 と手数料・内容を返す（AI は内容を参加店に
//   提示して確認を取り、confirmed: true で再送する。支払い自体は
//   参加店が支払いページで行う）。
// 件数上限は createCoupon 側のチェック（プロジェクト全体の契約枠）を
// そのまま通す。スタンプラリーのクーポンに画像はない（タイトル・説明・
// キーワードと、取得期間 claimFrom/claimUntil・使用期間 useFrom/useUntil
// （いずれも 'YYYY-MM-DD'、null は制限なし））。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import {
  createCoupon,
  evaluateShopCouponSubmission,
  listCoupons,
} from '@/lib/event-coupon';
import { resolveAdAvailability } from '@/lib/event-ads';
import {
  COUPON_ISSUE_KIND,
  chargeRequiresPayment,
  couponIssueFeeOf,
  isShopListedForCharges,
  setCouponChargeSession,
  startOneTimeCharge,
} from '@/lib/event-charges';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

const ADVERTISER_ERROR = '協賛アカウントではクーポンを発行できません';

/** 期間の入力（'YYYY-MM-DD' の文字列か null のどちらかだけ通す）。 */
function windowInput(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return undefined;
}

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor, event } = guard;
  if (exhibitor.kind === 'advertiser') {
    return NextResponse.json({ error: ADVERTISER_ERROR }, { status: 403 });
  }
  const allCoupons = await listCoupons(eventId);
  // 自店のクーポンだけを返す（承認待ち・支払い待ちのものも含む。本人には見える）。
  const coupons = allCoupons.filter(
    (coupon) => coupon.exhibitorId === exhibitor.id,
  );
  return NextResponse.json({
    coupons,
    // 作成の出し分け・説明用: プロジェクトのクーポン投稿設定と、
    // 自店がクーポン可（入金確認済み）かどうか、発行手数料
    // （店舗専用ページの GET と同じ返し方）。
    couponSettings: event.couponSettings,
    couponPaid: exhibitor.couponPaid,
    fee: couponIssueFeeOf(event),
  });
}

export async function POST(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor, event } = guard;
  if (exhibitor.kind === 'advertiser') {
    return NextResponse.json({ error: ADVERTISER_ERROR }, { status: 403 });
  }

  // 投稿方式の判定は店舗専用ページと共通の純粋関数（正本は lib 側）。
  const decision = evaluateShopCouponSubmission(
    event.couponSettings,
    exhibitor,
  );
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error:
          decision.reason === 'coupons-disabled'
            ? 'このプロジェクトではクーポンの投稿を受け付けていません'
            : 'クーポンの投稿には入金確認が必要です。主催者へご連絡ください',
      },
      { status: 403 },
    );
  }

  // 掲載中（プロフィール公開・課金停止でない）参加店だけが発行できる
  const listed = await isShopListedForCharges(db, eventId, exhibitor.id);
  if (!listed) {
    return NextResponse.json(
      { error: '掲載中の店舗だけがクーポンを発行できます' },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const title = typeof body.title === 'string' ? body.title : '';
  if (!title.trim()) {
    return NextResponse.json(
      { error: 'クーポンのタイトルが必要です' },
      { status: 400 },
    );
  }
  const description =
    typeof body.description === 'string' ? body.description : undefined;
  const keywords = Array.isArray(body.keywords)
    ? body.keywords.filter((k): k is string => typeof k === 'string')
    : undefined;
  const windows = {
    claimFrom: windowInput(body.claimFrom),
    claimUntil: windowInput(body.claimUntil),
    useFrom: windowInput(body.useFrom),
    useUntil: windowInput(body.useUntil),
  };

  const fee = couponIssueFeeOf(event);
  const paid = chargeRequiresPayment(fee);

  // 発行手数料が有料の作成はお金が動く操作のため、参加店の確認
  // （confirmed: true）が無ければ実行しない。内容と手数料を返し、
  // AI が参加店に提示して確認を取ってから再送する。
  if (paid && body.confirmed !== true) {
    return NextResponse.json(
      {
        error: `このプロジェクトではクーポン発行に手数料（${fee.toLocaleString('ja-JP')}円）がかかります。内容（タイトル・説明・手数料）を参加店に提示して確認を取り、confirmed: true を付けて再送してください。`,
        confirmationRequired: true,
        fee,
        coupon: {
          title,
          description: description ?? '',
          keywords: keywords ?? [],
          claimFrom: windows.claimFrom ?? null,
          claimUntil: windows.claimUntil ?? null,
          useFrom: windows.useFrom ?? null,
          useUntil: windows.useUntil ?? null,
        },
      },
      { status: 409 },
    );
  }

  // 有料のときは、先に課金レール（主催者の Stripe）が使えることを
  // 確認してから作る（支払えないクーポンを量産しないため）。
  let contractId: string | null = null;
  if (paid) {
    const availability = await resolveAdAvailability(db, event.ownerUid);
    if (!availability.available || !availability.organizer) {
      return NextResponse.json(
        { error: '現在クーポン発行のお支払いを受け付けていません' },
        { status: 404 },
      );
    }
    contractId = availability.organizer.contractId;
  }

  let coupon;
  try {
    coupon = await createCoupon(eventId, {
      exhibitorId: exhibitor.id,
      title,
      description,
      keywords,
      issuedBy: 'shop',
      paymentPending: paid,
      feeAmount: paid ? fee : null,
      approvalStatus: decision.pendingApproval ? 'pending' : 'approved',
      claimFrom: windows.claimFrom,
      claimUntil: windows.claimUntil,
      useFrom: windows.useFrom,
      useUntil: windows.useUntil,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'クーポンの作成に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }

  const stateLabel = coupon.paymentPending
    ? '発行手数料の支払い待ち'
    : coupon.approvalStatus === 'pending'
      ? '主催者の承認待ち'
      : '公開中';
  const summary = `自分のクーポンを作成しました（「${coupon.title}」・${stateLabel}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'create',
    target: 'coupons',
    summary,
  });

  if (!paid || !contractId) {
    return NextResponse.json(
      { coupon, checkoutUrl: null, summary },
      { status: 201 },
    );
  }

  // 支払いページを発行する。失敗してもクーポン（支払い待ち）は残り、
  // 店舗専用ページの「お支払いへ」から再開できる。
  try {
    const charge = await startOneTimeCharge(db, {
      contractId,
      eventId,
      exhibitorId: exhibitor.id,
      exhibitorName: exhibitor.name,
      kind: COUPON_ISSUE_KIND,
      targetId: coupon.id,
      amount: fee,
    });
    if (!charge.ok) {
      return NextResponse.json(
        { coupon, checkoutUrl: null, chargeError: charge.error, summary },
        { status: 201 },
      );
    }
    await setCouponChargeSession(db, eventId, coupon.id, charge.sessionId);
    return NextResponse.json(
      { coupon, checkoutUrl: charge.checkoutUrl, summary },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      {
        coupon,
        checkoutUrl: null,
        chargeError: '支払いページの発行に失敗しました',
        summary,
      },
      { status: 201 },
    );
  }
}
