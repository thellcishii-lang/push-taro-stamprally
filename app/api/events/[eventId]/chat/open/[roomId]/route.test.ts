// app/api/events/[eventId]/chat/open/[roomId]/route.test.ts
// オープンチャット取得: ブロック関係の相手の発言は出さない
// （どちらがブロックしていても互いに見えない）。
// スタンプラリー固有: ブロック判定は端末認証キー空間で行う
// （プロジェクト側の本人キーと端末キーが違う場合も端末キーで引く）。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySiteChatSettings } from '@/lib/event-site';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
// SMS 契約プロジェクトの本人キー（電話番号ハッシュ相当）。端末キーとは別物。
const EVENT_KEY_A = 'phone-hash-a';

const mocks = vi.hoisted(() => ({
  memberIdFromRequest: vi.fn(),
  deviceMemberIdFromRequest: vi.fn(),
  getEvent: vi.fn(),
  getExhibitor: vi.fn(),
  getExhibitorChatActive: vi.fn(),
  isChatShopListed: vi.fn(),
  listOpenChatMessages: vi.fn(),
  getMemberFriendStates: vi.fn(),
  getMemberFriendAcceptRequestsMap: vi.fn(),
  listBlockedOtherMemberIds: vi.fn(),
  resolveMemberDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
  deviceMemberIdFromRequest: mocks.deviceMemberIdFromRequest,
}));
vi.mock('@/lib/event-store', () => ({ getEvent: mocks.getEvent }));
vi.mock('@/lib/event-coupon', () => ({ getExhibitor: mocks.getExhibitor }));
vi.mock('@/lib/event-chat-store', () => ({
  consumeChatPostQuota: vi.fn(),
  getChatProfileIconUrl: vi.fn(),
  getExhibitorChatActive: mocks.getExhibitorChatActive,
  isChatShopListed: mocks.isChatShopListed,
  listOpenChatMessages: mocks.listOpenChatMessages,
  postOpenChatMessage: vi.fn(),
}));
vi.mock('@/lib/member-friend-store', () => ({
  getMemberFriendAcceptRequestsMap: mocks.getMemberFriendAcceptRequestsMap,
  getMemberFriendStates: mocks.getMemberFriendStates,
  listBlockedOtherMemberIds: mocks.listBlockedOtherMemberIds,
}));
vi.mock('@/lib/member-display-name', () => ({
  recordMemberDisplayName: vi.fn(async () => {}),
  resolveMemberDisplayNames: mocks.resolveMemberDisplayNames,
}));

import { GET } from './route';

function message(id: string, memberId: string, text: string) {
  return {
    id,
    roomId: 'site',
    memberId,
    name: `${id}さん`,
    posterIconUrl: null,
    text,
    imageUrl: null,
    translations: {},
    hidden: false,
    createdAt: '2027-01-01T00:00:00.000Z',
  };
}

function getRequest(roomId = 'site') {
  return new Request(
    `http://localhost/api/events/event-1/chat/open/${roomId}`,
  );
}

const siteParams = {
  params: Promise.resolve({ eventId: 'event-1', roomId: 'site' }),
};

beforeEach(() => {
  vi.clearAllMocks();
  const chat = {
    ...emptySiteChatSettings(),
    enabled: true,
    openEnabled: true,
    shopMode: 'free' as const,
    shopOpenEnabled: true,
  };
  mocks.getEvent.mockResolvedValue({ id: 'event-1', chat });
  mocks.getExhibitor.mockResolvedValue(null);
  mocks.getExhibitorChatActive.mockResolvedValue(false);
  mocks.isChatShopListed.mockResolvedValue(true);
  mocks.listOpenChatMessages.mockResolvedValue([
    message('m-b', B, 'Bの発言'),
    message('m-c', C, 'Cの発言'),
    message('m-a', A, 'Aの発言'),
  ]);
  mocks.getMemberFriendStates.mockResolvedValue(new Map());
  mocks.getMemberFriendAcceptRequestsMap.mockResolvedValue(
    new Map([
      [B, true],
      [C, true],
    ]),
  );
  mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set());
  // 既定: プロジェクト側キーも端末キーも A
  mocks.memberIdFromRequest.mockResolvedValue({ memberId: A });
  mocks.deviceMemberIdFromRequest.mockResolvedValue({ memberId: A });
});

