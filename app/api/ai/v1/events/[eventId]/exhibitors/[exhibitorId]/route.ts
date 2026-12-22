// app/api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]/route.ts
// AI編集: 参加店1件の取得・基本情報の編集・削除。
// 編集・削除は管理画面とまったく同じ経路
// （lib/exhibitor-admin.ts の updateExhibitorBasicInfo /
// deleteExhibitor）を通す:
// - 編集（PATCH）: 名前・メールアドレスと、ページの形（pageStyle）・
//   LP風ページのスロット（lpPage。lib/event-lp-page.ts）。
//   アクセスコードには触れない。メールが他の参加店と競合したら 409。
//   種類（kind）の変更とチェックポイント設定（番号・スタンプ認証方法）は
//   管理画面だけ（AI編集では受け付けない）。
//   pageStyle を 'lp' にする（結果として 'lp' になる）ときは、
//   LP必須スロットがそろっていないと 400 で断る（不足は lpMissing）。
// - 削除（DELETE）: クーポン・スタンプ・レビュー・支払い等の履歴が
//   ある参加店は lib 側で 409（理由 blockers 付き）。取り消せない
//   操作のため、主催者の確認（confirmed: true）が無ければ実行しない。
// 対象は参加店（kind='shop'）だけ。協賛・スポットは見つからない
// 扱い（404）にする。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  getExhibitor,
  updateExhibitorLpPage,
  type EventExhibitor,
} from '@/lib/event-coupon';
import {
  missingLpSlots,
  normalizeLpPageInput,
} from '@/lib/event-lp-page';
import {
  deleteExhibitor,
  updateExhibitorBasicInfo,
} from '@/lib/exhibitor-admin';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

function toAiExhibitor(exhibitor: EventExhibitor) {
  return {
    id: exhibitor.id,
    name: exhibitor.name,
    email: exhibitor.email,
    kind: exhibitor.kind,
    source: exhibitor.source,
    delistedAt: exhibitor.delistedAt,
    closedAt: exhibitor.closedAt,
    couponPaid: exhibitor.couponPaid,
    pageStyle: exhibitor.pageStyle,
    lpPage: exhibitor.lpPage,
    lpMissing: missingLpSlots(exhibitor.lpPage, 'shop'),
  };
}

async function loadShop(eventId: string, exhibitorId: string) {
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor || exhibitor.kind !== 'shop') return null;
  return exhibitor;
}

function notFound() {
  return NextResponse.json(
    {
      error:
        'その参加店は見つかりません。先に参加店の一覧を取得して、idを確認してください。',
    },
    { status: 404 },
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const exhibitor = await loadShop(eventId, exhibitorId);
  if (!exhibitor) return notFound();
  return NextResponse.json({ exhibitor: toAiExhibitor(exhibitor) });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const exhibitor = await loadShop(eventId, exhibitorId);
  if (!exhibitor) return notFound();

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  if (body.kind !== undefined) {
    return NextResponse.json(
      {
        error:
          '参加店の種類（参加店／協賛／スポット）の変更はAI編集ではできません。管理画面で変更してください。',
      },
      { status: 400 },
    );
  }
  if (
    body.checkpointNumber !== undefined ||
    body.stampMethods !== undefined ||
    body.gpsCheck !== undefined ||
    body.velocityCheck !== undefined
  ) {
    return NextResponse.json(
      {
        error:
          'チェックポイント設定（番号・スタンプ認証方法）の変更はAI編集ではできません。管理画面で変更してください。',
      },
      { status: 400 },
    );
  }

  // LP風ページ（pageStyle / lpPage）: 結果として 'lp' になるときは
  // 必須スロットがそろっていないと 400 で断る（不足は lpMissing で返す）
  const wantsLpChange = body.lpPage !== undefined || body.pageStyle !== undefined;
  let nextLpPage = exhibitor.lpPage;
  let nextPageStyle = exhibitor.pageStyle;
  if (wantsLpChange) {
    if (
      body.pageStyle !== undefined &&
      body.pageStyle !== 'basic' &&
      body.pageStyle !== 'lp'
    ) {
      return NextResponse.json(
        { error: 'pageStyle は basic か lp のどちらかで送ってください。' },
        { status: 400 },
      );
    }
    try {
      if (body.lpPage !== undefined) {
        nextLpPage = normalizeLpPageInput(body.lpPage, 'shop');
      }
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : 'LPページの形式が不正です',
        },
        { status: 400 },
      );
    }
    if (body.pageStyle !== undefined) {
      nextPageStyle = body.pageStyle as 'basic' | 'lp';
    }
    if (nextPageStyle === 'lp') {
      const missing = missingLpSlots(nextLpPage, 'shop');
      if (missing.length > 0) {
        return NextResponse.json(
          {
            error: `LP風ページの必須項目が不足しています: ${missing.join('、')}。不足分をお店の人に確認してから、そろえて送り直してください。`,
            lpMissing: missing,
          },
          { status: 400 },
        );
      }
    }
  }

  const result = await updateExhibitorBasicInfo(eventId, exhibitorId, {
    name: body.name,
    email: body.email,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  if (wantsLpChange) {
    await updateExhibitorLpPage(eventId, exhibitorId, nextLpPage, nextPageStyle);
  }
  const updated = wantsLpChange
    ? { ...result.exhibitor, lpPage: nextLpPage, pageStyle: nextPageStyle }
    : result.exhibitor;
  const summary = `参加店の基本情報を更新しました（「${updated.name}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'exhibitors',
    summary,
  });
  return NextResponse.json({
    exhibitor: toAiExhibitor(updated),
    summary,
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const exhibitor = await loadShop(eventId, exhibitorId);
  if (!exhibitor) return notFound();

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object') {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // body は任意。確認が無ければ下で止める。
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      {
        error:
          '参加店の削除は取り消せないため、主催者の確認が必要です。参加店名を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        pendingExhibitor: toAiExhibitor(exhibitor),
        summary: `参加店「${exhibitor.name}」を削除します`,
      },
      { status: 409 },
    );
  }

  const result = await deleteExhibitor(eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, blockers: result.blockers },
      { status: result.status },
    );
  }
  const summary = `参加店を削除しました（「${exhibitor.name}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'delete',
    target: 'exhibitors',
    summary,
  });
  return NextResponse.json({ ok: true, summary });
}
