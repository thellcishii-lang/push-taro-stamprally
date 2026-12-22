// app/api/member-chat/threads/[threadId]/route.test.ts
// 友達チャットの投稿で相手へプッシュが飛ぶこと、当事者以外は
// 存在を隠して 404 になることを確認する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const THREAD_ID = `${A}__${B}`;

const mocks = vi.hoisted(() => ({
  deviceMemberIdFromRequest: vi.fn(),
  getMemberChatThread: vi.fn(),
  listMemberChatMessages: vi.fn(),
  markMemberChatThreadRead: vi.fn(),
  appendMemberChatMessage: vi.fn(),
  consumeMemberChatPostQuota: vi.fn(),
  notifyMemberOfFriendChat: vi.fn(),
  isMemberPairBlocked: vi.fn(),
  buildMemberChatThreadView: vi.fn(),
}));

vi.mock('@/lib/event-member-auth', () => ({
  deviceMemberIdFromRequest: mocks.deviceMemberIdFromRequest,
}));
vi.mock('@/lib/member-chat-store', () => ({
  getMemberChatThread: mocks.getMemberChatThread,
  listMemberChatMessages: mocks.listMemberChatMessages,
  markMemberChatThreadRead: mocks.markMemberChatThreadRead,
  appendMemberChatMessage: mocks.appendMemberChatMessage,
  consumeMemberChatPostQuota: mocks.consumeMemberChatPostQuota,
  notifyMemberOfFriendChat: mocks.notifyMemberOfFriendChat,
}));
vi.mock('@/lib/member-friend-store', () => ({
  isMemberPairBlocked: mocks.isMemberPairBlocked,
}));
vi.mock('@/lib/member-chat-view', () => ({
  buildMemberChatThreadView: mocks.buildMemberChatThreadView,
}));

import { POST } from './route';

const params = { params: Promise.resolve({ threadId: THREAD_ID }) };

function thread() {
  return {
    id: THREAD_ID,
    memberIds: [A, B],
    names: { [A]: 'あきら', [B]: 'ゆき' },
    sharedEventIds: ['event-1'],
    lastMessageText: '',
    lastSenderMemberId: '',
    lastMessageAt: '',
    unreadByMember: {},
    hiddenForMemberIds: [],
    createdAt: '',
    updatedAt: '',
  };
}

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/member-chat/threads/${THREAD_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deviceMemberIdFromRequest.mockResolvedValue({ memberId: A });
  mocks.getMemberChatThread.mockResolvedValue(thread());
  mocks.isMemberPairBlocked.mockResolvedValue(false);
  mocks.consumeMemberChatPostQuota.mockResolvedValue({ allowed: true });
  mocks.appendMemberChatMessage.mockResolvedValue({
    id: 'msg-1',
    senderMemberId: A,
    text: '明日行くね',
    imageUrl: null,
    translations: {},
    createdAt: '2026-12-31T10:00:00.000Z',
  });
  mocks.notifyMemberOfFriendChat.mockResolvedValue(true);
});

describe('POST（友達チャット投稿）', () => {
  it('投稿すると相手へプッシュする', async () => {
    const response = await POST(postRequest({ text: '明日行くね' }), params);
    expect(response.status).toBe(200);
    expect(mocks.appendMemberChatMessage).toHaveBeenCalled();
    expect(mocks.notifyMemberOfFriendChat).toHaveBeenCalledWith(
      expect.objectContaining({ id: THREAD_ID }),
      A,
      { text: '明日行くね', imageUrl: null },
    );
  });

  it('当事者でないスレッドは 404 でプッシュもしない', async () => {
    mocks.deviceMemberIdFromRequest.mockResolvedValue({
      memberId: 'c'.repeat(64),
    });
    const response = await POST(postRequest({ text: '明日行くね' }), params);
    expect(response.status).toBe(404);
    expect(mocks.appendMemberChatMessage).not.toHaveBeenCalled();
    expect(mocks.notifyMemberOfFriendChat).not.toHaveBeenCalled();
  });

  it('ブロック関係では 404 でプッシュもしない', async () => {
    mocks.isMemberPairBlocked.mockResolvedValue(true);
    const response = await POST(postRequest({ text: '明日行くね' }), params);
    expect(response.status).toBe(404);
    expect(mocks.notifyMemberOfFriendChat).not.toHaveBeenCalled();
  });
});
