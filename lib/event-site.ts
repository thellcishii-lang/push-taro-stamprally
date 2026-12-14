// lib/event-site.ts
// 特設サイト（本家 push-taro.com 上の公開ページ）の表示内容のモデル。
// プロジェクトドキュメント（events/{eventId}）のトップレベル項目として持つ:
// - siteDescription: ヒーローに表示する紹介文（最大300字）
// - gourmetDefinition: ご当地グルメの定義（その土地のカレー等のルール・
//   素材・スタイル。最大1000字、改行可）
// - heroImageUrl: ヒーロー画像の公開URL（未設定は null）
// - topVisual: トップ画像の出し方（1枚表示／スクラブ＝スクロール連動の
//   複数枚切り替え、最大7枚）。設定されている間は heroImageUrl より
//   優先して表示される。未設定は null（heroImageUrl の表示に戻る）
// - siteIconUrl: ヘッダーに表示する正方形アイコンの公開URL（未設定は null）
// - themeColor: 特設サイトのテーマカラー（#RRGGBB。未設定は null で、
//   表示側の既定色になる）
// - siteNotes: 追加事項（タイトル＋本文の組、最大5件）
// - topBlocks: トップの説明エリアに出すブロック列（本文・見出し＋本文・
//   画像・本文＋画像・画像3枚・リンク。初詣の特設サイトと共通の形）。
//   未設定は空配列で、その間トップの説明文は従来表示のまま。
// 説明ページ（ルールページ等）はイベントドキュメントではなく
// events/{eventId}/sitePages サブコレクションに持つ
// （読み書きは lib/event-site-pages.ts、検証はこのファイル）。
// ここは純粋な検証・正規化のみ。Firestore への読み書きは
// lib/event-store.ts と API ルート側で行う。
// 検証方針は主催者リンク（lib/event.ts の normalizeEventLinks）と揃える:
// 保存時は厳密に検証して例外を投げ、読み取り時は寛容に既定値へ倒す
// （導入前に作られたプロジェクトには項目自体が無いため）。

/** 追加事項1件。タイトルと本文は原文のまま表示する（自動翻訳しない）。 */
export interface SiteNote {
  title: string;
  body: string;
}

/**
 * トップ画像の出し方。スクラブは最大7枚のスクロール連動シーケンス
 * （初詣の特設サイトと同じ形）。images が空の設定は持たない
 * （未設定は topVisual 自体を null に倒す）。
 */
export interface SiteTopVisual {
  mode: 'single' | 'scrub';
  images: string[];
}

/**
 * 説明ブロック（トップの説明エリアと説明ページで共用。初詣の特設サイトと
 * 共通の形）。ページの題名が唯一の h1 で、ブロックの見出しは h2 / h3。
 * link は表示文字＋リンク先（作ったページ pageId か、外部 URL のどちらか
 * 一方）のボタン。トップの説明文の後などに導線を置くために使う。
 */
export type SiteBlock =
  /** 本文だけのブロック（リード文など） */
  | { type: 'text'; text: string }
  /** 見出し＋本文 */
  | { type: 'heading-text'; level: 2 | 3; heading: string; text: string }
  /** 画像1枚 */
  | { type: 'image'; imageUrl: string }
  /** 見出し＋本文＋画像の横並び（画像の左右を選べる） */
  | {
      type: 'text-image';
      level: 2 | 3;
      heading: string;
      text: string;
      imageUrl: string;
      imageSide: 'left' | 'right';
    }
  /** 画像3枚の横並び */
  | { type: 'images-row'; imageUrls: string[] }
  /** リンクボタン（ページへのリンクか外部URLのどちらか一方） */
  | { type: 'link'; label: string; pageId?: string; url?: string };

