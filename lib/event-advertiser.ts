// lib/event-advertiser.ts
// Push-taro.スタンプラリー の協賛（広告主）ページの形。
//
// 協賛は参加店と同格に「自分のページ」を持つ:
// - 広告ページ: 広告そのもの（lib/event-ads.ts の ShopAd.live）を出す面。
// - 広告主ページ: 協賛の紹介（説明・画像・リンク）を出す面。
// このモジュールは広告主ページの内容（advertiserPage）と見せ方
// （pageStyle: ベーシック / LP風）の検証・読み取りだけを持つ純粋関数群。
// 保存先は参加店ドキュメント（exhibitors/{id}）のトップレベル項目
// `advertiserPage` と `pageStyle`（プロフィールの外。参加店の
// profile 保存で消えないようにするため）。
import { isHttpsUrl } from './event';

/** 広告主ページの見せ方。'basic' = ベーシック、'lp' = LP風（動き付き）。 */
export type AdvertiserPageStyle = 'basic' | 'lp';

export const ADVERTISER_PAGE_STYLES: readonly AdvertiserPageStyle[] = [
  'basic',
  'lp',
];

/** 保存済みの pageStyle を防御的に読む（読み取り用）。'lp' のみ LP風。 */
export function parseAdvertiserPageStyle(
  value: unknown,
): AdvertiserPageStyle {
  return value === 'lp' ? 'lp' : 'basic';
}

export const ADVERTISER_PAGE_LIMITS = {
  description: 1000,
  linkUrl: 500,
} as const;

/** 広告主ページの内容。名前は参加店ドキュメントの name を使う。 */
export interface AdvertiserPage {
  description: string;
  /** 紹介画像の公開URL。未設定は null */
  imageUrl: string | null;
  /** 公式サイト等の遷移先（任意、https のみ） */
  linkUrl: string | null;
}

export function emptyAdvertiserPage(): AdvertiserPage {
  return { description: '', imageUrl: null, linkUrl: null };
}

/** 保存済みの広告主ページを防御的に読む（読み取り用。throw しない）。 */
export function parseAdvertiserPage(value: unknown): AdvertiserPage {
  if (typeof value !== 'object' || value === null) return emptyAdvertiserPage();
  const record = value as Record<string, unknown>;
  return {
    description:
      typeof record.description === 'string'
        ? record.description.trim().slice(0, ADVERTISER_PAGE_LIMITS.description)
        : '',
    imageUrl:
      typeof record.imageUrl === 'string' && isHttpsUrl(record.imageUrl)
        ? record.imageUrl
        : null,
    linkUrl:
      typeof record.linkUrl === 'string' && isHttpsUrl(record.linkUrl)
        ? record.linkUrl
        : null,
  };
}

export type ValidateAdvertiserPageResult =
  | { ok: true; value: AdvertiserPage; pageStyle: AdvertiserPageStyle }
  | { ok: false; error: string };

/**
 * 広告主ページの保存入力を検証して正規化する（書き込み用）。
 * pageStyle は 'basic' / 'lp' のどちらか（未指定はベーシック）。
 */
export function validateAdvertiserPageInput(
  raw: unknown,
): ValidateAdvertiserPageResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'リクエスト形式が不正です' };
  }
  const record = raw as Record<string, unknown>;
  const descriptionRaw =
    record.description === undefined ? '' : record.description;
  const imageRaw = record.imageUrl === undefined ? null : record.imageUrl;
  const linkRaw = record.linkUrl === undefined ? null : record.linkUrl;
  if (typeof descriptionRaw !== 'string') {
    return { ok: false, error: '広告主ページの形式が不正です' };
  }
  if (
    (imageRaw !== null && typeof imageRaw !== 'string') ||
    (linkRaw !== null && typeof linkRaw !== 'string')
  ) {
    return { ok: false, error: '広告主ページの形式が不正です' };
  }
  if (
    record.pageStyle !== undefined &&
    record.pageStyle !== 'basic' &&
    record.pageStyle !== 'lp'
  ) {
    return { ok: false, error: 'ページの種類が不正です' };
  }
  const description = descriptionRaw.trim();
  const imageUrl = typeof imageRaw === 'string' ? imageRaw.trim() : null;
  const linkUrl = typeof linkRaw === 'string' ? linkRaw.trim() : null;
  if (description.length > ADVERTISER_PAGE_LIMITS.description) {
    return {
      ok: false,
      error: `広告主ページの説明は${ADVERTISER_PAGE_LIMITS.description}文字以内で入力してください`,
    };
  }
  if (imageUrl && !isHttpsUrl(imageUrl)) {
    return {
      ok: false,
      error: '広告主ページの画像は https:// で始まる必要があります',
    };
  }
  if (linkUrl && !isHttpsUrl(linkUrl)) {
    return {
      ok: false,
      error: '広告主ページのリンクは https:// で始まる必要があります',
    };
  }
  if (linkUrl && linkUrl.length > ADVERTISER_PAGE_LIMITS.linkUrl) {
    return {
      ok: false,
      error: `広告主ページのリンクは${ADVERTISER_PAGE_LIMITS.linkUrl}文字以内で入力してください`,
    };
  }
  return {
    ok: true,
    value: {
      description,
      imageUrl: imageUrl || null,
      linkUrl: linkUrl || null,
    },
    pageStyle: parseAdvertiserPageStyle(record.pageStyle),
  };
}
