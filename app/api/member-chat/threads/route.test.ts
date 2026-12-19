// app/api/member-chat/threads/route.test.ts
// 参加者同士スレッド開始の友達条件:
// - 新しいスレッドは承諾済みの友達とだけ開ける
// - 友達機能より前からあるスレッドはそのまま開ける
// - 友達削除で隠れた会話は、再び友達になるまで開けない
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const mocks = vi.hoisted(() => ({
  deviceMemberIdFromRequest: vi.fn(),
  getPortalProfile: vi.fn(),
  findOrCreateMemberChatThread: vi.fn(),
  findSharedEventIds: vi.fn(),
  getMemberChatThread: vi.fn(),
  listMemberChatThreadsForMember: vi.fn(),
  getMemberFriendship: vi.fn(),
  isMemberPairBlocked: vi.fn(),
  listBlockedOtherMemberIds: vi.fn(),
  buildMemberChatThreadView: vi.fn(),
}));

vi.mock('@/lib/event-member-auth', () => ({
  deviceMemberIdFromRequest: mocks.deviceMemberIdFromRequest,
}));
vi.mock('@/lib/portal', () => ({
  getPortalProfile: mocks.getPortalProfile,
}));
vi.mock('@/lib/member-chat-store', () => ({
  findOrCreateMemberChatThread: mocks.findOrCreateMemberChatThread,
  findSharedEventIds: mocks.findSharedEventIds,
  getMemberChatThread: mocks.getMemberChatThread,
  listMemberChatThreadsForMember: mocks.listMemberChatThreadsForMember,
}));
vi.mock('@/lib/member-friend-store', () => ({
  getMemberFriendship: mocks.getMemberFriendship,
  isMemberPairBlocked: mocks.isMemberPairBlocked,
  listBlockedOtherMemberIds: mocks.listBlockedOtherMemberIds,
}));
vi.mock('@/lib/member-chat-view', () => ({
  buildMemberChatThreadView: mocks.buildMemberChatThreadView,
}));

import { GET, POST } from './route';

function postRequest() {
  return new Request('http://localhost/api/member-chat/threads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otherMemberId: B }),
  });
}

function thread(hiddenForMemberIds: string[] = []) {
  return {
    id: `${A}__${B}`,
    memberIds: [A, B],
    names: {},
    sharedEventIds: ['event-1'],
    lastMessageText: '',
    lastSenderMemberId: '',
    lastMessageAt: '',
    unreadByMember: {},
    hiddenForMemberIds,
    createdAt: '',
    updatedAt: '',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deviceMemberIdFromRequest.mockResolvedValue({ memberId: A });
  mocks.getPortalProfile.mockResolvedValue(null);
  mocks.findSharedEventIds.mockResolvedValue(['event-1']);
  mocks.getMemberChatThread.mockResolvedValue(null);
  mocks.getMemberFriendship.mockResolvedValue(null);
  mocks.isMemberPairBlocked.mockResolvedValue(false);
  mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set());
  mocks.listMemberChatThreadsForMember.mockResolvedValue([]);
  mocks.findOrCreateMemberChatThread.mockResolvedValue(thread());
  mocks.buildMemberChatThreadView.mockResolvedValue({
    id: `${A}__${B}`,
    otherMemberId: B,
  });
});

describe('POST /api/member-chat/threads', () => {
  it('友達でなければ新しいスレッドを開けない', async () => {
    const response = await POST(postRequest());
    expect(response.status).toBe(403);
    expect(mocks.findOrCreateMemberChatThread).not.toHaveBeenCalled();
  });

  it('申請中でも新しいスレッドを開けない', async () => {
    mocks.getMemberFriendship.mockResolvedValue({ status: 'pending' });
    const response = await POST(postRequest());
    expect(response.status).toBe(403);
    expect(mocks.findOrCreateMemberChatThread).not.toHaveBeenCalled();
  });

  it('承諾済みの友達とはスレッドを開ける', async () => {
    mocks.getMemberFriendship.mockResolvedValue({ status: 'accepted' });
    const response = await POST(postRequest());
    expect(response.status).toBe(200);
    expect(mocks.findOrCreateMemberChatThread).toHaveBeenCalledOnce();
  });

  it('友達機能より前からあるスレッドはそのまま開ける', async () => {
    mocks.getMemberChatThread.mockResolvedValue(thread());
    const response = await POST(postRequest());
    expect(response.status).toBe(200);
    expect(mocks.findOrCreateMemberChatThread).not.toHaveBeenCalled();
  });

  it('友達削除で隠れた会話は友達でなければ開けない', async () => {
    mocks.getMemberChatThread.mockResolvedValue(thread([A, B]));
    const response = await POST(postRequest());
    expect(response.status).toBe(403);
    expect(mocks.findOrCreateMemberChatThread).not.toHaveBeenCalled();
  });

  it('ブロック関係では既存スレッドも開けない（存在を隠す）', async () => {
    mocks.isMemberPairBlocked.mockResolvedValue(true);
    mocks.getMemberChatThread.mockResolvedValue(thread());
    mocks.getMemberFriendship.mockResolvedValue({ status: 'accepted' });
    const response = await POST(postRequest());
    expect(response.status).toBe(404);
    expect(mocks.findOrCreateMemberChatThread).not.toHaveBeenCalled();
  });
});

describe('GET /api/member-chat/threads', () => {
  it('ブロック相手とのスレッドは一覧に出さない', async () => {
    mocks.listMemberChatThreadsForMember.mockResolvedValue([thread()]);
    mocks.listBlockedOtherMemberIds.mockResolvedValue(new Set([B]));
    const response = await GET(
      new Request('http://localhost/api/member-chat/threads'),
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.threads).toEqual([]);
  });
});
