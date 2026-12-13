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
  if (body.advertiserPage !== undefined || body.pageStyle !== undefined) {
    return NextResponse.json(
      {
        error:
          '広告主ページ（advertiserPage）とページの形（pageStyle）は協賛だけが持つ項目です。参加店は shopProfile の項目を使ってください。',
      },
      { status: 400 },
    );
  }
  const touches = SHOP_PROFILE_FIELDS.filter(
    (field) => body[field] !== undefined,
  );
  if (touches.length === 0) {
    return NextResponse.json(
      {
        error: `変更する項目がありません。${SHOP_PROFILE_FIELDS.join('・')} のいずれかを送ってください。`,
      },
      { status: 400 },
    );
  }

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
  const summary = `自分の店舗プロフィールを変更しました（「${exhibitor.name}」・${touches.join('・')}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `exhibitors/${exhibitor.id}`,
    summary,
  });
  const profile: ShopProfile = result.profile;
  return NextResponse.json({
    profile: {
      id: exhibitor.id,
      kind: exhibitor.kind,
      name: exhibitor.name,
      shopProfile: profile,
    },
    summary,
  });
}

async function patchAdvertiserProfile(
  guard: Guard,
  body: Record<string, unknown>,
): Promise<NextResponse> {
  const { eventId, exhibitor } = guard;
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
  if (!touchesPage && !touchesStyle) {
    return NextResponse.json(
      {
        error:
          '変更する項目がありません。advertiserPage・pageStyle のいずれかを送ってください。',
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
  const result = await saveAdvertiserPage(
    db,
    eventId,
    exhibitor.id,
    validated.value,
    validated.pageStyle,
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
    },
    summary,
  });
}
