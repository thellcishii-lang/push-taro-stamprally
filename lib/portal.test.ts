import { describe, expect, it, vi } from 'vitest';

vi.mock('./firebase-admin', () => ({
  db: {},
  authAdmin: {},
}));

import {
  countUnreadNotices,
  parsePortalProfileInput,
  toPortalProfile,
} from './portal';

describe('parsePortalProfileInput', () => {
  it('正常な入力を通す', () => {
    const result = parsePortalProfileInput({
      name: ' 美里のお気に入り ',
      iconUrl: 'https://example.com/icon.png',
      designId: 'ocean',
      themeColor: '#2456a6',
    });
    expect(result).toEqual({
      ok: true,
      input: {
        name: '美里のお気に入り',
        iconUrl: 'https://example.com/icon.png',
        designId: 'ocean',
        themeColor: '#2456a6',
      },
    });
  });

  it('名前が空ならエラー', () => {
    expect(parsePortalProfileInput({ name: '  ' })).toEqual({
      ok: false,
      error: '名前を入力してください',
    });
    expect(parsePortalProfileInput(null)).toEqual({
      ok: false,
      error: '名前を入力してください',
    });
  });

  it('名前が31文字以上ならエラー', () => {
    const result = parsePortalProfileInput({ name: 'あ'.repeat(31) });
    expect(result.ok).toBe(false);
  });

  it('不正なデザインと色は既定に倒す', () => {
    const result = parsePortalProfileInput({
      name: 'x',
      designId: 'unknown',
      themeColor: 'red',
    });
    expect(result).toEqual({
      ok: true,
      input: { name: 'x', iconUrl: '', designId: 'simple', themeColor: null },
    });
  });
});

describe('toPortalProfile', () => {
  it('欠けた項目は既定値に倒す', () => {
    expect(toPortalProfile('m1', undefined)).toEqual({
      memberId: 'm1',
      name: '',
      iconUrl: '',
      designId: 'simple',
      themeColor: null,
      mutedEventIds: [],
    });
  });

  it('保存済みの値を読み、mutedEventIds の非文字列は捨てる', () => {
    const profile = toPortalProfile('m1', {
      name: '名前',
      iconUrl: 'https://example.com/i.png',
      designId: 'night',
      themeColor: '#123abc',
      mutedEventIds: ['e1', 42, 'e2'],
    });
    expect(profile.designId).toBe('night');
    expect(profile.themeColor).toBe('#123abc');
    expect(profile.mutedEventIds).toEqual(['e1', 'e2']);
  });
});

describe('countUnreadNotices', () => {
  const notices = [
    { sentAt: '2026-11-20T10:00:00.000Z' },
    { sentAt: '2026-11-25T10:00:00.000Z' },
    { sentAt: null },
  ];

  it('最終確認が無ければ全件が未読', () => {
    expect(countUnreadNotices(notices, null)).toBe(3);
  });

  it('最終確認より後のものだけ数える', () => {
    expect(countUnreadNotices(notices, '2026-11-22T00:00:00.000Z')).toBe(1);
    expect(countUnreadNotices(notices, '2026-11-25T10:00:00.000Z')).toBe(0);
  });
});