/** 説明ページ（sitePages サブコレクションのドキュメント）。 */
export interface SitePage {
  id: string;
  title: string;
  topImageUrl: string | null;
  blocks: SiteBlock[];
  published: boolean;
  /** トップにタグ（このページへのリンク）を出すかどうか。既定は出す */
  showTag: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** 特設サイトの表示内容一式（API の受け渡しとドキュメント保存の形）。 */
export interface SiteSettings {
  siteDescription: string;
  /**
   * ご当地グルメの定義（例: 飯能カレーと呼べる条件・素材・スタイル）。
   * 主催者が書き、特設サイトに表示する。未設定は空文字。改行を含む。
   */
  gourmetDefinition: string;
  heroImageUrl: string | null;
  /**
   * トップ画像の出し方（1枚／スクラブ）。未設定は null で、その場合は
   * heroImageUrl が従来どおり表示される。設定されている間は
   * heroImageUrl より優先される。
   */
  topVisual: SiteTopVisual | null;
  /** ヘッダーに表示する正方形のプロジェクトアイコン。未設定は null */
  siteIconUrl: string | null;
  /**
   * 特設サイトのテーマカラー（#rrggbb 小文字に正規化）。
   * 未設定は null で、表示側（本家）はサイト既定の色を使う。
   */
  themeColor: string | null;
  siteNotes: SiteNote[];
  /**
   * トップの説明エリアに出すブロック列。未設定は空配列で、その間
   * トップは従来表示（ヒーローの紹介文など）のままになる。
   */
  topBlocks: SiteBlock[];
  /**
   * チャット（問い合わせチャット／オープンチャット）の設定。
   * プロジェクトドキュメントのトップレベル項目 `chat` に持つ。
   * 未設定（導入前のプロジェクト）は全オフの既定値になる。
   * 保存口はチャット設定専用 API（/api/events/[eventId]/chat/settings）で、
   * 特設サイト編集の保存では省略時に現在値を保持する。
   */
  chat: SiteChatSettings;
}

export const MAX_SITE_DESCRIPTION_LENGTH = 300;
export const MAX_GOURMET_DEFINITION_LENGTH = 1000;
export const MAX_TOP_VISUAL_IMAGES = 7;
export const MAX_SITE_NOTES = 5;
export const MAX_SITE_NOTE_TITLE_LENGTH = 50;
export const MAX_SITE_NOTE_BODY_LENGTH = 500;
export const MAX_SITE_BLOCKS = 30;
export const MAX_BLOCK_HEADING_LENGTH = 60;
export const MAX_BLOCK_TEXT_LENGTH = 1000;
export const MAX_LINK_LABEL_LENGTH = 40;
export const MAX_SITE_PAGE_TITLE_LENGTH = 60;

function isHttpsUrl(value: string): boolean {
  return value.startsWith('https://');
}

/** 保存時検証: 紹介文。未指定は空文字、空白のみも空文字に倒す。 */
export function normalizeSiteDescription(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error('紹介文の形式が不正です');
  const text = input.trim();
  if (text.length > MAX_SITE_DESCRIPTION_LENGTH) {
    throw new Error(`紹介文は${MAX_SITE_DESCRIPTION_LENGTH}文字までです`);
  }
  return text;
}

/** 読み取り用: 紹介文。文字列でなければ空文字に倒す。 */
export function parseSiteDescription(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_SITE_DESCRIPTION_LENGTH);
}

/**
 * 保存時検証: ご当地グルメの定義。未指定は空文字、空白のみも空文字に
 * 倒す。改行は本文として保持し、前後の空白だけ落とす。
 */
export function normalizeGourmetDefinition(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') {
    throw new Error('ご当地グルメの定義の形式が不正です');
  }
  const text = input.trim();
  if (text.length > MAX_GOURMET_DEFINITION_LENGTH) {
    throw new Error(
      `ご当地グルメの定義は${MAX_GOURMET_DEFINITION_LENGTH}文字までです`,
    );
  }
  return text;
}

/** 読み取り用: ご当地グルメの定義。文字列でなければ空文字に倒す。 */
export function parseGourmetDefinition(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_GOURMET_DEFINITION_LENGTH);
}

/** 保存時検証: 画像URL（ヒーロー画像・アイコン共通）。未指定・空は null。 */
function normalizeImageUrl(input: unknown, label: string): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error(`${label}の形式が不正です`);
  }
  const url = input.trim();
  if (!url) return null;
  if (!isHttpsUrl(url)) {
    throw new Error(`${label}は https:// で始まる必要があります`);
  }
  return url;
}

/** 読み取り用: 画像URL。https の文字列でなければ null に倒す。 */
function parseImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  return url && isHttpsUrl(url) ? url : null;
}

/** 保存時検証: ヒーロー画像URL。未指定・空は null（未設定）。 */
export function normalizeHeroImageUrl(input: unknown): string | null {
  return normalizeImageUrl(input, 'ヒーロー画像URL');
}

