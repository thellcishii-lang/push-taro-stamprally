// app/api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]/route.ts
// AI編集: 参加店1件の取得・基本情報の編集・削除。
// 編集・削除は管理画面とまったく同じ経路
// （lib/exhibitor-admin.ts の updateExhibitorBasicInfo /
// deleteExhibitor）を通す:
// - 編集（PATCH）: 名前・メールアドレスだけ。アクセスコードには
//   触れない。メールが他の参加店と競合したら 409。種類（kind）の
//   変更とチェックポイント設定（番号・スタンプ認証方法）は
//   管理画面だけ（AI編集では受け付けない）。
// - 削除（DELETE）: クーポン・スタンプ・レビュー・支払い等の履歴が
//   ある参加店は lib 側で 409（理由 blockers 付き）。取り消せない
//   操作のため、主催者の確認（confirmed: true）が無ければ実行しない。
// 対象は参加店（kind='shop'）だけ。協賛・スポットは見つからない
// 扱い（404）にする。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor, type EventExhibitor } from '@/lib/event-coupon';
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
  const summary = `参加店の基本情報を更新しました（「${result.exhibitor.name}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'exhibitors',
    summary,
  });
  return NextResponse.json({
    exhibitor: toAiExhibitor(result.exhibitor),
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
