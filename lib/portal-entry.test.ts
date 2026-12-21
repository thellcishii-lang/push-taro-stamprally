// lib/portal-entry.test.ts
// 共通ポータルからの入口判定（トークンの取り出しと URL からの除去）。
import { describe, expect, it } from 'vitest';
import { parsePortalEntry, stripPortalEntryParams } from './portal-entry';

describe('parsePortalEntry', () => {
  it('from=portal とトークンがあればポータル由来でトークンを返す', () => {
    expect(parsePortalEntry('?from=portal&portal_handoff=test-token')).toEqual({
      fromPortal: true,
      token: 'test-token',
    });
  });

  it('トークンだけでもポータル由来になる', () => {
    expect(parsePortalEntry('?portal_handoff=abc')).toEqual({
      fromPortal: true,
      token: 'abc',
    });
  });

  it('from=portal だけでもポータル由来（トークン無し）', () => {
    expect(parsePortalEntry('?from=portal')).toEqual({
      fromPortal: true,
      token: null,
    });
  });

  it('直接開いた場合はポータル由来でない', () => {
    expect(parsePortalEntry('')).toEqual({ fromPortal: false, token: null });
    expect(parsePortalEntry('?stamp=xyz')).toEqual({
      fromPortal: false,
      token: null,
    });
  });
});

describe('stripPortalEntryParams', () => {
  it('トークンと from を消し、他のパラメータは残す', () => {
    expect(
      stripPortalEntryParams('?from=portal&portal_handoff=t&stamp=xyz'),
    ).toBe('?stamp=xyz');
    expect(stripPortalEntryParams('?from=portal&portal_handoff=t')).toBe('');
  });
});