/** 読み取り用: ヒーロー画像URL。https の文字列でなければ null に倒す。 */
export function parseHeroImageUrl(value: unknown): string | null {
  return parseImageUrl(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * 保存時検証: トップ画像の出し方。未指定・null は未設定（null）。
 * - 編集画面の空行は黙って捨てる（追加事項と同じ方針）
 * - 空行を除いて画像が1枚も無ければ未設定（null）に倒す
 * - mode が不正・画像が上限超・https でない URL は例外
 */
export function normalizeTopVisual(input: unknown): SiteTopVisual | null {
  if (input === undefined || input === null) return null;
  const record = asRecord(input);
  if (!record) throw new Error('トップ画像の設定形式が不正です');
  const mode = record.mode;
  if (mode !== undefined && mode !== 'single' && mode !== 'scrub') {
    throw new Error('トップ画像の設定形式が不正です');
  }
  if (record.images !== undefined && !Array.isArray(record.images)) {
    throw new Error('トップ画像の設定形式が不正です');
  }
  const rawImages = Array.isArray(record.images) ? record.images : [];
  const images: string[] = [];
  for (const item of rawImages) {
    if (typeof item !== 'string') {
      throw new Error('トップ画像URLの形式が不正です');
    }
    const url = item.trim();
    if (!url) continue;
    if (!isHttpsUrl(url)) {
      throw new Error('トップ画像URLは https:// で始まる必要があります');
    }
    images.push(url);
  }
  if (images.length === 0) return null;
  if (images.length > MAX_TOP_VISUAL_IMAGES) {
    throw new Error(
      `トップ画像は最大${MAX_TOP_VISUAL_IMAGES}枚までです`,
    );
  }
  return { mode: mode === 'scrub' ? 'scrub' : 'single', images };
}

/**
 * 読み取り用: トップ画像の出し方。不正な URL は捨て、上限で切り、
 * 実質の画像が無ければ未設定（null）に倒す。
 */
export function parseTopVisual(value: unknown): SiteTopVisual | null {
  const record = asRecord(value);
  if (!record || !Array.isArray(record.images)) return null;
  const images = record.images
    .map((url) => (typeof url === 'string' ? url.trim() : ''))
    .filter((url) => url && isHttpsUrl(url))
    .slice(0, MAX_TOP_VISUAL_IMAGES);
  if (images.length === 0) return null;
  return { mode: record.mode === 'scrub' ? 'scrub' : 'single', images };
}

// ─── 説明ブロック ───

function normalizeBlockLevel(input: unknown): 2 | 3 {
  if (input === undefined || input === null || input === 2) return 2;
  if (input === 3) return 3;
  throw new Error('見出しの種類が不正です');
}

function parseBlockLevel(value: unknown): 2 | 3 {
  return value === 3 ? 3 : 2;
}

function normalizeBlockText(input: unknown, label: string): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const text = input.trim();
  if (text.length > MAX_BLOCK_TEXT_LENGTH) {
    throw new Error(`${label}は${MAX_BLOCK_TEXT_LENGTH}文字までです`);
  }
  return text;
}

function normalizeBlockHeading(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error('見出しの形式が不正です');
  const heading = input.trim();
  if (heading.length > MAX_BLOCK_HEADING_LENGTH) {
    throw new Error(`見出しは${MAX_BLOCK_HEADING_LENGTH}文字までです`);
  }
  return heading;
}

function normalizeBlockImageUrl(input: unknown, label: string): string {
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const url = input.trim();
  if (!url || !isHttpsUrl(url)) {
    throw new Error(`${label}は https:// で始まる必要があります`);
  }
  return url;
}

function normalizeBlock(item: unknown): SiteBlock {
  const record = asRecord(item);
  if (!record) throw new Error('ブロックの形式が不正です');
  switch (record.type) {
    case 'text': {
      const text = normalizeBlockText(record.text, '本文');
      if (!text) throw new Error('本文を入力してください');
      return { type: 'text', text };
    }
    case 'heading-text': {
      const heading = normalizeBlockHeading(record.heading);
      if (!heading) throw new Error('見出しを入力してください');
      return {
        type: 'heading-text',
        level: normalizeBlockLevel(record.level),
        heading,
        text: normalizeBlockText(record.text, '本文'),
      };
    }
    case 'image':
      return {
        type: 'image',
        imageUrl: normalizeBlockImageUrl(record.imageUrl, '画像URL'),
      };
    case 'text-image': {
      const text = normalizeBlockText(record.text, '本文');
      if (!text) throw new Error('本文を入力してください');
      const side = record.imageSide;
      if (side !== undefined && side !== 'left' && side !== 'right') {
        throw new Error('画像の配置が不正です');
      }
      return {
        type: 'text-image',
        level: normalizeBlockLevel(record.level),
        heading: normalizeBlockHeading(record.heading),
        text,
        imageUrl: normalizeBlockImageUrl(record.imageUrl, '画像URL'),
        imageSide: side === 'left' ? 'left' : 'right',
      };
    }
    case 'images-row': {
      if (!Array.isArray(record.imageUrls)) {
        throw new Error('画像の形式が不正です');
      }
      const urls = record.imageUrls
        .map((url) => (typeof url === 'string' ? url.trim() : ''))
        .filter((url) => url.length > 0);
      if (urls.length !== 3) {
        throw new Error('横並びの画像は3枚ちょうど指定してください');
      }
      for (const url of urls) {
        if (!isHttpsUrl(url)) {
          throw new Error('画像URLは https:// で始まる必要があります');
        }
      }
      return { type: 'images-row', imageUrls: urls };
    }
    case 'link': {
      if (record.label !== undefined && typeof record.label !== 'string') {
        throw new Error('リンクの表示文字の形式が不正です');
      }
      const label =
        typeof record.label === 'string' ? record.label.trim() : '';
      if (!label) throw new Error('リンクの表示文字を入力してください');
      if (label.length > MAX_LINK_LABEL_LENGTH) {
        throw new Error(
          `リンクの表示文字は${MAX_LINK_LABEL_LENGTH}文字までです`,
        );
      }
      if (record.pageId !== undefined && record.pageId !== null && typeof record.pageId !== 'string') {
        throw new Error('リンク先ページの形式が不正です');
      }
      if (record.url !== undefined && record.url !== null && typeof record.url !== 'string') {
        throw new Error('リンクURLの形式が不正です');
      }
      const pageId =
        typeof record.pageId === 'string' ? record.pageId.trim() : '';
      const url = typeof record.url === 'string' ? record.url.trim() : '';
      if (pageId && url) {
        throw new Error('リンク先はページかURLのどちらか一方にしてください');
      }
      if (!pageId && !url) {
        throw new Error('リンク先（ページまたはURL）を指定してください');
      }
      if (url && !isHttpsUrl(url)) {
        throw new Error('リンクURLは https:// で始まる必要があります');
      }
      return pageId
        ? { type: 'link', label, pageId }
        : { type: 'link', label, url };
    }
    default:
      throw new Error('ブロックの種類が不正です');
  }
}

/** 保存時検証: ブロック配列。 */
export function normalizeSiteBlocks(input: unknown): SiteBlock[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('ブロックの形式が不正です');
  if (input.length > MAX_SITE_BLOCKS) {
    throw new Error(`ブロックは最大${MAX_SITE_BLOCKS}件までです`);
  }
  return input.map(normalizeBlock);
}

function parseBlock(item: unknown): SiteBlock | null {
  const record = asRecord(item);
  if (!record) return null;
  const text =
    typeof record.text === 'string'
      ? record.text.trim().slice(0, MAX_BLOCK_TEXT_LENGTH)
      : '';
  const heading =
    typeof record.heading === 'string'
      ? record.heading.trim().slice(0, MAX_BLOCK_HEADING_LENGTH)
      : '';
  const imageUrl =
    typeof record.imageUrl === 'string' && isHttpsUrl(record.imageUrl.trim())
      ? record.imageUrl.trim()
      : null;
  switch (record.type) {
    case 'text':
      return text ? { type: 'text', text } : null;
    case 'heading-text':
      return heading
        ? {
            type: 'heading-text',
            level: parseBlockLevel(record.level),
            heading,
            text,
          }
        : null;
    case 'image':
      return imageUrl ? { type: 'image', imageUrl } : null;
    case 'text-image':
      return text && imageUrl
        ? {
            type: 'text-image',
            level: parseBlockLevel(record.level),
            heading,
            text,
            imageUrl,
            imageSide: record.imageSide === 'left' ? 'left' : 'right',
          }
        : null;
    case 'images-row': {
      if (!Array.isArray(record.imageUrls)) return null;
      const urls = record.imageUrls
        .map((url) => (typeof url === 'string' ? url.trim() : ''))
        .filter((url) => url && isHttpsUrl(url))
        .slice(0, 3);
      return urls.length === 3 ? { type: 'images-row', imageUrls: urls } : null;
    }
    case 'link': {
      const label =
        typeof record.label === 'string'
          ? record.label.trim().slice(0, MAX_LINK_LABEL_LENGTH)
          : '';
      if (!label) return null;
      const pageId =
        typeof record.pageId === 'string' ? record.pageId.trim() : '';
      if (pageId) return { type: 'link', label, pageId };
      const url =
        typeof record.url === 'string' && isHttpsUrl(record.url.trim())
          ? record.url.trim()
          : '';
      return url ? { type: 'link', label, url } : null;
    }
    default:
      return null;
  }
}

/** 読み取り用: ブロック配列。不正なブロックは捨て、上限で切る。 */
export function parseSiteBlocks(value: unknown): SiteBlock[] {
  if (!Array.isArray(value)) return [];
  const blocks: SiteBlock[] = [];
  for (const item of value) {
    const block = parseBlock(item);
    if (block) {
      blocks.push(block);
      if (blocks.length >= MAX_SITE_BLOCKS) break;
    }
  }
  return blocks;
}

// ─── 説明ページ ───

export interface SitePageInput {
  title: string;
  topImageUrl: string | null;
  blocks: SiteBlock[];
  published: boolean;
  showTag: boolean;
  sortOrder: number;
}

/** 保存時検証: 説明ページの入力。タグ表示は未指定なら出す（true）。 */
export function normalizeSitePageInput(input: unknown): SitePageInput {
  const record = asRecord(input);
  if (!record) throw new Error('ページの形式が不正です');
  if (typeof record.title !== 'string' || !record.title.trim()) {
    throw new Error('ページのタイトルを入力してください');
  }
  const title = record.title.trim();
  if (title.length > MAX_SITE_PAGE_TITLE_LENGTH) {
    throw new Error(
      `ページのタイトルは${MAX_SITE_PAGE_TITLE_LENGTH}文字までです`,
    );
  }
  let topImageUrl: string | null = null;
  if (
    record.topImageUrl !== undefined &&
    record.topImageUrl !== null &&
    record.topImageUrl !== ''
  ) {
    topImageUrl = normalizeBlockImageUrl(record.topImageUrl, 'トップ画像URL');
  }
  if (record.published !== undefined && typeof record.published !== 'boolean') {
    throw new Error('公開設定の形式が不正です');
  }
  if (record.showTag !== undefined && typeof record.showTag !== 'boolean') {
    throw new Error('タグ表示の設定形式が不正です');
  }
  let sortOrder = 0;
  if (record.sortOrder !== undefined && record.sortOrder !== null) {
    if (
      typeof record.sortOrder !== 'number' ||
      !Number.isInteger(record.sortOrder) ||
      record.sortOrder < 0 ||
      record.sortOrder > 9999
    ) {
      throw new Error('並び順が不正です');
    }
    sortOrder = record.sortOrder;
  }
  return {
    title,
    topImageUrl,
    blocks: normalizeSiteBlocks(record.blocks),
    published: record.published === true,
    showTag: record.showTag !== false,
    sortOrder,
  };
}

/** 読み取り用: 説明ページのドキュメントを防御的に読む。 */
export function parseSitePage(
  id: string,
  data: Record<string, unknown> | null | undefined,
): SitePage {
  const toIso = (value: unknown): string => {
    if (typeof value === 'string') return value;
    const ts = value as { toDate?: () => Date } | null;
    return ts && typeof ts.toDate === 'function'
      ? ts.toDate().toISOString()
      : '';
  };
  return {
    id,
    title:
      typeof data?.title === 'string'
        ? data.title.trim().slice(0, MAX_SITE_PAGE_TITLE_LENGTH)
        : '',
    topImageUrl:
      typeof data?.topImageUrl === 'string' &&
      isHttpsUrl(data.topImageUrl.trim())
        ? data.topImageUrl.trim()
        : null,
    blocks: parseSiteBlocks(data?.blocks),
    published: data?.published === true,
    showTag: data?.showTag !== false,
    sortOrder:
      typeof data?.sortOrder === 'number' && Number.isFinite(data.sortOrder)
        ? data.sortOrder
        : 0,
    createdAt: toIso(data?.createdAt),
    updatedAt: toIso(data?.updatedAt),
  };
}

const THEME_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * 保存時検証: テーマカラー。未指定・空は null（サイト既定）。
 * #RRGGBB 形式のみを受け付け、小文字に正規化する。
 */
export function normalizeThemeColor(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error('テーマカラーの形式が不正です');
  }
  const value = input.trim();
  if (!value) return null;
  if (!THEME_COLOR_PATTERN.test(value)) {
    throw new Error('テーマカラーは #RRGGBB の形式で指定してください');
  }
  return value.toLowerCase();
}

