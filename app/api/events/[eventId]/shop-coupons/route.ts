// app/api/events/[eventId]/shop-coupons/route.ts
// 参加店向け: 自店のクーポン一覧と、自店クーポンの発行。
// 投稿できるかと承認待ちになるかは、プロジェクトのクーポン投稿設定
// （全体オンオフ・投稿方式: そのまま公開／承認制／課金）で決まる
// （判定は lib/event-coupon.ts の evaluateShopCouponSubmission）。
// - 投稿オフ: 発行できない（403）。
// - 課金: クーポン可（入金確認済み）の参加店だけが発行でき、承認と
//   入金確認の両方が済むまで公開されない。未入金の参加店は 403 で、
//   主催者へ連絡するよう案内する。
// - そのまま公開: 承認なしで公開される（発行手数料が有料の場合は
//   支払いが済むまで公開されない）。
// 発行手数料（プロジェクト設定 couponIssuePrice、1件あたり）は投稿方式と
// 独立に効く:
// - 無料（0円・未設定）: 承認（方式による）が済めば公開される。
// - 有料: クーポンは支払い待ち（非公開・取得不可）で作られ、主催者
//   自身の Stripe の Checkout で支払うと支払いが確定する。支払いの
//   反映は戻り時の照会（shop-charges/verify）と Webhook の2経路で冪等。
//   承認・支払い・クーポン可がすべて揃った時点で公開される。
// 取得期間（claimFrom/claimUntil）と使用期間（useFrom/useUntil）も
// 発行時に指定できる（未指定は制限なし）。
// exhibitorId はセッションから決める（他店の分は作れない）。
// 協賛（広告専用）アカウントは使えない。
import { NextResponse } from 'next/server';
import { requireEventExhibitor } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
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

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;
  const { event, exhibitor } = guard;
  if (exhibitor.kind === 'advertiser') {
    return NextResponse.json(
      { error: '協賛アカウントではクーポンを発行できません' },
      { status: 403 },
    );
  }
  const coupons = (await listCoupons(eventId)).filter(
    (coupon) => coupon.exhibitorId === exhibitor.id,
  );
  return NextResponse.json({
    fee: couponIssueFeeOf(event),
    coupons,
    // 発行フォームの出し分け用: プロジェクトのクーポン投稿設定と、
    // 自店がクーポン可（入金確認済み）かどうか。
    couponSettings: event.couponSettings,
    couponPaid: exhibitor.couponPaid,
  });
}

/** 期間の入力（'YYYY-MM-DD' の文字列か null のどちらかだけ通す）。 */
function windowInput(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return undefined;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;
  const { event, exhibitor } = guard;
  if (exhibitor.kind === 'advertiser') {
    return NextResponse.json(
      { error: '協賛アカウントではクーポンを発行できません' },
      { status: 403 },
    );
  }
  // クーポン投稿設定（全体オンオフ・投稿方式）の判定。オフと、
  // 方式「課金」で未入金の参加店は発行できない。
  const decision = evaluateShopCouponSubmission(event.couponSettings, exhibitor);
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

  // 掲載中（プロフィール公開・課金停止でない）店だけが発行できる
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
      { error: 'リクエスト形式が不正です' },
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

  const fee = couponIssueFeeOf(event);
  const paid = chargeRequiresPayment(fee);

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
      claimFrom: windowInput(body.claimFrom),
      claimUntil: windowInput(body.claimUntil),
      useFrom: windowInput(body.useFrom),
      useUntil: windowInput(body.useUntil),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'クーポンの発行に失敗しました',
      },
      { status: 400 },
    );
  }

  if (!paid || !contractId) {
    return NextResponse.json({ coupon, checkoutUrl: null }, { status: 201 });
  }

  // 支払いページを発行する。失敗してもクーポン（支払い待ち）は残り、
  // 店舗ページの「お支払いへ」から再開できる。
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
        { coupon, checkoutUrl: null, chargeError: charge.error },
        { status: 201 },
      );
    }
    await setCouponChargeSession(db, eventId, coupon.id, charge.sessionId);
    return NextResponse.json(
      { coupon, checkoutUrl: charge.checkoutUrl },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { coupon, checkoutUrl: null, chargeError: '支払いページの発行に失敗しました' },
      { status: 201 },
    );
  }
}
