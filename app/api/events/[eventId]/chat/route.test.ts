// app/api/events/[eventId]/chat/route.test.ts
// チャット概要: ブロック関係の相手はプレビュー・友達・1対1・未読の
// いずれにも出さない。ブロック判定は端末認証キー空間で行う
// （プロジェクト側の本人キーと端末キーが違う場合も端末キーで引く）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const DEVICE_A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
// SMS 契約プロジェクトの本人キー（電話番号ハッシュ相当）
const EVENT_KEY_A = 'phone-hash-a';

const mocks = vi.hoisted(() => ({
  memberIdFromRequest: vi.fn(),
  deviceMemberIdFromRequest: vi.fn(),
  getEvent: vi.fn(),
  listExhibitors: vi.fn(),
  listPublicShops: vi.fn(),
  listThreadsForMember: vi.fn(),
  listOpenChatMessages: vi.fn(),
  getExhibitorChatActive: vi.fn(),
  getChatProfileIconUrl: vi.fn(),
  listMemberChatThreadsForMember: vi.fn(),
  buildMemberChatThreadView: vi.fn(),
  listBlockedOtherMemberIds: vi.fn(),
  listMemberFriendBlocks: vi.fn(),
  listMemberFriendships: vi.fn(),
  ensureMemberFriendSettings: vi.fn(),
  getMemberFriendSettings: vi.fn(),
  buildMemberFriendView: vi.fn(),
  buildMemberFriendBlockView: vi.fn(),
  subscriberGet: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({
  db: {
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: () => ({ get: mocks.subscriberGet }),
        }),
      }),
    }),
  },
}));
vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
  deviceMemberIdFromRequest: mocks.deviceMemberIdFromRequest,
}));
vi.mock('@/lib/event-store', () => ({ getEvent: mocks.getEvent }));
vi.mock('@/lib/event-coupon', () => ({
  listExhibitors: mocks.listExhibitors,
}));
vi.mock('@/lib/event-shop', () => ({
  listPublicShops: mocks.listPublicShops,
}));
vi.mock('@/lib/event-site', () => ({ appChatVisible: () => true }));
vi.mock('@/lib/event-chat', () => ({
  SITE_OPEN_ROOM_ID: 'site',
  shopChatAvailable: () => true,
  shopOpenChatAvailable: () => true,
}));
vi.mock('@/lib/event-chat-store', () => ({
  getChatProfileIconUrl: mocks.getChatProfileIconUrl,
  getExhibitorChatActive: mocks.getExhibitorChatActive,
  listOpenChatMessages: mocks.listOpenChatMessages,
  listThreadsForMember: mocks.listThreadsForMember,
}));
vi.mock('@/lib/member-chat', () => ({
  resolveChatIdentity: (memberId: unknown) =>
    typeof memberId === 'string' && memberId
      ? { memberId, identityKey: memberId }
      : null,
}));
vi.mock('@/lib/member-chat-store', () => ({
  listMemberChatThreadsForMember: mocks.listMemberChatThreadsForMember,
}));
vi.mock('@/lib/member-chat-view', () => ({
  buildMemberChatThreadView: mocks.buildMemberChatThreadView,
}));
vi.mock('@/lib/member-friend-store', () => ({
  ensureMemberFriendSettings: mocks.ensureMemberFriendSettings,
  getMemberFriendSettings: mocks.getMemberFriendSettings,
  listBlockedOtherMemberIds: mocks.listBlockedOtherMemberIds,
  listMemberFriendBlocks: mocks.listMemberFriendBlocks,
  listMemberFriendships: mocks.listMemberFriendships,
}));
vi.mock('@/lib/member-friend-view', () => ({
  buildMemberFriendBlockView: mocks.buildMemberFriendBlockView,
  buildMemberFriendView: mocks.buildMemberFriendView,
}));
vi.mock('@/lib/member-display-name', () => ({
  resolveMemberDisplayNames: async () => new Map<string, string>(),
}));

import { GET } from './route';

const params = { params: Promise.resolve({ eventId: 'event-1' }) };