/** 読み取り用: テーマカラー。#RRGGBB 形式でなければ null に倒す。 */
export function parseThemeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return THEME_COLOR_PATTERN.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** 保存時検証: アイコン画像URL。未指定・空は null（未設定）。 */
export function normalizeSiteIconUrl(input: unknown): string | null {
  return normalizeImageUrl(input, 'アイコン画像URL');
}

/** 読み取り用: アイコン画像URL。https の文字列でなければ null に倒す。 */
export function parseSiteIconUrl(value: unknown): string | null {
  return parseImageUrl(value);
}

function readNoteFields(
  item: unknown,
): { title: string; body: string } | null {
  if (typeof item !== 'object' || item === null) return null;
  const record = item as Record<string, unknown>;
  const title = record.title === undefined ? '' : record.title;
  const body = record.body === undefined ? '' : record.body;
  if (typeof title !== 'string' || typeof body !== 'string') return null;
  return { title: title.trim(), body: body.trim() };
}

/**
 * 保存時検証: 追加事項。
 * - 両方空の行は黙って捨てる（編集画面の空行をそのまま送れるように）
 * - 片方だけ入力された行はエラー（中途半端な表示を防ぐ）
 * - 実質の件数は最大 MAX_SITE_NOTES 件
 */
export function normalizeSiteNotes(input: unknown): SiteNote[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('追加事項の形式が不正です');
  const notes: SiteNote[] = [];
  for (const item of input) {
    const fields = readNoteFields(item);
    if (!fields) throw new Error('追加事項の形式が不正です');
    if (!fields.title && !fields.body) continue;
    if (!fields.title || !fields.body) {
      throw new Error('追加事項のタイトルと本文は両方入力してください');
    }
    if (fields.title.length > MAX_SITE_NOTE_TITLE_LENGTH) {
      throw new Error(
        `追加事項のタイトルは${MAX_SITE_NOTE_TITLE_LENGTH}文字までです`,
      );
    }
    if (fields.body.length > MAX_SITE_NOTE_BODY_LENGTH) {
      throw new Error(
        `追加事項の本文は${MAX_SITE_NOTE_BODY_LENGTH}文字までです`,
      );
    }
    notes.push(fields);
  }
  if (notes.length > MAX_SITE_NOTES) {
    throw new Error(`追加事項は最大${MAX_SITE_NOTES}件までです`);
  }
  return notes;
}

