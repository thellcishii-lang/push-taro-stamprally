// app/api/portal/chat/[threadId]/route.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolvePortalMember: vi.fn(),
  getPortalChatThread: vi.fn(),
  listPortalChatMessages: vi.fn(),
  markPortalChatThreadRead: vi.fn(),
}));

vi.mock('@/lib/portal', () => ({
  resolvePortalMember: mocks.resolvePortalMember,
}));

vi.mock('@/lib/portal-chat-archive', () => ({
  getPortalChatThread: mocks.getPortalChatThread,
  listPortalChatMessages: mocks.listPortalChatMessages,
  markPortalChatThreadRead: mocks.markPortalChatThreadRead,
}));

import { GET } from './route';

const MEMBER_ID = 'a'.repeat(64);
const OTHER_MEMBER_ID = 'b'.repeat(64);

const thread = {
  id: 'thread-1',
  memberId: MEMBER_ID,
  memberName: '参加者',
  pairType: 'member-organizer' as const,
  exhibitorId: null,
  exhibitorName: null,
  eventId: 'event-1',
  eventName: '飯能神社',
  lastMessageText: '承知しました',
  lastSender: 'organizer',
  lastMessageAt: '2027-01-03T10:00:00.000Z',
  unreadForMember: 2,
  archivedAt: '2027-01-31T15:00:00.000Z',
  createdAt: '2027-01-01T09:00:00.000Z',
  updatedAt: '2027-01-03T10:00:00.000Z',
};

function request() {
  return new Request('https://example.com/api/portal/chat/thread-1');
}

function params(threadId = 'thread-1') {
  return { params: Promise.resolve({ threadId }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolvePortalMember.mockResolvedValue({ memberId: MEMBER_ID });
  mocks.getPortalChatThread.mockResolvedValue(thread);
  mocks.listPortalChatMessages.mockResolvedValue([
    {
      id: 'm1',
      sender: 'organizer',
      text: '承知しました',
      imageUrl: null,
      translations: {},
      createdAt: '2027-01-03T10:00:00.000Z',
    },
  ]);
  mocks.markPortalChatThreadRead.mockResolvedValue(undefined);
});

describe('GET /api/portal/chat/[threadId]', () => {
  it('returns the archived thread and marks it read for its owner', async () => {
    const response = await GET(request(), params());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      thread: {
        id: 'thread-1',
        eventId: 'event-1',
        eventName: '飯能神社',
        pairType: 'member-organizer',
      },
      messages: [{ id: 'm1', sender: 'organizer', text: '承知しました' }],
    });
    expect(mocks.markPortalChatThreadRead).toHaveBeenCalledWith('thread-1');
  });

  it('hides archived threads from other members', async () => {
    mocks.resolvePortalMember.mockResolvedValue({
      memberId: OTHER_MEMBER_ID,
    });

    const response = await GET(request(), params());

    expect(response.status).toBe(404);
    expect(mocks.listPortalChatMessages).not.toHaveBeenCalled();
    expect(mocks.markPortalChatThreadRead).not.toHaveBeenCalled();
  });

  it('requires portal authentication', async () => {
    mocks.resolvePortalMember.mockResolvedValue(null);

    const response = await GET(request(), params());

    expect(response.status).toBe(401);
    expect(mocks.getPortalChatThread).not.toHaveBeenCalled();
  });
});
