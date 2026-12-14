// app/api/ai/v1/events/[eventId]/push/send/route.ts
// AI編集: プッシュの即時送信。
// 管理画面の即時配信とまったく同じ経路
// （createCampaignRecord(kind='instant') → executeCampaign）をそのまま使う。
// 送信は取り消せないため、主催者の確認（body の confirmed: true）が
// 無ければ実行しない。AI はタイトル・本文・添付クーポンを主催者に
// 提示して確認を取り、confirmed: true で再送する。
// 添付ファイルは AI からは扱わない（管理画面でアップロードするもの）。
// クーポンの添付（couponId）は管理画面と同じく、実在するクーポンだけ
// 受け付ける。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getCoupon } from '@/lib/event-coupon';
import {
  createCampaignRecord,
  executeCampaign,
  getCampaign,
  jstDateTimeString,
} from '@/lib/event-push';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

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
  const title = typeof body.title === 'string' ? body.title : '';
  const pushBody = typeof body.body === 'string' ? body.body : '';
  if (!title.trim() || !pushBody.trim()) {
    return NextResponse.json(
      { error: 'タイトルと本文が必要です。両方を入力して再送してください。' },
      { status: 400 },
    );
  }

  const couponId =
    typeof body.couponId === 'string' && body.couponId ? body.couponId : null;
  if (couponId) {
    const coupon = await getCoupon(eventId, couponId);
    if (!coupon) {
      return NextResponse.json(
        {
          error:
            'そのクーポンは見つかりません。クーポン一覧でidを確認してください。',
        },
        { status: 404 },
      );
    }
  }

  if (body.confirmed !== true) {
    return NextResponse.json(
      {
        error:
          'プッシュの即時送信は取り消せないため、主催者の確認が必要です。タイトル・本文・添付クーポンを主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        pendingPush: { title, body: pushBody, couponId },
        summary: `プッシュ「${title}」を今すぐ全購読者へ送信します`,
      },
      { status: 409 },
    );
  }

  try {
    const campaign = await createCampaignRecord(eventId, {
      title,
      body: pushBody,
      kind: 'instant',
      scheduledAt: jstDateTimeString(new Date()),
      ownerUid: guard.event.ownerUid,
      couponId,
    });
    const result = await executeCampaign(eventId, campaign.id);
    const executed = await getCampaign(eventId, campaign.id);
    if (!result.sent) {
      return NextResponse.json(
        {
          error: `配信に失敗しました: ${result.reason}`,
          campaign: executed,
        },
        { status: 502 },
      );
    }
    const summary = `プッシュを即時送信しました（「${executed?.title ?? campaign.title}」・送信時点の購読者${result.sentCount}人）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'send',
      target: 'push',
      summary,
    });
    return NextResponse.json({ campaign: executed, summary }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'プッシュの送信に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