describe('GET /api/events/[eventId]/chat/open/[roomId]', () => {
  it('名前変更は過去の発言の表示名にも反映される', async () => {
    mocks.resolveMemberDisplayNames.mockResolvedValue(
      new Map([[B, '新しい名前']]),
    );
    const response = await GET(getRequest(), siteParams);
    expect(response.status).toBe(200);
    const data = await response.json();
    const fromB = data.messages.find((m: { id: string }) => m.id === 'm-b');
    expect(fromB.name).toBe('新しい名前');
    expect(fromB.senderName).toBe('新しい名前');
    // 正本に無い人は投稿時点の控えのまま
    const fromC = data.messages.find((m: { id: string }) => m.id === 'm-c');
    expect(fromC.name).toBe('m-cさん');
  });

  it('ブロックした相手の発言は出さない', async () => {
    mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set([B]));
    const response = await GET(getRequest(), siteParams);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.messages.map((m: { id: string }) => m.id)).toEqual([
      'm-c',
      'm-a',
    ]);
    // 申請の判定も隠れた発言には行わない
    expect(mocks.getMemberFriendStates).toHaveBeenCalledWith(A, [C, A]);
  });

  it('ブロックされた側からも相手の発言は見えない', async () => {
    // B が閲覧者で、A とブロック関係（A が B をブロックした場合も同じ集合）
    mocks.memberIdFromRequest.mockResolvedValue({ memberId: B });
    mocks.deviceMemberIdFromRequest.mockResolvedValue({ memberId: B });
    mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set([A]));
    const response = await GET(getRequest(), siteParams);
    const data = await response.json();
    expect(data.messages.map((m: { id: string }) => m.id)).toEqual([
      'm-b',
      'm-c',
    ]);
  });

  it('本人キーが二重化していてもブロック判定は端末キーで行う', async () => {
    // プロジェクト側キーは電話番号ハッシュ、端末キーは A。
    // 発言の memberId は端末キーで保存されるため、判定も端末キーで引く。
    mocks.memberIdFromRequest.mockResolvedValue({ memberId: EVENT_KEY_A });
    mocks.deviceMemberIdFromRequest.mockResolvedValue({ memberId: A });
    mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set([B]));
    const response = await GET(getRequest(), siteParams);
    const data = await response.json();
    expect(mocks.listBlockedOtherMemberIds).toHaveBeenCalledWith(A);
    expect(data.messages.map((m: { id: string }) => m.id)).toEqual([
      'm-c',
      'm-a',
    ]);
    // 自分の発言判定も端末キーで合う
    expect(
      data.messages.find((m: { id: string }) => m.id === 'm-a')?.mine,
    ).toBe(true);
  });

  it('参加店ルームでもブロック相手の発言は出さない', async () => {
    mocks.getExhibitor.mockResolvedValue({ id: 'shop-1', name: '甘酒茶屋' });
    mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set([B]));
    const response = await GET(getRequest('shop-1'), {
      params: Promise.resolve({ eventId: 'event-1', roomId: 'shop-1' }),
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.messages.map((m: { id: string }) => m.id)).toEqual([
      'm-c',
      'm-a',
    ]);
  });

  it('匿名取得では全員の発言が出る', async () => {
    mocks.memberIdFromRequest.mockResolvedValue({
      error: new Response(null, { status: 401 }),
    });
    mocks.deviceMemberIdFromRequest.mockResolvedValue({
      error: new Response(null, { status: 401 }),
    });
    const response = await GET(getRequest(), siteParams);
    const data = await response.json();
    expect(data.messages).toHaveLength(3);
    expect(mocks.listBlockedOtherMemberIds).not.toHaveBeenCalled();
  });
});