/** 読み取り用: 追加事項。不正な行は捨て、上限で切り、長さも丸める。 */
export function parseSiteNotes(value: unknown): SiteNote[] {
  if (!Array.isArray(value)) return [];
  const notes: SiteNote[] = [];
  for (const item of value) {
    const fields = readNoteFields(item);
    if (fields && fields.title && fields.body) {
      notes.push({
        title: fields.title.slice(0, MAX_SITE_NOTE_TITLE_LENGTH),
        body: fields.body.slice(0, MAX_SITE_NOTE_BODY_LENGTH),
      });
      if (notes.length >= MAX_SITE_NOTES) break;
    }
  }
  return notes;
}

/** ドキュメント等から特設サイト表示内容を寛容に読み取る。 */
export function parseSiteSettings(
  source: Record<string, unknown> | null | undefined,
): SiteSettings {
  return {
    siteDescription: parseSiteDescription(source?.siteDescription),
    gourmetDefinition: parseGourmetDefinition(source?.gourmetDefinition),
    heroImageUrl: parseHeroImageUrl(source?.heroImageUrl),
    topVisual: parseTopVisual(source?.topVisual),
    siteIconUrl: parseSiteIconUrl(source?.siteIconUrl),
    themeColor: parseThemeColor(source?.themeColor),
    siteNotes: parseSiteNotes(source?.siteNotes),
    topBlocks: parseSiteBlocks(source?.topBlocks),
    chat: parseSiteChatSettings(source?.chat),
  };
}


