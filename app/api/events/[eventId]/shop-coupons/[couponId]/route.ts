// app/api/events/[eventId]/shop-coupons/[couponId]/route.ts
// 参加店向け: 自店クーポンの編集と削除。
// - 編集はタイトル・説明・キーワード・取得/使用期間だけ（公開・承認・
//   支払いの状態は変えられない。承認済みクーポンを編集しても
//   承認待ちには戻らない）。
// - 削除はお客さんの取得記録があるクーポンではできない（409）。
// 他店のクーポンは存在自体を見せない（404）。協賛アカウントは使えない。
import { NextResponse } from 'next/server';
import { requireEventExhibitor } from '@/lib/event-auth';
import { deleteCoupon, getCoupon, updateCoupon } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

/** 期間の入力（'YYYY-MM-DD' の文字列か null のどちらかだけ通す）。 */
function windowInput(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return undefined;
}

async function requireOwnCoupon(
  request: Request,
  eventId: string,
  couponId: string,
) {
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard;
  const { exhibitor } = guard;
  if (exhibitor.kind === 'advertiser') {
    return {
      error: NextResponse.json(
        { error: '協賛アカウントではクーポンを発行できません' },
        { status: 403 },
      ),
    };
  }
  const coupon = await getCoupon(eventId, couponId);
  if (!coupon || coupon.exhibitorId !== exhibitor.id) {
    return {
      error: NextResponse.json(
        { error: 'クーポンが見つかりません' },
        { status: 404 },
      ),
    };
  }
  return { exhibitor, coupon };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const own = await requireOwnCoupon(request, eventId, couponId);
  if ('error' in own) return own.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const title = typeof body.title === 'string' ? body.title : undefined;
  if (title !== undefined && !title.trim()) {
    return NextResponse.json(
      { error: 'クーポンのタイトルが必要です' },
      { status: 400 },
    );
  }

  try {
    const coupon = await updateCoupon(eventId, couponId, {
      title,
      description:
        typeof body.description === 'string' ? body.description : undefined,
      keywords: Array.isArray(body.keywords)
        ? body.keywords.filter((k): k is string => typeof k === 'string')
        : undefined,
      claimFrom: windowInput(body.claimFrom),
      claimUntil: windowInput(body.claimUntil),
      useFrom: windowInput(body.useFrom),
      useUntil: windowInput(body.useUntil),
    });
    if (!coupon) {
      return NextResponse.json(
        { error: 'クーポンが見つかりません' },
        { status: 404 },
      );
    }
    return NextResponse.json({ coupon });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'クーポンの編集に失敗しました',
      },
      { status: 400 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const own = await requireOwnCoupon(request, eventId, couponId);
  if ('error' in own) return own.error;

  const result = await deleteCoupon(eventId, couponId);
  if (!result.ok) {
    if (result.reason === 'not-found') {
      return NextResponse.json(
        { error: 'クーポンが見つかりません' },
        { status: 404 },
      );
    }
    return NextResponse.json(
      {
        error:
          'お客さんが取得済みのクーポンは削除できません。取得記録があるため、削除の代わりに主催者へ非公開化をご相談ください',
        claimedCount: result.claimedCount,
        redeemedCount: result.redeemedCount,
      },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true, coupon: result.coupon });
}
