// app/api/ai/v1/events/[eventId]/push/route.ts
// AI編集: プッシュ配信の下書き・予約の取得・作成。
// - scheduledAt を付けると「予約配信」になる（分単位で指定可・未来の
//   時刻のみ。管理画面の campaigns API と同じ検証）。予約時刻になると
//   event-tick（毎分実行）が自動で送信する。
// - scheduledAt が無い場合は「下書き」（status='draft'）として保存され、
//   送信されない。下書きは管理画面の送信履歴には出ない。
// - couponId を付けるとクーポンを添付できる（管理画面と同じく、
//   実在するクーポンだけを受け付ける）。
// - 即時送信は /push/send（主催者確認必須）、削除・予約取消は
//   /push/{campaignId} の DELETE（主催者確認必須）で行う。
// 添付ファイルは AI からは扱わない（管理画面でアップロードするもの）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getCoupon } from '@/lib/event-coupon';
import {
  createCampaignRecord,
  isValidScheduleDateTime,
  jstDateTimeString,
  listCampaigns,
} from '@/lib/event-push';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const campaigns = await listCampaigns(eventId);
  return NextResponse.json({
    campaigns: campaigns.map((campaign) => ({
      id: campaign.id,
      title: campaign.title,
      body: campaign.body,
      kind: campaign.kind,
      status: campaign.status,
      scheduledAt: campaign.scheduledAt,
      sentAt: campaign.sentAt,
      couponId: campaign.couponId,
      createdAt: campaign.createdAt,
    })),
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
  const title = typeof body.title === 'string' ? body.title : '';
  const pushBody = typeof body.body === 'string' ? body.body : '';
  if (!title.trim() || !pushBody.trim()) {
    return NextResponse.json(
      { error: 'タイトルと本文が必要です。両方を入力して再送してください。' },
      { status: 400 },
    );
  }

  // 添付するクーポン（任意）。実在するクーポンだけを受け付ける
  // （管理画面の campaigns API と同じ検証）。
  const couponId =
    typeof body.couponId === 'string' && body.couponId.trim()
      ? body.couponId.trim()
      : null;
  if (couponId) {
    const coupon = await getCoupon(eventId, couponId);
    if (!coupon) {
      return NextResponse.json(
        {
          error:
            '指定されたクーポンが見つかりません。クーポン一覧で id を確認してください。',
        },
        { status: 400 },
      );
    }
  }

  const scheduledAt =
    typeof body.scheduledAt === 'string' ? body.scheduledAt : '';

  try {
    if (scheduledAt) {
      // 予約配信: 形式が正しく・未来の時刻だけを受ける（分単位で指定可）
      if (!isValidScheduleDateTime(scheduledAt)) {
        return NextResponse.json(
          {
            error:
              '予約時刻は YYYY-MM-DDTHH:MM の形式で指定してください（分単位で指定できます）。',
          },
          { status: 400 },
        );
      }
      if (scheduledAt <= jstDateTimeString(new Date())) {
        return NextResponse.json(
          { error: '予約時刻は未来の時刻を指定してください。' },
          { status: 400 },
        );
      }
      const campaign = await createCampaignRecord(eventId, {
        title,
        body: pushBody,
        kind: 'scheduled',
        scheduledAt,
        ownerUid: guard.event.ownerUid,
        couponId,
      });
      const summary = `プッシュの予約を作成しました（${scheduledAt} 配信：「${campaign.title}」）`;
      await recordAiEditLog(db, eventId, {
        keyId: guard.keyId,
        keyLabel: guard.keyLabel,
        action: 'create',
        target: 'push',
        summary,
      });
      return NextResponse.json({ campaign, summary }, { status: 201 });
    }

    // 下書き: 送信も予約もされない文面の保存
    const campaign = await createCampaignRecord(eventId, {
      title,
      body: pushBody,
      kind: 'scheduled',
      scheduledAt: null,
      ownerUid: guard.event.ownerUid,
      couponId,
      draft: true,
    });
    const summary = `プッシュの下書きを作成しました（「${campaign.title}」）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'push',
      summary,
    });
    return NextResponse.json({ campaign, summary }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'プッシュの作成に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
