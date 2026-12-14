// lib/organizer-inbox.test.ts
// 主催者受信箱の行モデル（個人別表示・並び・未読）のテスト。
import { describe, expect, it } from 'vitest';
import {
  buildOrganizerInboxRows,
  memberIdSuffix,
  organizerThreadTitle,
  type OrganizerInboxThread,
} from './organizer-inbox';

const LABELS = { visitor: '参加者', shop: '参加店' };

function thread(
  overrides: Partial<OrganizerInboxThread>,
): OrganizerInboxThread {
  return {
    id: 't1',
    pairType: 'member-organizer',
    memberId: 'member-aaaa1111',
    memberName: '',
    exhibitorId: null,
    exhibitorName: null,
    status: 'open',
    lastMessageText: '',
    lastMessageAt: '',
    unread: 0,
    ...overrides,
  };
}

describe('memberIdSuffix', () => {
  it('末尾4文字の英数字を大文字で返す', () => {
    expect(memberIdSuffix('member-abcd1234')).toBe('1234');
    expect(memberIdSuffix('xyz-9f8e')).toBe('9F8E');
  });

  it('null や空では空文字', () => {
    expect(memberIdSuffix(null)).toBe('');
    expect(memberIdSuffix('')).toBe('');
  });
});

describe('organizerThreadTitle', () => {
  it('表示名がある参加者はその名前', () => {
    expect(
      organizerThreadTitle(thread({ memberName: '長生き' }), LABELS),
    ).toBe('長生き');
  });

  it('表示名が無い参加者は「参加者 #末尾4桁」で個人を区別する', () => {
    const a = organizerThreadTitle(
      thread({ memberId: 'member-aaaa1111' }),
      LABELS,
    );
    const b = organizerThreadTitle(
      thread({ memberId: 'member-bbbb2222' }),
      LABELS,
    );
    expect(a).toBe('参加者 #1111');
    expect(b).toBe('参加者 #2222');
    expect(a).not.toBe(b);
  });

  it('参加店は店名、店名が無ければ汎用表示', () => {
    expect(
      organizerThreadTitle(
        thread({
          pairType: 'exhibitor-organizer',
          memberId: null,
          exhibitorId: 'shop1',
          exhibitorName: 'test 屋台',
        }),
        LABELS,
      ),
    ).toBe('test 屋台');
    expect(
      organizerThreadTitle(
        thread({
          pairType: 'exhibitor-organizer',
          memberId: null,
          exhibitorId: 'shop1',
          exhibitorName: '',
        }),
        LABELS,
      ),
    ).toBe('参加店');
  });
});

describe('buildOrganizerInboxRows', () => {
  it('参加者・参加店を個人別の行にし、新しい発言順に並べる', () => {
    const rows = buildOrganizerInboxRows(
      [
        thread({
          id: 'old-visitor',
          memberId: 'member-aaaa1111',
          lastMessageText: '昨日の質問',
          lastMessageAt: '2026-12-05T10:00:00.000Z',
          unread: 2,
        }),
        thread({
          id: 'shop',
          pairType: 'exhibitor-organizer',
          memberId: null,
          exhibitorId: 'shop1',
          exhibitorName: 'test 屋台',
          lastMessageText: '明日の件',
          lastMessageAt: '2026-12-06T09:00:00.000Z',
        }),
        thread({
          id: 'new-visitor',
          memberId: 'member-bbbb2222',
          memberName: 'カエル',
          lastMessageText: 'ありがとうございます',
          lastMessageAt: '2026-12-06T11:30:00.000Z',
          unread: 1,
        }),
      ],
      LABELS,
    );
    expect(rows.map((r) => r.id)).toEqual(['new-visitor', 'shop', 'old-visitor']);
    expect(rows.map((r) => r.title)).toEqual([
      'カエル',
      'test 屋台',
      '参加者 #1111',
    ]);
    expect(rows.map((r) => r.kind)).toEqual(['visitor', 'shop', 'visitor']);
    expect(rows[0].unread).toBe(1);
    expect(rows[2].unread).toBe(2);
    expect(rows[2].preview).toBe('昨日の質問');
  });

  it('時刻が無い行は後ろに、同点は入力順を保つ', () => {
    const rows = buildOrganizerInboxRows(
      [
        thread({ id: 'no-time-1' }),
        thread({
          id: 'timed',
          lastMessageAt: '2026-12-06T00:00:00.000Z',
        }),
        thread({ id: 'no-time-2' }),
      ],
      LABELS,
    );
    expect(rows.map((r) => r.id)).toEqual(['timed', 'no-time-1', 'no-time-2']);
  });

  it('終了したスレッドは closed になる', () => {
    const rows = buildOrganizerInboxRows(
      [thread({ id: 'c', status: 'closed' })],
      LABELS,
    );
    expect(rows[0].closed).toBe(true);
  });

  it('入力配列を変更しない', () => {
    const input = [
      thread({ id: 'a', lastMessageAt: '2026-12-05T00:00:00.000Z' }),
      thread({ id: 'b', lastMessageAt: '2026-12-06T00:00:00.000Z' }),
    ];
    buildOrganizerInboxRows(input, LABELS);
    expect(input.map((t) => t.id)).toEqual(['a', 'b']);
  });
});