// ─── チャット設定 ───

/** 客↔参加店（参加店ページの問い合わせチャット）の出し方。 */
export type ShopChatMode = 'off' | 'free' | 'paid';

export interface SiteChatSettings {
  /** マスター: チャット全体のオン／オフ */
  enabled: boolean;
  /** 特設サイト（本家）にチャットの入口・画面を出す */
  displaySite: boolean;
  /** 参加者アプリにチャットボタンを出す */
  displayApp: boolean;
  /** 客↔主催者（問い合わせチャット） */
  inquiryEnabled: boolean;
  /** サイト全体のオープンチャット */
  openEnabled: boolean;
  /** 客↔参加店（参加店ページの問い合わせチャット）の出し方 */
  shopMode: ShopChatMode;
  /** 有料時の金額（円・税別）。paid のときだけ意味を持つ */
  shopChatPrice: number | null;
  /** 参加店ページのオープンチャット */
  shopOpenEnabled: boolean;
  /** 参加店↔主催者（専用チャット） */
  organizerShopEnabled: boolean;
  /** 主催者の AI による自動返信を許可する（AI編集キー経由） */
  aiAutoReply: boolean;
  /**
   * 主催者の「ひとこと」（LINE のステータスメッセージ相当）。
   * チャットのトーク一覧で主催者の行に出す。主催者が管理画面の
   * チャット設定で書く。未設定（旧ドキュメント）は空文字。
   */
  organizerComment: string;
  /**
   * 主催者のチャットアイコン画像 URL。チャットで主催者の発言や
   * トーク一覧の主催者の行に相手へ出す。未設定（旧ドキュメント）は
   * null で、表示側は既定の絵文字（🏮）に倒す。
   */
  organizerIconUrl: string | null;
}

