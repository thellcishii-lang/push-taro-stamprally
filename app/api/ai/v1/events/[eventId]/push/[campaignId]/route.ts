// app/api/ai/v1/events/[eventId]/push/[campaignId]/route.ts
// AI編集: プッシュ配信の削除（下書き・取消済み）と予約の取消。
// - 下書き・取消済み: ドキュメントごと削除する。
// - 予約中: 取消（status='cancelled'）にする。削除は取消後の再送で。
// - 送信済み: 履歴として残るため削除・取消ともできない（409）。
// どちらも取り消せない操作のため、主催者の確認
// （body の confirmed: true）が無ければ実行しない。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  cancelCampaign,
  deleteCampaign,
  getCampaign,
} from '@/lib/event-push';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; campaignId: string }> },
) {
  const { eventId, campaignId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const campaign = await getCampaign(eventId, campaignId);
  if (!campaign) {
    return NextResponse.json(
      {
        error:
          'その配信は見つかりません。先にプッシュの一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }
  if (campaign.status !== 'draft' && campaign.status !== 'scheduled' && campaign.status !== 'cancelled') {
    return NextResponse.json(
      {
        error:
          '送信済みの配信は履歴として残るため、削除も取消もできません。',
      },
      { status: 409 },
    );
  }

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
          campaign.status === 'scheduled'
            ? '予約配信の取消は主催者の確認が必要です。配信の内容（タイトル・予約時刻）を主催者に提示して確認を取り、confirmed: true を付けて再送してください。'
            : '配信の削除は主催者の確認が必要です。配信の内容（タイトル）を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        summary:
          campaign.status === 'scheduled'
            ? `予約配信「${campaign.title}」（${campaign.scheduledAt}）を取り消します`
            : `配信「${campaign.title}」を削除します`,
        pendingCampaign: {
          id: campaign.id,
          title: campaign.title,
          status: campaign.status,
          scheduledAt: campaign.scheduledAt,
        },
      },
      { status: 409 },
    );
  }

  try {
    if (campaign.status === 'scheduled') {
      const cancelled = await cancelCampaign(eventId, campaignId);
      const summary = `予約配信を取り消しました（「${cancelled.title}」）`;
      await recordAiEditLog(db, eventId, {
        keyId: guard.keyId,
        keyLabel: guard.keyLabel,
        action: 'delete',
        target: 'push',
        summary,
      });
      return NextResponse.json({ campaign: cancelled, summary });
    }
    const deleted = await deleteCampaign(eventId, campaignId);
    const summary = `配信を削除しました（「${deleted.title}」）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'delete',
      target: 'push',
      summary,
    });
    return NextResponse.json({ ok: true, summary });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '配信の削除に失敗しました。時間をおいて再試行してください。',
      },
      { status: 409 },
    );
  }
}
