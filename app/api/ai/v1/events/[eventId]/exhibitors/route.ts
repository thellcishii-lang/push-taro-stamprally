// app/api/ai/v1/events/[eventId]/exhibitors/route.ts
// AI編集: 参加店の一覧と登録。
// 登録は管理画面とまったく同じ経路（registerExhibitor）を通す:
// アクセスコード（ログインパスワード）が発行され、参加店のメール
// アドレス宛てに送信される。コード自体はレスポンスに含めない
// （メールでのみ参加店に渡る）。課金オプションが有効な契約では
// 住所（管理用・非公開）が必須になる（管理画面と同じ強制）。
// この入口の対象は参加店（kind='shop'）だけ。協賛は advertisers の
// 入口、スポット（チェックポイント専用）は管理画面だけが扱う。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { listExhibitors, type EventExhibitor } from '@/lib/event-coupon';
import {
  ExhibitorAccessError,
  parseRegistrationAddress,
  registerExhibitor,
} from '@/lib/exhibitor-access';
import { findOrganizerByOwnerUid } from '@/lib/organizers';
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
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const exhibitors = await listExhibitors(eventId);
  return NextResponse.json({
    exhibitors: exhibitors
      .filter((exhibitor) => exhibitor.kind === 'shop')
      .map(toAiExhibitor),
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
  if (!name.trim()) {
    return NextResponse.json(
      { error: '参加店名が必要です。入力して再送してください。' },
      { status: 400 },
    );
  }
  const email = typeof body.email === 'string' ? body.email : '';
  if (body.kind !== undefined && body.kind !== 'shop') {
    return NextResponse.json(
      {
        error:
          body.kind === 'spot'
            ? 'スポット（チェックポイント専用）の登録はAI編集ではできません。管理画面で登録してください。'
            : 'この入口では参加店だけを登録できます。協賛（広告主）は advertisers の入口を使ってください。',
      },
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
      kind: 'shop',
    });
    const exhibitors = await listExhibitors(eventId);
    const exhibitor = exhibitors.find((e) => e.id === result.exhibitorId);
    const summary = `参加店を登録しました（「${name.trim()}」）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'exhibitors',
      summary,
    });
    return NextResponse.json(
      {
        exhibitor: exhibitor ? toAiExhibitor(exhibitor) : { id: result.exhibitorId },
        mailSent: result.mailSent,
        summary,
      },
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
      { error: '参加店の登録に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }
}
