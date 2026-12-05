// app/api/events/[eventId]/exhibitors/[exhibitorId]/route.ts
// 主催者向け: チェックポイント設定（番号・スタンプ認証方法・追加
// チェック）の更新（PATCH）。検証と保存は lib/event-coupon.ts の
// updateExhibitorCheckpointSettings。
// あわせて基本情報の編集（PUT: 名前・メールアドレス・種類）と
// 削除（DELETE: 履歴がある参加店は 409）を置く。検証と保存・
// 履歴チェックは lib/exhibitor-admin.ts。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateExhibitorCheckpointSettings } from '@/lib/event-coupon';
import {
  deleteExhibitor,
  updateExhibitorBasicInfo,
} from '@/lib/exhibitor-admin';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  const result = await updateExhibitorCheckpointSettings(eventId, exhibitorId, {
    checkpointNumber:
      body.checkpointNumber === undefined
        ? undefined
        : (body.checkpointNumber as number | null),
    stampMethods: body.stampMethods,
    gpsCheck: body.gpsCheck,
    velocityCheck: body.velocityCheck,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ exhibitor: result.exhibitor });
}

/**
 * 基本情報の編集（名前・メールアドレス・アカウントの種類）。
 * パスワード（アクセスコード）は変えない。検証は lib 側で行う。
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  const result = await updateExhibitorBasicInfo(eventId, exhibitorId, {
    name: body.name,
    email: body.email,
    kind: body.kind,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ exhibitor: result.exhibitor });
}

/**
 * 参加店の削除。履歴・契約の実体がある参加店は lib 側で 409 を返し、
 * その理由（blockers）も画面に出せるよう一緒に返す。
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const result = await deleteExhibitor(eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, blockers: result.blockers },
      { status: result.status },
    );
  }
  return NextResponse.json({ deleted: true });
}
