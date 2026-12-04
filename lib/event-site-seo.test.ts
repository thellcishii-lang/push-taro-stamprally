// lib/event-site-seo.test.ts
// 特設サイトの SEO 設定の純粋ロジック: 保存時検証（上限・空は null）、
// 読み取り（不正値は null・上限で切り）、/public 向けの組み立て、
// 自動生成文面（実データから決定的に作る）を検証する。
import { describe, expect, it } from 'vitest';
import {
  MAX_SEO_DESCRIPTION_LENGTH,
  MAX_SEO_KEYWORDS_LENGTH,
  MAX_SEO_TITLE_LENGTH,
  buildDefaultSiteSeo,
  buildSiteSeo,
  normalizeSeoDescription,
  normalizeSeoKeywords,
  normalizeSeoTitle,
  parseSeoDescription,
  parseSeoKeywords,
  parseSeoTitle,
} from './event-site-seo';

describe('normalize（保存時検証）', () => {
  it('前後の空白を落として保存する', () => {
    expect(normalizeSeoTitle('  独自タイトル  ')).toBe('独自タイトル');
    expect(normalizeSeoDescription(' 説明文 ')).toBe('説明文');
    expect(normalizeSeoKeywords(' a,b ')).toBe('a,b');
  });

  it('未指定・null・空文字は null（自動生成に戻す）', () => {
    expect(normalizeSeoTitle(undefined)).toBeNull();
    expect(normalizeSeoTitle(null)).toBeNull();
    expect(normalizeSeoTitle('   ')).toBeNull();
    expect(normalizeSeoDescription(null)).toBeNull();
    expect(normalizeSeoKeywords('')).toBeNull();
  });

  it('文字列でない値はエラー', () => {
    expect(() => normalizeSeoTitle(123)).toThrow('形式が不正');
    expect(() => normalizeSeoDescription({})).toThrow('形式が不正');
    expect(() => normalizeSeoKeywords(['a'])).toThrow('形式が不正');
  });

  it('上限を超えるとエラー（上限ちょうどは通る）', () => {
    expect(normalizeSeoTitle('あ'.repeat(MAX_SEO_TITLE_LENGTH))).toBe(
      'あ'.repeat(MAX_SEO_TITLE_LENGTH),
    );
    expect(() => normalizeSeoTitle('あ'.repeat(MAX_SEO_TITLE_LENGTH + 1))).toThrow(
      `${MAX_SEO_TITLE_LENGTH}文字まで`,
    );
    expect(() =>
      normalizeSeoDescription('あ'.repeat(MAX_SEO_DESCRIPTION_LENGTH + 1)),
    ).toThrow(`${MAX_SEO_DESCRIPTION_LENGTH}文字まで`);
    expect(() =>
      normalizeSeoKeywords('あ'.repeat(MAX_SEO_KEYWORDS_LENGTH + 1)),
    ).toThrow(`${MAX_SEO_KEYWORDS_LENGTH}文字まで`);
  });
});

describe('parse（読み取り）', () => {
  it('文字列でない・空は null に倒す', () => {
    expect(parseSeoTitle(undefined)).toBeNull();
    expect(parseSeoTitle(42)).toBeNull();
    expect(parseSeoTitle('  ')).toBeNull();
    expect(parseSeoDescription(null)).toBeNull();
    expect(parseSeoKeywords({})).toBeNull();
  });

  it('上限を超える保存値は切り取って返す', () => {
    expect(parseSeoTitle('あ'.repeat(100))).toHaveLength(MAX_SEO_TITLE_LENGTH);
    expect(parseSeoDescription('あ'.repeat(300))).toHaveLength(
      MAX_SEO_DESCRIPTION_LENGTH,
    );
    expect(parseSeoKeywords('あ'.repeat(300))).toHaveLength(
      MAX_SEO_KEYWORDS_LENGTH,
    );
  });
});

describe('buildSiteSeo（/public 向け）', () => {
  it('保存値をそのまま返し、null は null のまま（自動生成の印）', () => {
    expect(
      buildSiteSeo({
        siteSeoTitle: '独自タイトル',
        siteSeoDescription: null,
        siteSeoKeywords: null,
      }),
    ).toEqual({
      title: '独自タイトル',
      description: null,
      keywords: null,
    });
  });
});

describe('buildDefaultSiteSeo（自動生成）', () => {
  it('プロジェクト名からタイトルとキーワードを作る', () => {
    const seo = buildDefaultSiteSeo({
      name: '森里村ウォーキングラリー',
      siteDescription: '',
      gourmetDefinition: '',
    });
    expect(seo.title).toBe('森里村ウォーキングラリー｜スタンプラリー特設サイト');
    expect(seo.description).toContain('森里村ウォーキングラリー');
    expect(seo.description).toContain('スタンプを集める');
    expect(seo.description).not.toContain('ご当地グルメ');
    expect(seo.keywords).toBe(
      '森里村ウォーキングラリー,スタンプラリー,ウォーキング,クーポン,特典',
    );
  });

  it('紹介文があれば説明文に使う', () => {
    const seo = buildDefaultSiteSeo({
      name: 'テストカレー',
      siteDescription: '地元のお店をめぐるカレーのラリーです',
      gourmetDefinition: '',
    });
    expect(seo.description).toBe('地元のお店をめぐるカレーのラリーです');
  });

  it('ご当地グルメの定義があれば、説明文とキーワードにグルメを足す', () => {
    const seo = buildDefaultSiteSeo({
      name: 'テストカレー',
      siteDescription: '',
      gourmetDefinition: '地元産の野菜を使ったもの',
    });
    expect(seo.description).toContain('ご当地グルメも楽しめます');
    expect(seo.keywords).toContain('ご当地グルメ');
  });

  it('長い名前・紹介文でも上限に収まる', () => {
    const seo = buildDefaultSiteSeo({
      name: 'あ'.repeat(100),
      siteDescription: 'い'.repeat(300),
      gourmetDefinition: '',
    });
    expect(seo.title.length).toBeLessThanOrEqual(MAX_SEO_TITLE_LENGTH);
    expect(seo.description.length).toBeLessThanOrEqual(
      MAX_SEO_DESCRIPTION_LENGTH,
    );
    expect(seo.keywords.length).toBeLessThanOrEqual(MAX_SEO_KEYWORDS_LENGTH);
    // キーワードは単語の途中で切れない
    expect(seo.keywords.endsWith(',')).toBe(false);
  });

  it('決定的である（同じ入力からは同じ文面）', () => {
    const source = {
      name: '森里村ウォーキングラリー',
      siteDescription: '',
      gourmetDefinition: '定義',
    };
    expect(buildDefaultSiteSeo(source)).toEqual(buildDefaultSiteSeo(source));
  });
});
