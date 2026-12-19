// app/api/portal/home/route.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolvePortalMember: vi.fn(),
  getPortalProfile: vi.fn(),
  listPortalEventIds: vi.fn(),
  buildPortalTile: vi.fn(),
  listThreadsForMember: vi.fn(),
  listMemberChatThreadsForMember: vi.fn(),
  buildMemberChatThreadView: vi.fn(),
  listPortalChatThreadsForMember: vi.fn(),
  listBlockedOtherMemberIds: vi.fn(),
}));

vi.mock('@/lib/portal', () => ({
  resolvePortalMember: mocks.resolvePortalMember,
  getPortalProfile: mocks.getPortalProfile,
  listPortalEventIds: mocks.listPortalEventIds,
  buildPortalTile: mocks.buildPortalTile,
}));

vi.mock('@/lib/event-chat-store', () => ({
  listThreadsForMember: mocks.listThreadsForMember,
}));

vi.mock('@/lib/member-chat-store', () => ({
  listMemberChatThreadsForMember: mocks.listMemberChatThreadsForMember,
}));

vi.mock('@/lib/member-chat-view', () => ({
  buildMemberChatThreadView: mocks.buildMemberChatThreadView,
}));

vi.mock('@/lib/portal-chat-archive', () => ({
  listPortalChatThreadsForMember: mocks.listPortalChatThreadsForMember,
}));

vi.mock('@/lib/member-friend-store', () => ({
  listBlockedOtherMemberIds: mocks.listBlockedOtherMemberIds,
}));

import { POST } from './route';

const MEMBER_ID = 'a'.repeat(64);

function request() {
  return new Request('https://example.com/api/portal/home', {
    method: 'POST',
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolvePortalMember.mockResolvedValue({ memberId: MEMBER_ID });
  mocks.getPortalProfile.mockResolvedValue({
    memberId: MEMBER_ID,
    name: '参加者',
    iconUrl: '',
    designId: 'simple',
    themeColor: null,
    mutedEventIds: [],
  });
  mocks.listPortalEventIds.mockResolvedValue(['event-1']);
  mocks.buildPortalTile.mockResolvedValue({
    eventId: 'event-1',
    name: '飯能神社',
    themeColor: null,
    url: '/e/event-1',
    unreadCount: 0,
    couponCount: 0,
    muted: false,
  });
  mocks.listThreadsForMember.mockResolvedValue([
    {
      id: 'live-1',
      pairType: 'member-organizer',
      lastMessageText: '新しい問い合わせ',
      lastMessageAt: '2027-01-05T10:00:00.000Z',
      unreadForMember: 2,
    },
  ]);
  mocks.listMemberChatThreadsForMember.mockResolvedValue([
    { id: 'member-1' },
  ]);
  mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set());
  mocks.buildMemberChatThreadView.mockResolvedValue({
    id: 'member-1',
    otherMemberId: 'b'.repeat(64),
    otherName: '友達',
    lastMessageText: 'またね',
    lastMessageAt: '2027-01-04T10:00:00.000Z',
    unread: 3,
    sharedEventIds: ['event-1'],
  });
  mocks.listPortalChatThreadsForMember.mockResolvedValue([
    {
      id: 'archived-1',
      eventId: 'event-old',
      eventName: '去年のプロジェクト',
      exhibitorName: '甘酒茶屋',
      lastMessageText: 'ありがとうございました',
      lastMessageAt: '2027-01-03T10:00:00.000Z',
      unreadForMember: 4,
    },
  ]);
});

describe('POST /api/portal/home', () => {
  it('aggregates live, member, and archived chats with unread totals', async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.chat.totalUnread).toBe(9);
    expect(body.chat.threads).toEqual([
      expect.objectContaining({
        id: 'live-1',
        kind: 'event',
        unread: 2,
        href: '/e/event-1/chat/live-1',
      }),
      expect.objectContaining({
        id: 'member-1',
        kind: 'member',
        title: '友達',
        unread: 3,
        href: '/e/event-1/chat/member/member-1',
      }),
      expect.objectContaining({
        id: 'archived-1',
        kind: 'archived',
        title: '甘酒茶屋',
        unread: 4,
        href: '/portal/chat/archived-1',
      }),
    ]);
  });

  it('ブロック関係の相手との参加者同士スレッドはポータルホームに出さない', async () => {
    mocks.listBlockedOtherMemberIds.mockResolvedValue(
      new Set(['b'.repeat(64)]),
    );

    const response = await POST(request());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(
      body.chat.threads.map((thread: { id: string }) => thread.id),
    ).toEqual(['live-1', 'archived-1']);
    // 未読合計にも数えない（2 + 4）
    expect(body.chat.totalUnread).toBe(6);
  });

  it('requires portal authentication', async () => {
    mocks.resolvePortalMember.mockResolvedValue(null);

    const response = await POST(request());

    expect(response.status).toBe(401);
    expect(mocks.listPortalEventIds).not.toHaveBeenCalled();
  });
});