/** 主催者のひとことの最大文字数（トーク一覧の1行に収まる長さ）。 */
export const MAX_ORGANIZER_COMMENT_LENGTH = 60;

/**
 * ひとことの保存時検証（純粋関数）。前後の空白と改行を除き、
 * 上限を超えたらエラー。未指定は空文字。
 */
export function normalizeOrganizerComment(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') {
    throw new Error('ひとことの形式が不正です');
  }
  const comment = input.trim().replace(/\s*\n\s*/g, ' ');
  if (comment.length > MAX_ORGANIZER_COMMENT_LENGTH) {
    throw new Error(
      `ひとことは${MAX_ORGANIZER_COMMENT_LENGTH}文字以内で入力してください`,
    );
  }
  return comment;
}

/** 読み取り用: ひとこと。壊れた値は空文字に倒す。 */
export function parseOrganizerComment(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .replace(/\s*\n\s*/g, ' ')
    .slice(0, MAX_ORGANIZER_COMMENT_LENGTH);
}

/**
 * 保存時検証: 主催者のチャットアイコン画像 URL（任意）。
 * 未指定・空は「アイコンなし」（null）。値がある場合はチャット画像と
 * 同じ規則（https の文字列・長さ上限）で検証する。
 */
export function normalizeOrganizerIconUrl(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error('アイコン画像の形式が不正です');
  }
  const url = input.trim();
  if (!url) return null;
  if (!url.startsWith('https://') || url.length > 2048) {
    throw new Error('アイコン画像の形式が不正です');
  }
  return url;
}

/** 読み取り用: 主催者のチャットアイコン画像 URL。壊れた値は null に倒す。 */
export function parseOrganizerIconUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (!value.startsWith('https://') || value.length > 2048) return null;
  return value;
}

/** 有料チャットの金額の下限・上限（円）。店舗課金の金額範囲に合わせる。 */
export const MIN_SHOP_CHAT_PRICE = 50;
export const MAX_SHOP_CHAT_PRICE = 1_000_000;

/** チャット設定の初期値（全オフ）。 */
export function emptySiteChatSettings(): SiteChatSettings {
  return {
    enabled: false,
    displaySite: false,
    displayApp: false,
    inquiryEnabled: false,
    openEnabled: false,
    shopMode: 'off',
    shopChatPrice: null,
    shopOpenEnabled: false,
    organizerShopEnabled: false,
    aiAutoReply: false,
    organizerComment: '',
    organizerIconUrl: null,
  };
}

const SHOP_CHAT_MODES: readonly ShopChatMode[] = ['off', 'free', 'paid'];

function normalizeShopChatPrice(input: unknown): number | null {
  if (input === undefined || input === null) return null;
  if (
    typeof input !== 'number' ||
    !Number.isInteger(input) ||
    input < MIN_SHOP_CHAT_PRICE ||
    input > MAX_SHOP_CHAT_PRICE
  ) {
    throw new Error(
      `チャットの金額は${MIN_SHOP_CHAT_PRICE}円〜${MAX_SHOP_CHAT_PRICE}円の整数で指定してください`,
    );
  }
  return input;
}

