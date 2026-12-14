// app/api/ai/v1/events/[eventId]/site-settings/route.ts
// AI編集: 特設サイト設定（表示内容）の取得・更新。
// 検証・保存は管理画面の API とまったく同じ経路
// （lib/event-site.ts の項目別 normalize → updateEvent）を通す。
// AI が扱うのは表示内容だけ（紹介文・グルメ定義・ヒーロー画像・
// トップ画像・アイコン・テーマカラー・お知らせ・トップブロック）と
// SEO 設定（seo: タイトル・説明文・キーワード）。
// 広告・トップ掲載・各種料金などの課金まわりは扱わない。
// 省略した項目は現在値を維持する（部分更新で他の表示が消えないように）。
// 参加者トップの表示名（bandDisplayName）もこのルートで読み書きする
// （帯に出る名前。省略で現在値を維持し、null を送ると未設定＝
// ラリー名表示に戻る）。ホーム画面アイコンと合わせた参加者画面設定は
// /visitor-settings でも読み書きできる。
// チャット設定も読み書きできる（PUT に chat を含めた場合だけ、
// 現在値への部分マージで更新。有料（shopMode='paid'）は課金
// オプション契約が前提で、無い場合は code='billing_option_required'
// で断る。契約そのものは管理画面だけ）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { normalizeBandDisplayName } from '@/lib/event';
import { findOrganizerByOwnerUid } from '@/lib/organizers';
import { updateEvent, type UpdateEventInput } from '@/lib/event-store';
import {
  normalizeGourmetDefinition,
  normalizeHeroImageUrl,
  normalizeSiteChatSettings,
  normalizeSiteDescription,
  normalizeSiteIconUrl,
  normalizeSiteBlocks,
  normalizeSiteNotes,
  normalizeThemeColor,
  normalizeTopVisual,
  type SiteSettings,
} from '@/lib/event-site';
import {
  pickAiSiteSeo,
  pickAiSiteSettings,
  recordAiEditLog,
  summarizeSiteSeoDiff,
  summarizeSiteSettingsDiff,
} from '@/lib/event-ai-edit';
import {
  normalizeSeoDescription,
  normalizeSeoKeywords,
  normalizeSeoTitle,
  type SiteSeo,
} from '@/lib/event-site-seo';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json({
    siteSettings: pickAiSiteSettings(guard.event),
    // 参加者トップの表示名（null = 未設定で、帯にはラリー名が出る）
    bandDisplayName: guard.event.bandDisplayName,
    seo: pickAiSiteSeo(guard.event),
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  const current = pickAiSiteSettings(guard.event);
  // 省略した項目は現在値を維持してから、管理画面と同じ検証を通す。
  const merged: Record<string, unknown> = {
    siteDescription:
      body.siteDescription !== undefined
        ? body.siteDescription
        : current.siteDescription,
    gourmetDefinition:
      body.gourmetDefinition !== undefined
        ? body.gourmetDefinition
        : current.gourmetDefinition,
    heroImageUrl:
      body.heroImageUrl !== undefined ? body.heroImageUrl : current.heroImageUrl,
    topVisual:
      body.topVisual !== undefined ? body.topVisual : current.topVisual,
    siteIconUrl:
      body.siteIconUrl !== undefined ? body.siteIconUrl : current.siteIconUrl,
    themeColor:
      body.themeColor !== undefined ? body.themeColor : current.themeColor,
    siteNotes:
      body.siteNotes !== undefined ? body.siteNotes : current.siteNotes,
    topBlocks:
      body.topBlocks !== undefined ? body.topBlocks : current.topBlocks,
  };

  let next: SiteSettings;
  try {
    next = {
      siteDescription: normalizeSiteDescription(merged.siteDescription),
      gourmetDefinition: normalizeGourmetDefinition(merged.gourmetDefinition),
      heroImageUrl: normalizeHeroImageUrl(merged.heroImageUrl),
      topVisual: normalizeTopVisual(merged.topVisual),
      siteIconUrl: normalizeSiteIconUrl(merged.siteIconUrl),
      themeColor: normalizeThemeColor(merged.themeColor),
      siteNotes: normalizeSiteNotes(merged.siteNotes),
      topBlocks: normalizeSiteBlocks(merged.topBlocks),
      // チャット設定は chat を含めた場合だけ更新する（現在値への
      // 部分マージ。chat を知らない AI が一式置き換えで消して
      // しまわないための扱い）。検証は管理画面のチャット設定と
      // 同じ normalizeSiteChatSettings を通す。
      chat:
        body.chat === undefined
          ? guard.event.chat
          : normalizeSiteChatSettings({
              ...guard.event.chat,
              ...(typeof body.chat === 'object' &&
              body.chat !== null &&
              !Array.isArray(body.chat)
                ? (body.chat as Record<string, unknown>)
                : (() => {
                    throw new Error('チャット設定の形式が不正です');
                  })()),
            }),
    };
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '入力内容が不正です。内容を直して再送してください。',
      },
      { status: 400 },
    );
  }

  // SEO 設定（seo）も同じリクエストで扱える。seo 自体が無ければ触らない。
  // seo の中の項目も、省略した項目は現在値を維持し、明示的な null は
  // 「自動生成に戻す」。検証は管理画面と同じ lib/event-site-seo.ts。
  const currentSeo = pickAiSiteSeo(guard.event);
  let nextSeo: SiteSeo = currentSeo;
  let seoPatch: UpdateEventInput = {};
  if (body.seo !== undefined) {
    if (
      typeof body.seo !== 'object' ||
      body.seo === null ||
      Array.isArray(body.seo)
    ) {
      return NextResponse.json(
        { error: 'seo の形式が不正です。オブジェクトで送ってください。' },
        { status: 400 },
      );
    }
    const seoBody = body.seo as Record<string, unknown>;
    try {
      nextSeo = {
        title:
          'title' in seoBody
            ? normalizeSeoTitle(seoBody.title)
            : currentSeo.title,
        description:
          'description' in seoBody
            ? normalizeSeoDescription(seoBody.description)
            : currentSeo.description,
        keywords:
          'keywords' in seoBody
            ? normalizeSeoKeywords(seoBody.keywords)
            : currentSeo.keywords,
      };
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : '入力内容が不正です。内容を直して再送してください。',
        },
        { status: 400 },
      );
    }
    seoPatch = {
      siteSeoTitle: nextSeo.title,
      siteSeoDescription: nextSeo.description,
      siteSeoKeywords: nextSeo.keywords,
    };
  }

  // 表示名は省略で現在値を維持する（表示名を知らない AI が
  // サイト設定の更新で消してしまわないため）。
  let bandDisplayName: string | null = guard.event.bandDisplayName;
  if (body.bandDisplayName !== undefined) {
    try {
      bandDisplayName = normalizeBandDisplayName(body.bandDisplayName);
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : '入力内容が不正です。内容を直して再送してください。',
        },
        { status: 400 },
      );
    }
  }

  // 参加店チャットを有料にする場合は課金オプション契約が前提
  // （管理画面のチャット設定と同じゲート）。
  if (next.chat.shopMode === 'paid') {
    const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
    if (!organizer?.billingOptionEnabled) {
      return NextResponse.json(
        {
          error:
            '参加店チャットを有料にするには、課金オプションの契約が必要です。契約は主催者が管理画面から行います。',
          code: 'billing_option_required',
        },
        { status: 400 },
      );
    }
  }

  const changes = [
    ...summarizeSiteSettingsDiff(current, next),
    ...summarizeSiteSeoDiff(currentSeo, nextSeo),
  ];
  if (JSON.stringify(current.chat) !== JSON.stringify(next.chat)) {
    changes.push('チャット設定を変更しました');
  }
  if (guard.event.bandDisplayName !== bandDisplayName) {
    changes.push(
      bandDisplayName
        ? `参加者トップの表示名を「${bandDisplayName}」に変更しました`
        : '参加者トップの表示名を未設定（ラリー名表示）に戻しました',
    );
  }

  try {
    await updateEvent(eventId, { ...next, ...seoPatch, bandDisplayName });
  } catch (error) {
    console.error('[ai/site-settings] 保存に失敗:', error);
    return NextResponse.json(
      { error: '特設サイト設定の保存に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const summary =
    changes.length > 0
      ? changes.join('／')
      : 'サイト設定に変更はありませんでした';
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'site-settings',
    summary,
  });
  return NextResponse.json({ siteSettings: next, bandDisplayName, seo: nextSeo, summary });
}
