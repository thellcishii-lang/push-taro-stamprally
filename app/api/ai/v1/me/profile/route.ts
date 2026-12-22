// app/api/ai/v1/me/profile/route.ts
// 参加店・協賛の自分専用キー: 自分のプロフィールの取得・変更。
// 対象は自分のレコードだけ（キーから特定した本人）。
// - 参加店: 店舗プロフィール（lib/event-shop.ts の ShopProfile）。
//   変更は送った項目だけを現在値に重ね、店舗専用ページの保存と
//   同じ検証（validateShopProfileInput）・同じ保存
//   （updateShopProfile、住所からの座標解決つき）を通す。
// - 協賛: 広告主ページ（advertiserPage: 説明・画像・リンク）と
//   ページの形（pageStyle）。検証・保存は協賛画面と同じ
//   validateAdvertiserPageInput / saveAdvertiserPage を通す。
// - 参加店・協賛とも: ページの形（pageStyle）とLP風ページの
//   スロット（lpPage。lib/event-lp-page.ts）。結果として 'lp' に
//   なるときは、LP必須スロットがそろっていないと 400 で断る
//   （不足は lpMissing）。GET には現在の lpPage と lpMissing が入る。
// 名前・メールアドレス（ログインID）・種類は主催者が管理するため
// ここでは変えられない。クーポンは /api/ai/v1/me/coupons 側で扱う。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import {
  getShopProfile,
  updateShopProfile,
  validateShopProfileInput,
  type ShopProfile,
} from '@/lib/event-shop';
import {
  getAdvertiserPageState,
  saveAdvertiserPage,
} from '@/lib/event-ads';
import { validateAdvertiserPageInput } from '@/lib/event-advertiser';
import { recordAiEditLog } from '@/lib/event-ai-edit';
import {
  normalizeExhibitorChatComment,
  normalizeExhibitorChatIconUrl,
  updateExhibitorChatComment,
  updateExhibitorChatIconUrl,
  updateExhibitorLpPage,
} from '@/lib/event-coupon';
import {
  missingLpSlots,
  normalizeLpPageInput,
} from '@/lib/event-lp-page';

export const dynamic = 'force-dynamic';

/** 参加店プロフィールで送れる項目（ShopProfile のキー。location は除く）。 */
const SHOP_PROFILE_FIELDS = [
  'displayName',
  'address',
  'phone',
  'hoursText',
  'menuName',
  'menuDescription',
  'description',
  'coverImageUrl',
  'photoUrls',
  'instagramUrl',
  'links',
  'freeDish',
  'loginReward',
  'published',
] as const;

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor } = guard;
  if (exhibitor.kind === 'advertiser') {
    const state = await getAdvertiserPageState(db, eventId, exhibitor.id);
    return NextResponse.json({
      profile: {
        id: exhibitor.id,
        kind: exhibitor.kind,
        name: exhibitor.name,
        advertiserPage: state.page,
        pageStyle: state.pageStyle,
        lpPage: state.lpPage,
        lpMissing: missingLpSlots(state.lpPage, 'advertiser', {
          url: state.page.linkUrl,
        }),
      },
    });
  }
  const shopProfile = await getShopProfile(db, eventId, exhibitor.id);
  return NextResponse.json({
    profile: {
      id: exhibitor.id,
      kind: exhibitor.kind,
      name: exhibitor.name,
      shopProfile,
      // チャットのひとこと・アイコン（参加店チャット画面と同じ項目）
      chatComment: exhibitor.chatComment,
      chatIconUrl: exhibitor.chatIconUrl,
      pageStyle: exhibitor.pageStyle,
      lpPage: exhibitor.lpPage,
      lpMissing:
        exhibitor.kind === 'spot'
          ? []
          : missingLpSlots(exhibitor.lpPage, 'shop'),
    },
  });
}

