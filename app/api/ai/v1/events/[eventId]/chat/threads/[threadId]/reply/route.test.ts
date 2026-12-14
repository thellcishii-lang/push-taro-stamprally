// app/api/ai/v1/events/[eventId]/chat/threads/[threadId]/reply/route.test.ts
// AI自動返信 API:
// - AI編集キーの認証が前提（ガードの結果をそのまま返す）
// - AI自動返信がオフのプロジェクトでは 403 で返信しない
// - 返信は送信者 'ai' として記録され、履歴に残り、参加者へ
//   プッシュ通知フックが呼ばれる
// - 主催者宛て以外のスレッド（参加店宛て）には返信できない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  recordAiEditLog: vi.fn(),
  getChatThread: vi.fn(),
  appendChatMessage: vi.fn(),
  notifyMemberOfChatReply: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('@/lib/event-chat-store', () => ({
  getChatThread: mocks.getChatThread,
  appendChatMessage: mocks.appendChatMessage,
}));
vi.mock('@/lib/event-chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-chat')>();
  return { ...actual, notifyMemberOfChatReply: mocks.notifyMemberOfChatReply };
});

import { POST } from './route';
import { emptySiteChatSettings, type SiteChatSettings } from '@/lib/event-site';
import type { ChatThread } from '@/lib/event-chat';

const EVENT_ID = 'event-1';
const THREAD_ID = 'thread-1';

function eventWithChat(chat: Partial<SiteChatSettings>) {
  return {
    id: EVENT_ID,
    name: 'テストスタンプラリー',
    status: 'live',
    finalizedAt: null,
    chat: { ...emptySiteChatSettings(), ...chat },
  };
}

function threadWith(partial: Partial<ChatThread>): ChatThread {
  return {
    id: THREAD_ID,
    pairType: 'member-organizer',
    memberId: 'member-1',
    memberName: '',
    exhibitorId: null,
    status: 'open',
    lastMessageText: '開門は何時ですか',
    lastSender: 'member',
    lastMessageAt: '2026-12-31T09:00:00.000Z',
    unreadForMember: 0,
    unreadForOrganizer: 1,
    unreadForExhibitor: 0,
    createdAt: '2026-12-31T09:00:00.000Z',
    updatedAt: '2026-12-31T09:00:00.000Z',
    ...partial,
  };
}

function guardOk(chat: Partial<SiteChatSettings>) {
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'key-1',
    keyLabel: 'テストキー',
    event: eventWithChat(chat),
  });
}

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, threadId: THREAD_ID }),
};

function postRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/chat/threads/${THREAD_ID}/reply`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AI-Key': 'dummy',
      },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  guardOk({ enabled: true, inquiryEnabled: true, aiAutoReply: true });
  mocks.getChatThread.mockResolvedValue(threadWith({}));
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.notifyMemberOfChatReply.mockResolvedValue(true);
  mocks.appendChatMessage.mockImplementation(
    async (
      _eventId: string,
      _thread: ChatThread,
      input: { sender: string; text: string },
    ) => ({
      id: 'msg-ai-1',
      sender: input.sender,
      text: input.text,
      createdAt: '2026-12-31T09:05:00.000Z',
    }),
  );
});

describe('POST /api/ai/v1/events/[eventId]/chat/threads/[threadId]/reply', () => {
  it('認証ガードで弾かれたらそのまま返し、返信しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'APIキーが無効です' }, { status: 401 }),
    });
    const response = await POST(postRequest({ text: '回答です' }), params);
    expect(response.status).toBe(401);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
  });

  it('AI自動返信がオフなら 403 で返信しない', async () => {
    guardOk({ enabled: true, inquiryEnabled: true, aiAutoReply: false });
    const response = await POST(postRequest({ text: '回答です' }), params);
    expect(response.status).toBe(403);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
    expect(mocks.notifyMemberOfChatReply).not.toHaveBeenCalled();
  });

  it('返信は送信者 ai で記録され、履歴とプッシュ通知が走る', async () => {
    const response = await POST(
      postRequest({ text: '開門は午前6時です' }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.appendChatMessage).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ id: THREAD_ID }),
      { sender: 'ai', text: '開門は午前6時です' },
    );
    const body = await response.json();
    expect(body.message.sender).toBe('ai');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ action: 'chat-reply', target: THREAD_ID }),
    );
    expect(mocks.notifyMemberOfChatReply).toHaveBeenCalledWith(
      EVENT_ID,
      'member-1',
      expect.objectContaining({ body: '開門は午前6時です' }),
    );
  });

  it('参加店宛てスレッドには返信できず 404', async () => {
    mocks.getChatThread.mockResolvedValue(
      threadWith({ pairType: 'member-exhibitor', exhibitorId: 'shop-1' }),
    );
    const response = await POST(postRequest({ text: '回答です' }), params);
    expect(response.status).toBe(404);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
  });

  it('空の本文は 400 で返信しない', async () => {
    const response = await POST(postRequest({ text: ' ' }), params);
    expect(response.status).toBe(400);
    expect(mocks.appendChatMessage).not.toHaveBeenCalled();
  });
});
