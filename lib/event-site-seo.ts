// lib/event-site-seo.ts
// 特設サイト（ポータル）の SEO 設定まわりの純粋ロジック。
//
// 主催者は特設サイト編集画面の「SEO設定」で、検索エンジンや SNS に
// 出るタイトル・説明文（ディスクリプション）・キーワードを編集できる。
// 保存先はプロジェクトドキュメントのトップレベル項目
// （siteSeoTitle / siteSeoDescription / siteSeoKeywords）で、未設定
// （null）の項目は自動生成の文面が使われる（本家へは
// /api/events/{eventId}/public の siteSeo として保存値をそのまま渡し、
// null の項目は本家が自前の自動生成に倒す。null = 自動生成、が契約）。
//
// 自動生成の文面はこのファイルの buildDefaultSiteSeo が作る
// （プロジェクト名・紹介文・ご当地グルメの有無から決定的に生成）。
// 編集画面には未設定の項目にこの自動文面を初期値として出し、
// 「自動で作られた文面です」と案内する。AI編集からも同じ項目を
// 読み書きできる（site-settings の seo）。

/** 本家へ渡す SEO 設定一式（/public の siteSeo の形）。null = 自動生成。 */
export interface SiteSeo {
  title: string | null;
  description: string | null;
  keywords: string | null;
}

export const MAX_SEO_TITLE_LENGTH = 60;
export const MAX_SEO_DESCRIPTION_LENGTH = 160;
export const MAX_SEO_KEYWORDS_LENGTH = 200;

function normalizeSeoText(
  input: unknown,
  maxLength: number,
  label: string,
): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error(`${label}の形式が不正です`);
  }
  const value = input.trim();
  if (!value) return null;
  if (value.length > maxLength) {
    throw new Error(`${label}は${maxLength}文字までです`);
  }
  return value;
}

function parseSeoText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

/** 保存時検証: SEOタイトル。未指定・空は null（自動生成に戻す）。 */
export function normalizeSeoTitle(input: unknown): string | null {
  return normalizeSeoText(input, MAX_SEO_TITLE_LENGTH, 'タイトル');
}

/** 読み取り用: SEOタイトル。文字列でなければ null に倒す。 */
export function parseSeoTitle(value: unknown): string | null {
  return parseSeoText(value, MAX_SEO_TITLE_LENGTH);
}

/** 保存時検証: 説明文（ディスクリプション）。未指定・空は null（自動生成に戻す）。 */
export function normalizeSeoDescription(input: unknown): string | null {
  return normalizeSeoText(input, MAX_SEO_DESCRIPTION_LENGTH, '説明文');
}

/** 読み取り用: 説明文（ディスクリプション）。文字列でなければ null に倒す。 */
export function parseSeoDescription(value: unknown): string | null {
  return parseSeoText(value, MAX_SEO_DESCRIPTION_LENGTH);
}

/** 保存時検証: キーワード。未指定・空は null（自動生成に戻す）。 */
export function normalizeSeoKeywords(input: unknown): string | null {
  return normalizeSeoText(input, MAX_SEO_KEYWORDS_LENGTH, 'キーワード');
}

/** 読み取り用: キーワード。文字列でなければ null に倒す。 */
export function parseSeoKeywords(value: unknown): string | null {
  return parseSeoText(value, MAX_SEO_KEYWORDS_LENGTH);
}

/** プロジェクトの保存値から、本家へ渡す siteSeo を組み立てる（保存値そのまま）。 */
export function buildSiteSeo(source: {
  siteSeoTitle: string | null;
  siteSeoDescription: string | null;
  siteSeoKeywords: string | null;
}): SiteSeo {
  return {
    title: source.siteSeoTitle,
    description: source.siteSeoDescription,
    keywords: source.siteSeoKeywords,
  };
}

/**
 * 自動生成の SEO 文面（編集画面の初期値・未設定時の表示文面）。
 * プロジェクトの実データ（名前・紹介文・ご当地グルメの有無）から
 * 決定的に作る。文面は要確認。
 */
export function buildDefaultSiteSeo(source: {
  name: string;
  siteDescription: string;
  gourmetDefinition: string;
}): { title: string; description: string; keywords: string } {
  const name = source.name.trim();
  const title = `${name}｜スタンプラリー特設サイト`.slice(
    0,
    MAX_SEO_TITLE_LENGTH,
  );

  const hasGourmet = source.gourmetDefinition.trim().length > 0;
  const siteDescription = source.siteDescription.trim();
  let description: string;
  if (siteDescription) {
    description = siteDescription;
  } else {
    description =
      `${name}の公式特設サイト。街を歩いてチェックポイントや参加店を巡り、` +
      'スタンプを集めるとクーポンや達成特典がもらえます。' +
      (hasGourmet ? 'ご当地グルメも楽しめます。' : '') +
      '参加は無料で、電話番号の登録も不要です。';
  }
  description = description.slice(0, MAX_SEO_DESCRIPTION_LENGTH);

  const keywordList = [
    name,
    'スタンプラリー',
    'ウォーキング',
    'クーポン',
    '特典',
    ...(hasGourmet ? ['ご当地グルメ'] : []),
  ].filter((word) => word.length > 0);
  let keywords = keywordList.join(',');
  if (keywords.length > MAX_SEO_KEYWORDS_LENGTH) {
    // 途中の単語で切れないよう、収まる最後の区切りまでで止める。
    const cut = keywords.slice(0, MAX_SEO_KEYWORDS_LENGTH);
    const lastComma = cut.lastIndexOf(',');
    keywords = lastComma > 0 ? cut.slice(0, lastComma) : cut;
  }

  return { title, description, keywords };
}