export async function PATCH(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor } = guard;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  if (!body || typeof body !== 'object') {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  if (exhibitor.kind === 'advertiser') {
    return patchAdvertiserProfile(guard, body);
  }
  return patchShopProfile(guard, body);
}

type Guard = Extract<
  Awaited<ReturnType<typeof requireExhibitorAiKey>>,
  { exhibitor: unknown }
>;

async function patchShopProfile(
  guard: Guard,
  body: Record<string, unknown>,
): Promise<NextResponse> {
  const { eventId, exhibitor } = guard;
  if (body.advertiserPage !== undefined) {
    return NextResponse.json(
      {
        error:
          '広告主ページ（advertiserPage）は協賛だけが持つ項目です。参加店は shopProfile の項目を使ってください。',
      },
      { status: 400 },
    );
  }
  const touchesLp = body.lpPage !== undefined || body.pageStyle !== undefined;
  if (touchesLp && exhibitor.kind === 'spot') {
    return NextResponse.json(
      { error: 'チェックポイントはLP風ページを持ちません。' },
      { status: 400 },
    );
  }
  const touches = SHOP_PROFILE_FIELDS.filter(
    (field) => body[field] !== undefined,
  );
  const touchesChatComment = body.chatComment !== undefined;
  const touchesChatIcon = body.chatIconUrl !== undefined;
  if (
    touches.length === 0 &&
    !touchesChatComment &&
    !touchesChatIcon &&
    !touchesLp
  ) {
    return NextResponse.json(
      {
        error: `変更する項目がありません。${SHOP_PROFILE_FIELDS.join('・')}・chatComment・chatIconUrl・pageStyle・lpPage のいずれかを送ってください。`,
      },
      { status: 400 },
    );
  }

  // LP風ページ（pageStyle / lpPage）: 先に検証し、結果として 'lp' に
  // なるときは必須スロットの不足で断る（不足は lpMissing で返す）
  let nextLpPage = exhibitor.lpPage;
  let nextPageStyle = exhibitor.pageStyle;
  if (touchesLp) {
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

  // チャットのひとこと・アイコンは店舗プロフィールとは別に保存する
  // （検証・保存は参加店チャット画面と同じ経路）。
  let chatComment = exhibitor.chatComment;
  let chatIconUrl = exhibitor.chatIconUrl;
  try {
    if (touchesChatComment) {
      chatComment = normalizeExhibitorChatComment(body.chatComment);
    }
    if (touchesChatIcon) {
      chatIconUrl = normalizeExhibitorChatIconUrl(body.chatIconUrl);
    }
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

  let profile: ShopProfile;
  if (touches.length > 0) {
    const current = await getShopProfile(db, eventId, exhibitor.id);
    const merged: Record<string, unknown> = { ...current };
    for (const field of touches) {
      merged[field] = body[field];
    }
    const validated = validateShopProfileInput(merged);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const result = await updateShopProfile(
      db,
      eventId,
      exhibitor.id,
      validated.value,
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }
    profile = result.profile;
  } else {
    profile = await getShopProfile(db, eventId, exhibitor.id);
  }
  if (touchesChatComment) {
    await updateExhibitorChatComment(eventId, exhibitor.id, chatComment);
  }
  if (touchesChatIcon) {
    await updateExhibitorChatIconUrl(eventId, exhibitor.id, chatIconUrl);
  }
  if (touchesLp) {
    await updateExhibitorLpPage(
      eventId,
      exhibitor.id,
      nextLpPage,
      nextPageStyle,
    );
  }
  const changedFields = [
    ...touches,
    ...(touchesChatComment ? ['chatComment'] : []),
    ...(touchesChatIcon ? ['chatIconUrl'] : []),
    ...(body.pageStyle !== undefined ? ['pageStyle'] : []),
    ...(body.lpPage !== undefined ? ['lpPage'] : []),
  ];
  const summary = `自分の店舗プロフィールを変更しました（「${exhibitor.name}」・${changedFields.join('・')}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `exhibitors/${exhibitor.id}`,
    summary,
  });
  return NextResponse.json({
    profile: {
      id: exhibitor.id,
      kind: exhibitor.kind,
      name: exhibitor.name,
      shopProfile: profile,
      chatComment,
      chatIconUrl,
      pageStyle: nextPageStyle,
      lpPage: nextLpPage,
      lpMissing: missingLpSlots(nextLpPage, 'shop'),
    },
    summary,
  });
}

async function patchAdvertiserProfile(
  guard: Guard,
  body: Record<string, unknown>,
): Promise<NextResponse> {
  const { eventId, exhibitor } = guard;
  if (body.chatComment !== undefined || body.chatIconUrl !== undefined) {
    return NextResponse.json(
      {
        error:
          'チャットのひとこと（chatComment）とアイコン（chatIconUrl）は参加店だけが持つ項目です。協賛は advertiserPage と pageStyle を使ってください。',
      },
      { status: 400 },
    );
  }
  const shopField = SHOP_PROFILE_FIELDS.find(
    (field) => body[field] !== undefined,
  );
  if (shopField) {
    return NextResponse.json(
      {
        error: `店舗プロフィールの項目（${shopField}）は参加店だけが持つ項目です。協賛は advertiserPage と pageStyle を使ってください。`,
      },
      { status: 400 },
    );
  }
  const touchesPage = body.advertiserPage !== undefined;
  const touchesStyle = body.pageStyle !== undefined;
  const touchesLpPage = body.lpPage !== undefined;
  if (!touchesPage && !touchesStyle && !touchesLpPage) {
    return NextResponse.json(
      {
        error:
          '変更する項目がありません。advertiserPage・pageStyle・lpPage のいずれかを送ってください。',
      },
      { status: 400 },
    );
  }
  if (
    touchesPage &&
    (typeof body.advertiserPage !== 'object' || body.advertiserPage === null)
  ) {
    return NextResponse.json(
      { error: 'advertiserPage の形式が不正です' },
      { status: 400 },
    );
  }

  const current = await getAdvertiserPageState(db, eventId, exhibitor.id);
  const mergedPage = touchesPage
    ? { ...current.page, ...(body.advertiserPage as Record<string, unknown>) }
    : current.page;
  const validated = validateAdvertiserPageInput({
    ...mergedPage,
    pageStyle: touchesStyle ? body.pageStyle : current.pageStyle,
  });
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }
  // LP風ページ: 結果として 'lp' になるときは必須スロットの不足で断る
  let nextLpPage = current.lpPage;
  if (touchesLpPage) {
    try {
      nextLpPage = normalizeLpPageInput(body.lpPage, 'advertiser');
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : 'LPページの形式が不正です',
        },
        { status: 400 },
      );
    }
  }
  if (validated.pageStyle === 'lp') {
    const missing = missingLpSlots(nextLpPage, 'advertiser', {
      url: validated.value.linkUrl,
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
  const result = await saveAdvertiserPage(
    db,
    eventId,
    exhibitor.id,
    validated.value,
    validated.pageStyle,
    touchesLpPage ? nextLpPage : undefined,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const changed: string[] = [];
  if (touchesPage) changed.push('広告主ページ');
  if (touchesStyle) changed.push('ページの形');
  if (touchesLpPage) changed.push('LPページ');
  const summary = `自分の広告主ページを変更しました（「${exhibitor.name}」・${changed.join('・')}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `exhibitors/${exhibitor.id}`,
    summary,
  });
  return NextResponse.json({
    profile: {
      id: exhibitor.id,
      kind: exhibitor.kind,
      name: exhibitor.name,
      advertiserPage: result.state.page,
      pageStyle: result.state.pageStyle,
      lpPage: result.state.lpPage,
      lpMissing: missingLpSlots(result.state.lpPage, 'advertiser', {
        url: result.state.page.linkUrl,
      }),
    },
    summary,
  });
}
