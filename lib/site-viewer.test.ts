import { describe, expect, it } from 'vitest';
import {
  parseEmbedMarker,
  specialSiteUrl,
  withEmbedMarker,
} from './site-viewer';

describe('specialSiteUrl', () => {
  it('本家の特設サイト URL を返す', () => {
    expect(specialSiteUrl('S4G1nGh3lnmlgJEPC3W2')).toBe(
      'https://push-taro.com/stamprally/site/S4G1nGh3lnmlgJEPC3W2',
    );
  });
});

describe('withEmbedMarker（埋め込みマーカー付け）', () => {
  it('クエリの無い URL には ?embed=1 を付ける', () => {
    expect(withEmbedMarker('/e/ev1/exhibitor/chat')).toBe(
      '/e/ev1/exhibitor/chat?embed=1',
    );
    expect(withEmbedMarker('https://push-taro.com/stamprally/site/ev1')).toBe(
      'https://push-taro.com/stamprally/site/ev1?embed=1',
    );
  });

  it('クエリのある URL には &embed=1 を足す', () => {
    expect(withEmbedMarker('/e/ev1/chat/sns?from=exhibitor')).toBe(
      '/e/ev1/chat/sns?from=exhibitor&embed=1',
    );
  });

  it('すでにマーカーがあれば二重に付けない', () => {
    expect(withEmbedMarker('/e/ev1/theme?embed=1')).toBe(
      '/e/ev1/theme?embed=1',
    );
  });

  it('フラグメント（#…）は末尾に残す', () => {
    expect(withEmbedMarker('/e/ev1/redeem#exhibitor-profile')).toBe(
      '/e/ev1/redeem?embed=1#exhibitor-profile',
    );
  });
});

describe('parseEmbedMarker（埋め込みマーカー検知）', () => {
  it('embed=1 があれば true', () => {
    expect(parseEmbedMarker('?embed=1')).toBe(true);
    expect(parseEmbedMarker('?from=exhibitor&embed=1')).toBe(true);
  });

  it('無ければ false（入口不明は通常表示）', () => {
    expect(parseEmbedMarker('')).toBe(false);
    expect(parseEmbedMarker('?from=exhibitor')).toBe(false);
    expect(parseEmbedMarker('?embed=0')).toBe(false);
    expect(parseEmbedMarker(null)).toBe(false);
    expect(parseEmbedMarker(undefined)).toBe(false);
  });
});
