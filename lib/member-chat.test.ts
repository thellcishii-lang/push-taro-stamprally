// lib/member-chat.test.ts
// 参加者同士チャットの土台の純粋関数テスト:
// - 身元の解決（memberId → identityKey は同値で解決する）
// - つながりの規則（参加ラリーの重なり）
// - ペアのスレッド ID（どちらからでも同じ・決定的）
// - スレッド／発言／保持控えの読み取り変換
import { describe, expect, it } from 'vitest';
import {
  memberPairThreadId,
  memberThreadUnread,
  membersConnected,
  otherMemberId,
  parseMemberChatMessage,
  parseMemberChatThread,
  parsePortalChatThread,
  resolveChatIdentity,
  sharedEventIds,
  sortedMemberPair,
} from './member-chat';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

describe('resolveChatIdentity（身元の解決）', () => {
  it('memberId から当事者を解決し、identityKey は同値になる', () => {
    expect(resolveChatIdentity(A)).toEqual({
      memberId: A,
      identityKey: A,
    });
  });

  it('空・不正な値は解決できない', () => {
    expect(resolveChatIdentity('')).toBeNull();
    expect(resolveChatIdentity(null)).toBeNull();
    expect(resolveChatIdentity(undefined)).toBeNull();
    expect(resolveChatIdentity(123)).toBeNull();
    expect(resolveChatIdentity('x'.repeat(129))).toBeNull();
  });
});

describe('つながりの規則（参加ラリーの重なり）', () => {
  it('重なりを重複なし・辞書順で返す', () => {
    expect(sharedEventIds(['e2', 'e1', 'e2'], ['e3', 'e2', 'e1'])).toEqual([
      'e1',
      'e2',
    ]);
  });

  it('重なりが無ければ空で、つながっていない', () => {
    expect(sharedEventIds(['e1'], ['e2'])).toEqual([]);
    expect(membersConnected(['e1'], ['e2'])).toBe(false);
    expect(membersConnected(['e1'], ['e1'])).toBe(true);
    expect(membersConnected([], ['e1'])).toBe(false);
  });
});

describe('memberPairThreadId（ペアのスレッド ID）', () => {
  it('どちらから作っても同じ ID になる', () => {
    expect(memberPairThreadId(A, B)).toBe(memberPairThreadId(B, A));
    expect(memberPairThreadId(A, B)).toBe(`${A}__${B}`);
  });

  it('自分自身とのペアは作れない', () => {
    expect(() => memberPairThreadId(A, A)).toThrow();
    expect(() => sortedMemberPair(A, A)).toThrow();
  });

  it('不正なキーは作れない', () => {
    expect(() => memberPairThreadId('', B)).toThrow();
    expect(() => memberPairThreadId(A, '')).toThrow();
  });

  it('sortedMemberPair は辞書順に並べる', () => {
    expect(sortedMemberPair(B, A)).toEqual([A, B]);
  });
});

describe('parseMemberChatThread', () => {
  const base = {
    memberIds: [B, A],
    names: { [A]: 'ポータル名' },
    sharedEventIds: ['e1'],
    lastMessageText: 'こんにちは',
    lastSenderMemberId: A,
    lastMessageAt: '2027-01-01T10:00:00.000Z',
    unreadByMember: { [B]: 2 },
    createdAt: '2027-01-01T09:00:00.000Z',
    updatedAt: '2027-01-01T10:00:00.000Z',
  };

  it('memberIds は辞書順に寄せ、未読・相手が引ける', () => {
    const thread = parseMemberChatThread('t1', base);
    expect(thread?.memberIds).toEqual([A, B]);
    expect(otherMemberId(thread!, A)).toBe(B);
    expect(otherMemberId(thread!, B)).toBe(A);
    expect(otherMemberId(thread!, 'c'.repeat(64))).toBeNull();
    expect(memberThreadUnread(thread!, B)).toBe(2);
    expect(memberThreadUnread(thread!, A)).toBe(0);
  });

  it('ペアとして壊れたデータは null', () => {
    expect(parseMemberChatThread('t1', null)).toBeNull();
    expect(parseMemberChatThread('t1', { memberIds: [A] })).toBeNull();
    expect(parseMemberChatThread('t1', { memberIds: [A, A] })).toBeNull();
    expect(parseMemberChatThread('t1', { memberIds: 'x' })).toBeNull();
  });
});

describe('parseMemberChatMessage', () => {
  it('発言を変換する（翻訳つき）', () => {
    const message = parseMemberChatMessage('m1', {
      senderMemberId: A,
      text: ' あけましておめでとう ',
      imageUrl: null,
      translations: { ja: 'あけましておめでとう', en: 'Happy New Year' },
      createdAt: '2027-01-01T10:00:00.000Z',
    });
    expect(message?.senderMemberId).toBe(A);
    expect(message?.text).toBe('あけましておめでとう');
    expect(message?.translations.en).toBe('Happy New Year');
  });

  it('本文も画像も無い発言・送信者不明は null', () => {
    expect(
      parseMemberChatMessage('m1', { senderMemberId: A, text: '' }),
    ).toBeNull();
    expect(
      parseMemberChatMessage('m1', { senderMemberId: '', text: 'x' }),
    ).toBeNull();
  });

  it('画像だけの発言は通る', () => {
    const message = parseMemberChatMessage('m1', {
      senderMemberId: A,
      text: '',
      imageUrl: 'https://example.com/a.jpg',
    });
    expect(message?.imageUrl).toBe('https://example.com/a.jpg');
  });
});

describe('parsePortalChatThread（終了時の保持控え）', () => {
  const base = {
    memberId: A,
    memberName: '参加者',
    pairType: 'member-exhibitor',
    exhibitorId: 'shop-1',
    exhibitorName: '甘酒茶屋',
    eventId: 'ev-1',
    eventName: '飯能神社',
    lastMessageText: 'ありがとうございました',
    lastSender: 'exhibitor',
    lastMessageAt: '2027-01-03T10:00:00.000Z',
    unreadForMember: 1,
    archivedAt: '2027-01-31T15:00:00.000Z',
    createdAt: '2027-01-01T09:00:00.000Z',
    updatedAt: '2027-01-03T10:00:00.000Z',
  };

  it('控えを変換する', () => {
    const thread = parsePortalChatThread('t1', base);
    expect(thread?.memberId).toBe(A);
    expect(thread?.exhibitorName).toBe('甘酒茶屋');
    expect(thread?.eventName).toBe('飯能神社');
    expect(thread?.unreadForMember).toBe(1);
  });

  it('参加者が当事者でないもの・壊れたものは null', () => {
    expect(
      parsePortalChatThread('t1', { ...base, pairType: 'exhibitor-organizer' }),
    ).toBeNull();
    expect(parsePortalChatThread('t1', { ...base, memberId: '' })).toBeNull();
    expect(parsePortalChatThread('t1', { ...base, eventId: '' })).toBeNull();
    expect(parsePortalChatThread('t1', null)).toBeNull();
  });
});
