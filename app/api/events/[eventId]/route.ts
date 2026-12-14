// app/api/events/[eventId]/route.ts
// 主催者向けイベント管理 API: 取得・更新・削除（自分のイベントだけ）。
import { NextResponse } from 'next/server';
import {
  getUidFromRequest,
  passwordChangeBlock,
  requireEventOwner,
} from '@/lib/event-auth';
import {
  deleteEventCompletely,
  getEvent,
  updateEvent,
  UpdateEventInput,
} from '@/lib/event-store';
import { canDeleteEvent } from '@/lib/event';
import { refreshCouponPublicationForEvent } from '@/lib/event-coupon';
import { isAdsActionAllowed, resolveAdsOptionEnabled } from '@/lib/event-ads';
import {
  listUnifiedPortalMemberIds,
  removeUnifiedPortalTilesForMembers,
} from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

async function loadOwnedEvent(request: Request, eventId: string) {
  const uid = await getUidFromRequest(request);
  if (!uid) return { error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }) };
  const event = await getEvent(eventId);
  if (!event) return { error: NextResponse.json({ error: 'イベントが見つかりません' }, { status: 404 }) };
  if (event.ownerUid !== uid) {
    return { error: NextResponse.json({ error: '権限がありません' }, { status: 403 }) };
  }
  return { event, uid };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const result = await loadOwnedEvent(request, eventId);
  if ('error' in result) return result.error;
  return NextResponse.json({ event: result.event });
}

const EDITABLE_FIELDS: Array<keyof UpdateEventInput> = [
  'name',
  'startDate',
  'endDate',
  'resetMode',
  'resetTime',
  'defaultLocale',
  'admissionQrEnabled',
  'stampGoalCount',
  'stampRewardType',
  'stampBenefitText',
  'stampMilestones',
  'stampRewardUseFrom',
  'stampRewardUseUntil',
  'sequentialStamps',
  'rankingMinReviews',
  'reviewCategories',
  'loginBonusEnabled',
  'loginBonusDays',
  // ガチャ設定（ON/OFF・等位）。保存先はプロジェクト設定画面で、
  // 部分更新で受ける。検証・正規化は updateEvent 側。
  'gachaEnabled',
  'gachaPrizes',
  'links',
  // 参加者画面設定（ホーム画面アイコン・帯の表示名）。保存先は
  // 設定画面で、部分更新で受ける。検証・正規化は updateEvent 側。
  'appIconUrl',
  'bandDisplayName',
  // 広告設定（ON/OFF・枠数・料金）。保存先は広告管理画面で、
  // 特設サイト設定の全置換保存とは分けて部分更新で受ける。
  'adsEnabled',
  'adsSlots',
  'adsPrice',
  'adsApplicationEnabled',
  // クーポン投稿設定（全体オンオフ・投稿方式）。保存先は参加店・クーポン
  // 管理画面で、部分更新で受ける。検証・正規化は updateEvent 側。
  'couponSettings',
  // subscriberCap は含めない: 料金（契約枠）の軸のため、変更は運営側のみ
  // （/api/admin/events/[eventId]）。
  'backupRetentionDays',
  'status',
];

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
): Promise<NextResponse> {
  const { eventId } = await params;
  const result = await loadOwnedEvent(request, eventId);
  if ('error' in result) return result.error as NextResponse;
  const event = result.event;

  // 初回パスワード変更が未完了の間は更新できない。
  const block = await passwordChangeBlock(result.uid);
  if (block) return block;

  if (event.finalizedAt) {
    return NextResponse.json(
      { error: '終了処理済みのイベントは変更できません' },
      { status: 409 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  for (const field of EDITABLE_FIELDS) {
    if (body[field] !== undefined) patch[field] = body[field];
  }
  // status='ended' への遷移は終了エンドポイント
  // （POST /api/events/[eventId]/end）経由でのみ行わせる。
  if (patch.status === 'ended') {
    return NextResponse.json(
      { error: 'プロジェクトの終了は終了操作から行ってください' },
      { status: 400 },
    );
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: '変更項目がありません' }, { status: 400 });
  }

  // 広告設定のガード（特設サイト設定の保存と同じ規則）:
  // 有効化には料金が必須で、広告オプション未契約の間は新たに有効にできない。
  if (
    patch.adsEnabled !== undefined ||
    patch.adsSlots !== undefined ||
    patch.adsPrice !== undefined
  ) {
    const nextAdsEnabled =
      patch.adsEnabled !== undefined ? patch.adsEnabled === true : event.adsEnabled;
    const nextAdsPrice =
      patch.adsPrice !== undefined
        ? typeof patch.adsPrice === 'number'
          ? patch.adsPrice
          : null
        : event.adsPrice;
    if (nextAdsEnabled && nextAdsPrice === null) {
      return NextResponse.json(
        { error: '広告を有効にする場合は、広告料金を設定してください' },
        { status: 400 },
      );
    }
    if (nextAdsEnabled && !event.adsEnabled) {
      const adsOptionEnabled = await resolveAdsOptionEnabled(event.ownerUid);
      if (
        !isAdsActionAllowed('enable-setting', {
          adsOptionEnabled,
          adsEnabled: event.adsEnabled,
        })
      ) {
        return NextResponse.json(
          { error: '広告を有効にするには、広告オプションの契約が必要です' },
          { status: 403 },
        );
      }
    }
  }

  try {
    await updateEvent(eventId, patch as UpdateEventInput);
    // クーポン投稿設定が変わったら、参加店発行クーポンの公開状態を
    // 新しい方式・クーポン可で再計算する（方式「課金」への切替で
    // 未入金店のクーポンを非公開にし、戻したら公開に戻す）。
    if (patch.couponSettings !== undefined) {
      await refreshCouponPublicationForEvent(eventId);
    }
    const updated = await getEvent(eventId);
    return NextResponse.json({ event: updated });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '更新に失敗しました' },
      { status: 400 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  // 主催者本人の確認（認証・所有者・初回パスワード変更ゲートを含む）。
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  // 開催中は削除できない。先に終了させる運用
  // （終了は POST /api/events/[eventId]/end で遷移する）。
  if (!canDeleteEvent(guard.event)) {
    return NextResponse.json(
      {
        error:
          '開催中のイベントは削除できません。削除できるのは下書きと終了したイベントです',
      },
      { status: 409 },
    );
  }

  try {
    // 共通ポータルのタイル消しに使うため、削除の前に参加者を控える
    // （連携が未設定の間は空で、何も起きない）。
    const portalMemberIds = await listUnifiedPortalMemberIds(eventId);
    // イベント本体・全サブコレクション・Storage の案内 PDF を消す。
    // 最終レポート（event_reports / event_report_backups）は残る。
    await deleteEventCompletely(eventId);
    // 削除できたら、共通ポータル側のタイルも消す（失敗しても削除は成立）。
    await removeUnifiedPortalTilesForMembers(eventId, portalMemberIds);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : '削除に失敗しました',
      },
      { status: 500 },
    );
  }
}