function parseShopChatPrice(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_SHOP_CHAT_PRICE &&
    value <= MAX_SHOP_CHAT_PRICE
    ? value
    : null;
}

/** 保存時検証: チャット設定。paid のときは金額が必須。 */
export function normalizeSiteChatSettings(input: unknown): SiteChatSettings {
  if (input === undefined || input === null) return emptySiteChatSettings();
  const record = asRecord(input);
  if (!record) throw new Error('チャット設定の形式が不正です');
  const bool = (value: unknown, label: string): boolean => {
    if (value === undefined || value === null) return false;
    if (typeof value !== 'boolean') {
      throw new Error(`${label}の形式が不正です`);
    }
    return value;
  };
  const shopMode = record.shopMode ?? 'off';
  if (!SHOP_CHAT_MODES.includes(shopMode as ShopChatMode)) {
    throw new Error('参加店チャットの設定が不正です');
  }
  const shopChatPrice = normalizeShopChatPrice(record.shopChatPrice);
  if (shopMode === 'paid' && shopChatPrice === null) {
    throw new Error('有料チャットの金額を入力してください');
  }
  return {
    enabled: bool(record.enabled, 'チャットのオンオフ'),
    displaySite: bool(record.displaySite, '特設サイト表示'),
    displayApp: bool(record.displayApp, 'アプリ表示'),
    inquiryEnabled: bool(record.inquiryEnabled, '問い合わせチャット'),
    openEnabled: bool(record.openEnabled, 'オープンチャット'),
    shopMode: shopMode as ShopChatMode,
    shopChatPrice,
    shopOpenEnabled: bool(record.shopOpenEnabled, '参加店オープンチャット'),
    organizerShopEnabled: bool(
      record.organizerShopEnabled,
      '参加店とのチャット',
    ),
    aiAutoReply: bool(record.aiAutoReply, 'AI自動返信'),
    organizerComment: normalizeOrganizerComment(record.organizerComment),
    organizerIconUrl: normalizeOrganizerIconUrl(record.organizerIconUrl),
  };
}

/** 読み取り用: チャット設定。壊れた値は既定（オフ側）に倒す。 */
export function parseSiteChatSettings(value: unknown): SiteChatSettings {
  const record = asRecord(value);
  if (!record) return emptySiteChatSettings();
  const shopMode = SHOP_CHAT_MODES.includes(record.shopMode as ShopChatMode)
    ? (record.shopMode as ShopChatMode)
    : 'off';
  return {
    enabled: record.enabled === true,
    displaySite: record.displaySite === true,
    displayApp: record.displayApp === true,
    inquiryEnabled: record.inquiryEnabled === true,
    openEnabled: record.openEnabled === true,
    shopMode,
    shopChatPrice: parseShopChatPrice(record.shopChatPrice),
    shopOpenEnabled: record.shopOpenEnabled === true,
    organizerShopEnabled: record.organizerShopEnabled === true,
    aiAutoReply: record.aiAutoReply === true,
    organizerComment: parseOrganizerComment(record.organizerComment),
    organizerIconUrl: parseOrganizerIconUrl(record.organizerIconUrl),
  };
}

/** 機能（相手ペア・ルーム）のどれかがオンかどうか。 */
export function chatAnyFunctionOn(chat: SiteChatSettings): boolean {
  return (
    chat.inquiryEnabled ||
    chat.openEnabled ||
    chat.shopMode !== 'off' ||
    chat.shopOpenEnabled ||
    chat.organizerShopEnabled
  );
}

/** 特設サイトにチャットの入口を出せる状態か（マスター＋表示＋機能）。 */
export function siteChatVisible(chat: SiteChatSettings): boolean {
  return chat.enabled && chat.displaySite && chatAnyFunctionOn(chat);
}

/** 参加者アプリにチャットボタンを出せる状態か（マスター＋表示＋機能）。 */
export function appChatVisible(chat: SiteChatSettings): boolean {
  return chat.enabled && chat.displayApp && chatAnyFunctionOn(chat);
}

/** ヒーロー画像の保存先パス（レビュー写真・店舗写真と同じ配置）。 */
export function siteImageStoragePath(eventId: string, fileName: string): string {
  return `events/${eventId}/site-images/${fileName}`;
}
