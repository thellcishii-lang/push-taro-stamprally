// app/api/events/[eventId]/chat/exhibitor/push-token/route.test.ts
// 参加店のチャット通知トークン登録: セッション必須、トークン検証。
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireExhibitorSession: vi.fn(),
  registerOperatorChatPushToken: vi.fn(),
}));

vi.mock('@/lib/exhibitor-session', () => ({
  requireExhibitorSession: mocks.requireExhibitorSession,
}));
vi.mock('@/lib/event-chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-chat')>();
  return {
    ...actual,
    registerOperatorChatPushToken: mocks.registerOperatorChatPushToken,
  };
});

import { POST } from './route';

const EVENT_ID = 'event-1';
const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

function postRequest(body: unknown) {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/chat/exhibitor/push-token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireExhibitorSession.mockResolvedValue({
    exhibitor: { id: 'shop-1', name: 'まる八' },
  });
  mocks.registerOperatorChatPushToken.mockResolvedValue(true);
});

describe('POST（参加店の通知トークン登録）', () => {
  it('有効なトークンを登録する', async () => {
    const response = await POST(postRequest({ fcmToken: 'tok-1' }), params);
    expect(response.status).toBe(200);
    expect(mocks.registerOperatorChatPushToken).toHaveBeenCalledWith(
      EVENT_ID,
      { kind: 'exhibitor', exhibitorId: 'shop-1' },
      'tok-1',
    );
  });

  it('不正なトークンは 400', async () => {
    const response = await POST(postRequest({ fcmToken: 'a/b' }), params);
    expect(response.status).toBe(400);
    expect(mocks.registerOperatorChatPushToken).not.toHaveBeenCalled();
  });

  it('セッションエラーはそのまま返す', async () => {
    mocks.requireExhibitorSession.mockResolvedValue({
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    });
    const response = await POST(postRequest({ fcmToken: 'tok-1' }), params);
    expect(response.status).toBe(401);
    expect(mocks.registerOperatorChatPushToken).not.toHaveBeenCalled();
  });
});
