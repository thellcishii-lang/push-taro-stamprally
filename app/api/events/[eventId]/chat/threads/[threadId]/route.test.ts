// app/api/events/[eventId]/chat/threads/[threadId]/route.test.ts
// 参加者のスレッド API の隔離と投稿制御:
// - 他人のスレッドは GET / POST とも存在を隠して 404
// - 自分のスレッドは取得でき、開くと既読化される
// - レート制限を超えた投稿は 429 で保存しない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  memberIdFromRequest: vi.fn(),
  getEvent: vi.fn(),
  getChatThread: vi.fn(),
  listChatMessages: vi.fn(),
  markThreadRead: vi.fn(),
  appendChatMessage: vi.fn(),
  consumeChatPostQuota: vi.fn(),
  getExhibitorChatActive: vi.fn(),
  isChatShopListed: vi.fn(),
  notifyOperatorOfChatMessage: vi.fn(),
}));

vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-chat')>();
  return {
    ...actual,
    notifyOperatorOfChatMessage: mocks.notifyOperatorOfChatMessage,
  };
});
vi.mock('@/lib/event-chat-store', () => ({
  getChatThread: mocks.getChatThread,
  listChatMessages: mocks.listChatMessages,
  markThreadRead: mocks.markThreadRead,
  appendChatMessage: mocks.appendChatMessage,
  consumeChatPostQuota: mocks.consumeChatPostQuota,
  getExhibitorChatActive: mocks.getExhibitorChatActive,
  isChatShopListed: mocks.isChatShopListed,
}));

import { GET, POST } from './route';
import { emptySiteChatSettings } from '@/lib/event-site';
import type { ChatThread } from '@/lib/event-chat';

const EVENT_ID = 'event-1';
const THREAD_ID = 'thread-1';

function threadWith(partial: Partial<ChatThread>): ChatThread {
  return {
    id: THREAD_ID,
    pairType: 'member-organizer',
    memberId: 'member-1',
    memberName: '',
    exhibitorId: null,
    status: 'open',
    lastMessageText: '',
    lastSender: '',
    lastMessageAt: '',
    unreadForMember: 0,
    unreadForOrganizer: 0,
    unreadForExhibitor: 0,
    createdAt: '2026-12-31T09:00:00.000Z',
    updatedAt: '2026-12-31T09:00:00.000Z',
    ...partial,
  };
}

function eventWithChat() {
  return {
    id: EVENT_ID,
    status: 'live',
    finalizedAt: null,
    chat: {
      ...emptySiteChatSettings(),
      enabled: true,
      inquiryEnabled: true,
    },
  };
}

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, threadId: THREAD_ID }),
};

