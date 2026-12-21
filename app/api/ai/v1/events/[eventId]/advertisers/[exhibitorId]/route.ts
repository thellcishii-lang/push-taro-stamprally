// app/api/ai/v1/events/[eventId]/advertisers/[exhibitorId]/route.ts
// AI編集: 広告主1件の変更（名前・メール・広告主ページ・LP風ページの
// スロット・広告の申請）。pageStyle を 'lp' にする（結果として 'lp'
// になる）ときは、LP必須スロットがそろっていないと 400 で断る
// （不足は lpMissing）。
// 広告の内容は「申請中（pending）」として保存され、掲載は主催者の
// 承認後（approve は確認必須の別エンドポイント）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import { validateAdvertiserPageInput } from '@/lib/event-advertiser';
import {
  missingLpSlots,
  normalizeLpPageInput,
} from '@/lib/event-lp-page';
import {
  isAdsActionAllowed,
  resolveAdsOptionEnabled,
  saveAdvertiserPage,
  submitShopAd,
  validateAdContentInput,
} from '@/lib/event-ads';
import { updateExhibitorBasicInfo } from '@/lib/exhibitor-admin';
import { ExhibitorAccessError } from '@/lib/exhibitor-access';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor || exhibitor.kind !== 'advertiser') {
    return NextResponse.json(
      {
        error:
          'その広告主は見つかりません。先に広告主一覧（GET advertisers）を取得して、exhibitorIdを確認してください。',
      },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  try {
    const changes: string[] = [];
    if (typeof body.name === 'string' || typeof body.email === 'string') {
      const updated = await updateExhibitorBasicInfo(eventId, exhibitorId, {
        ...(typeof body.name === 'string' ? { name: body.name } : {}),
        ...(typeof body.email === 'string' ? { email: body.email } : {}),
      });
      if (!updated.ok) {
        return NextResponse.json(
          { error: updated.error },
          { status: updated.status },
        );
      }
      changes.push('広告主情報');
    }
    if (
      body.advertiserPage !== undefined ||
      body.pageStyle !== undefined ||
      body.lpPage !== undefined
    ) {
      const pageInput =
        body.advertiserPage !== undefined &&
        typeof body.advertiserPage === 'object' &&
        body.advertiserPage !== null
          ? {
              ...(body.advertiserPage as Record<string, unknown>),
              ...(body.pageStyle !== undefined
                ? { pageStyle: body.pageStyle }
                : {}),
            }
          : { pageStyle: body.pageStyle };
      const validation = validateAdvertiserPageInput(pageInput);
      if (!validation.ok) {
        return NextResponse.json({ error: validation.error }, { status: 400 });
      }
      // LP風ページ: 結果として 'lp' になるときは必須スロットの不足で断る
      let nextLpPage = exhibitor.lpPage;
      if (body.lpPage !== undefined) {
        try {
          nextLpPage = normalizeLpPageInput(body.lpPage, 'advertiser');
        } catch (error) {
          return NextResponse.json(
            {
              error:
                error instanceof Error
                  ? error.message
                  : 'LPページの形式が不正です',
            },
            { status: 400 },
          );
        }
      }
      // lpPage だけの送信では見せ方を変えない（既存の pageStyle を維持）
      const nextPageStyle =
        body.pageStyle === undefined && body.advertiserPage === undefined
          ? exhibitor.pageStyle
          : validation.pageStyle;
      if (nextPageStyle === 'lp') {
        const missing = missingLpSlots(nextLpPage, 'advertiser', {
          url: validation.value.linkUrl,
        });
        if (missing.length > 0) {
          return NextResponse.json(
            {
              error: `LP風ページの必須項目が不足しています: ${missing.join('、')}。不足分を広告主の人に確認してから、そろえて送り直してください。`,
              lpMissing: missing,
            },
            { status: 400 },
          );
        }
      }
      const saved = await saveAdvertiserPage(
        db,
        eventId,
        exhibitorId,
        validation.value,
        nextPageStyle,
        body.lpPage !== undefined ? nextLpPage : undefined,
      );
      if (!saved.ok) {
        return NextResponse.json(
          { error: saved.error },
          { status: saved.status },
        );
      }
      changes.push('広告主ページ');
    }
    if (body.ad !== undefined) {
      const adsOptionEnabled = await resolveAdsOptionEnabled(
        guard.event.ownerUid,
      );
      if (
        !isAdsActionAllowed('submit', {
          adsOptionEnabled,
          adsEnabled: guard.event.adsEnabled,
        })
      ) {
        return NextResponse.json(
          {
            error:
              '広告が有効でないため、広告を申請できません。管理画面の広告管理で広告設定を確認してください。',
          },
          { status: 403 },
        );
      }
      const validation = validateAdContentInput(body.ad);
      if (!validation.ok) {
        return NextResponse.json({ error: validation.error }, { status: 400 });
      }
      const submitted = await submitShopAd(
        db,
        eventId,
        exhibitorId,
        validation.value,
      );
      if (!submitted.ok) {
        return NextResponse.json(
          { error: submitted.error },
          { status: submitted.status },
        );
      }
      changes.push('広告の申請（承認待ち）');
    }
    if (changes.length === 0) {
      return NextResponse.json(
        {
          error:
            '変更項目がありません。name / email / advertiserPage / pageStyle / lpPage / ad のいずれかを送ってください。',
        },
        { status: 400 },
      );
    }
    const summary = `広告主を変更しました（${exhibitor.name}：${changes.join('・')}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'update',
      target: `advertisers/${exhibitorId}`,
      summary,
    });
    return NextResponse.json({ ok: true, summary });
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '広告主の変更に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
