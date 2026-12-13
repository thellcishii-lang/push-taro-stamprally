// lib/event-advertiser.test.ts
// 広告主ページ（pageStyle・紹介内容）の読み取りと保存検証。
import { describe, expect, it } from 'vitest';
import {
  emptyAdvertiserPage,
  parseAdvertiserPage,
  parseAdvertiserPageStyle,
  validateAdvertiserPageInput,
} from './event-advertiser';

describe('parseAdvertiserPageStyle', () => {
  it("'lp' のみ LP風、それ以外はベーシックに倒す", () => {
    expect(parseAdvertiserPageStyle('lp')).toBe('lp');
    expect(parseAdvertiserPageStyle('basic')).toBe('basic');
    expect(parseAdvertiserPageStyle(undefined)).toBe('basic');
    expect(parseAdvertiserPageStyle('LP')).toBe('basic');
  });
});

describe('parseAdvertiserPage', () => {
  it('未設定・不正値は空ページに倒す', () => {
    expect(parseAdvertiserPage(undefined)).toEqual(emptyAdvertiserPage());
    expect(parseAdvertiserPage(null)).toEqual(emptyAdvertiserPage());
    expect(parseAdvertiserPage('x')).toEqual(emptyAdvertiserPage());
  });

  it('https でない画像・リンクは落とし、説明は上限で切る', () => {
    const page = parseAdvertiserPage({
      description: 'a'.repeat(1500),
      imageUrl: 'http://example.com/a.jpg',
      linkUrl: 'https://example.com',
    });
    expect(page.description).toHaveLength(1000);
    expect(page.imageUrl).toBeNull();
    expect(page.linkUrl).toBe('https://example.com');
  });
});

describe('validateAdvertiserPageInput', () => {
  it('正常系: trim して pageStyle と一緒に返す', () => {
    expect(
      validateAdvertiserPageInput({
        description: '  紹介文  ',
        imageUrl: 'https://example.com/a.jpg',
        linkUrl: '',
        pageStyle: 'lp',
      }),
    ).toEqual({
      ok: true,
      value: {
        description: '紹介文',
        imageUrl: 'https://example.com/a.jpg',
        linkUrl: null,
      },
      pageStyle: 'lp',
    });
  });

  it('pageStyle 未指定はベーシック', () => {
    const result = validateAdvertiserPageInput({ description: 'x' });
    expect(result.ok && result.pageStyle).toBe('basic');
  });

  it('不正な pageStyle・http リンク・長すぎる説明はエラー', () => {
    expect(
      validateAdvertiserPageInput({ pageStyle: 'fancy' }).ok,
    ).toBe(false);
    expect(
      validateAdvertiserPageInput({ linkUrl: 'http://example.com' }).ok,
    ).toBe(false);
    expect(
      validateAdvertiserPageInput({ description: 'a'.repeat(1001) }).ok,
    ).toBe(false);
    expect(validateAdvertiserPageInput(null).ok).toBe(false);
  });
});