function getRequest() {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/chat/threads/${THREAD_ID}`,
  );
}

function postRequest(body: unknown) {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/chat/threads/${THREAD_ID}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.memberIdFromRequest.mockResolvedValue({ memberId: 'member-1' });
  mocks.getEvent.mockResolvedValue(eventWithChat());
  mocks.getChatThread.mockResolvedValue(threadWith({}));
  mocks.listChatMessages.mockResolvedValue([]);
  mocks.markThreadRead.mockResolvedValue(undefined);
  mocks.consumeChatPostQuota.mockResolvedValue({ allowed: true });
  mocks.getExhibitorChatActive.mockResolvedValue(false);
  mocks.isChatShopListed.mockResolvedValue(true);
  mocks.notifyOperatorOfChatMessage.mockResolvedValue(true);
  mocks.appendChatMessage.mockImplementation(
    async (_eventId: string, _thread: ChatThread, input: { text: string }) => ({
      id: 'msg-1',
      sender: 'member',
      text: input.text,
      createdAt: '2026-12-31T10:00:00.000Z',
    }),
  );
});

describe('GET（他人のスレッドは見えない）', () => {
  it('他人のスレッドは 404 で、発言も既読化も走らない', async () => {
    mocks.getChatThread.mockResolvedValue(
      threadWith({ memberId: 'member-2' }),
    );
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(404);
    expect(mocks.listChatMessages).not.toHaveBeenCalled();
    expect(mocks.markThreadRead).not.toHaveBeenCalled();
  });

  it('自分のスレッドは取得でき、未読があれば既読化される', async () => {
    mocks.getChatThread.mockResolvedValue(
      threadWith({ unreadForMember: 3 }),
    );
    mocks.listChatMessages.mockResolvedValue([
      {
        id: 'msg-1',
        sender: 'organizer',
        text: 'ようこそ',
        createdAt: '2026-12-31T09:30:00.000Z',
      },
    ]);
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.messages).toHaveLength(1);
    expect(mocks.markThreadRead).toHaveBeenCalledWith(
      EVENT_ID,
      THREAD_ID,
      'member',
    );
  });

  it('認証エラーはそのまま返す', async () => {
    mocks.memberIdFromRequest.mockResolvedValue({
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(401);
    expect(mocks.getChatThread).not.toHaveBeenCalled();
  });
});

describe('POST（投稿）', () => {
  it('他人のスレッドへは投稿できず 404', async () => {
    mocks.getChatThread.mockResolvedValue(
      threadWith({ memberId: 'member-2' }),
    );
    const response = await POST(postRequest({ text: '質問です' }), params);
    expect(response.status).toBe(404);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
  });

  it('自分のスレッドへ投稿でき、送信者 member で保存される', async () => {
    const response = await POST(postRequest({ text: ' 質問です ' }), params);
    expect(response.status).toBe(200);
    expect(mocks.appendChatMessage).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ id: THREAD_ID }),
      { sender: 'member', text: '質問です', imageUrl: null },
    );
  });

  it('掲載停止・非掲載の参加店へは投稿できず 403', async () => {
    mocks.getEvent.mockResolvedValue({
      ...eventWithChat(),
      chat: {
        ...eventWithChat().chat,
        shopMode: 'free',
      },
    });
    mocks.getChatThread.mockResolvedValue(
      threadWith({ pairType: 'member-exhibitor', exhibitorId: 'shop-1' }),
    );
    mocks.isChatShopListed.mockResolvedValue(false);

    const response = await POST(postRequest({ text: '質問です' }), params);

    expect(response.status).toBe(403);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
  });

  it('レート制限超過は 429 で保存しない', async () => {
    mocks.consumeChatPostQuota.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 42,
    });
    const response = await POST(postRequest({ text: '質問です' }), params);
    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.retryAfterSeconds).toBe(42);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
  });

  it('空の本文は 400 で保存しない', async () => {
    const response = await POST(postRequest({ text: '  ' }), params);
    expect(response.status).toBe(400);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
  });

  it('主催者あての投稿で主催者へプッシュする', async () => {
    const response = await POST(postRequest({ text: '質問です' }), params);
    expect(response.status).toBe(200);
    expect(mocks.notifyOperatorOfChatMessage).toHaveBeenCalledWith(
      EVENT_ID,
      { kind: 'organizer' },
      expect.objectContaining({
        body: '質問です',
        url: `/event-admin/${EVENT_ID}/chat`,
      }),
    );
  });

  it('参加店あての投稿でその参加店へプッシュする', async () => {
    const event = eventWithChat();
    event.chat.shopMode = 'free';
    mocks.getEvent.mockResolvedValue(event);
    mocks.getChatThread.mockResolvedValue(
      threadWith({
        pairType: 'member-exhibitor',
        exhibitorId: 'shop-1',
        memberName: 'ゆき',
      }),
    );
    mocks.getExhibitorChatActive.mockResolvedValue(true);
    const response = await POST(postRequest({ text: '在庫ありますか' }), params);
    expect(response.status).toBe(200);
    expect(mocks.notifyOperatorOfChatMessage).toHaveBeenCalledWith(
      EVENT_ID,
      { kind: 'exhibitor', exhibitorId: 'shop-1' },
      expect.objectContaining({
        title: expect.stringContaining('ゆき'),
        body: '在庫ありますか',
        url: `/e/${EVENT_ID}/shop/chat`,
      }),
    );
  });

  it('保存しなかった投稿ではプッシュしない', async () => {
    mocks.consumeChatPostQuota.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 42,
    });
    const response = await POST(postRequest({ text: '質問です' }), params);
    expect(response.status).toBe(429);
    expect(mocks.notifyOperatorOfChatMessage).not.toHaveBeenCalled();
  });
});