function request() {
  return new Request('http://localhost/api/events/event-1/chat');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.memberIdFromRequest.mockResolvedValue({ memberId: EVENT_KEY_A });
  mocks.deviceMemberIdFromRequest.mockResolvedValue({
    memberId: DEVICE_A,
  });
  mocks.getEvent.mockResolvedValue({
    id: 'event-1',
    chat: {
      enabled: true,
      inquiryEnabled: true,
      openEnabled: true,
      shopMode: 'free',
      shopOpenEnabled: true,
      organizerComment: '',
      organizerIconUrl: null,
    },
  });
  mocks.listThreadsForMember.mockResolvedValue([]);
  mocks.listExhibitors.mockResolvedValue([
    { id: 'shop-1', kind: 'shop', name: '甘酒茶屋', chatComment: '', chatIconUrl: null },
  ]);
  mocks.listPublicShops.mockResolvedValue([
    {
      exhibitorId: 'shop-1',
      profile: { displayName: '甘酒茶屋' },
    },
  ]);
  mocks.getExhibitorChatActive.mockResolvedValue(false);
  // 最新発言はブロック相手 B、その次が C
  mocks.listOpenChatMessages.mockResolvedValue([
    { memberId: B, text: 'Bの発言', createdAt: '2027-01-01T02:00:00.000Z' },
    { memberId: C, text: 'Cの発言', createdAt: '2027-01-01T01:00:00.000Z' },
  ]);
  mocks.subscriberGet.mockResolvedValue({ exists: true });
  mocks.getChatProfileIconUrl.mockResolvedValue(null);
  mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set([B]));
  mocks.listMemberChatThreadsForMember.mockResolvedValue([
    { id: 'thread-b' },
    { id: 'thread-c' },
  ]);
  mocks.buildMemberChatThreadView.mockImplementation(
    async (thread: { id: string }) =>
      thread.id === 'thread-b'
        ? { id: 'thread-b', otherMemberId: B, unread: 5 }
        : { id: 'thread-c', otherMemberId: C, unread: 2 },
  );
  mocks.ensureMemberFriendSettings.mockResolvedValue({
    acceptRequests: true,
    friendCode: 'code-12345678901234567890',
  });
  mocks.getMemberFriendSettings.mockResolvedValue({
    acceptRequests: false,
    friendCode: '',
  });
  mocks.listMemberFriendships.mockResolvedValue([
    { id: 'friendship-b' },
    { id: 'friendship-c' },
  ]);
  mocks.buildMemberFriendView.mockImplementation(
    async (friendship: { id: string }) =>
      friendship.id === 'friendship-b'
        ? { otherMemberId: B, status: 'accepted', outgoing: false }
        : { otherMemberId: C, status: 'accepted', outgoing: false },
  );
  mocks.listMemberFriendBlocks.mockResolvedValue([{ id: 'block-b' }]);
  mocks.buildMemberFriendBlockView.mockResolvedValue({
    otherMemberId: B,
    otherName: 'Bさん',
    otherIconUrl: null,
    updatedAt: '2027-01-01T00:00:00.000Z',
  });
});

describe('GET /api/events/[eventId]/chat', () => {
  it('ブロック判定はプロジェクト側キーではなく端末キーで行う', async () => {
    const response = await GET(request(), params);
    expect(response.status).toBe(200);
    expect(mocks.listBlockedOtherMemberIds).toHaveBeenCalledWith(DEVICE_A);
    expect(mocks.listMemberChatThreadsForMember).toHaveBeenCalledWith(
      DEVICE_A,
    );
  });

  it('ブロック相手はプレビュー・1対1・友達・未読に出さない', async () => {
    const response = await GET(request(), params);
    const data = await response.json();

    // 全体ルームと参加店ルームのプレビューは B を飛ばして C
    expect(data.siteRoom.lastMessageText).toBe('Cの発言');
    expect(data.shops[0].openLastMessageText).toBe('Cの発言');
    // 1対1は C だけ、未読は C の分だけ
    expect(
      data.memberThreads.map((t: { otherMemberId: string }) => t.otherMemberId),
    ).toEqual([C]);
    expect(data.totalUnread).toBe(2);
    // 友達一覧にも B は出ない
    expect(
      data.friends.map((f: { otherMemberId: string }) => f.otherMemberId),
    ).toEqual([C]);
    // 自分がブロックした相手はブロック一覧に出る
    expect(data.blockedMembers).toHaveLength(1);
    expect(data.blockedMembers[0].otherMemberId).toBe(B);
  });

  it('端末キーが引けないときはブロック除外なしで返す', async () => {
    mocks.deviceMemberIdFromRequest.mockResolvedValue({
      error: new Response(null, { status: 401 }),
    });
    const response = await GET(request(), params);
    const data = await response.json();
    expect(mocks.listBlockedOtherMemberIds).not.toHaveBeenCalled();
    expect(data.siteRoom.lastMessageText).toBe('Bの発言');
    expect(data.memberThreads).toEqual([]);
    expect(data.blockedMembers).toEqual([]);
  });
});
