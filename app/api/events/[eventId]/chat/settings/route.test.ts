// app/api/events/[eventId]/chat/settings/route.test.ts
// チャット設定 API:
// - 課金オプション未契約で有料モードを保存すると
//   code='billing_option_required' の 400 で保存しない
// - 契約があれば有料モードも保存できる
// - 有料モードで金額が無ければ検証エラーで保存しない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  updateEvent: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));

import { GET, PUT } from './route';
import { emptySiteChatSettings } from '@/lib/event-site';

const EVENT_ID = 'event-1';

function guardOk() {
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      chat: emptySiteChatSettings(),
    },
  });
}

function putRequest(body: unknown) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/chat/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.findOrganizerByOwnerUid.mockResolvedValue(null);
  guardOk();
});

describe('GET /api/events/[eventId]/chat/settings', () => {
  it('現在の chat と課金オプション契約の有無を返す', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      billingOptionEnabled: true,
    });
    const response = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/chat/settings`),
      params,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.chat).toEqual(emptySiteChatSettings());
    expect(body.billingOptionEnabled).toBe(true);
  });

  it('ガードで弾かれたらそのまま返す', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/chat/settings`),
      params,
    );
    expect(response.status).toBe(403);
  });
});

describe('PUT /api/events/[eventId]/chat/settings（有料ゲート）', () => {
  it('課金オプション未契約で有料にすると billing_option_required で保存しない', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      billingOptionEnabled: false,
    });
    const response = await PUT(
      putRequest({ chat: { shopMode: 'paid', shopChatPrice: 3000 } }),
      params,
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe('billing_option_required');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('契約レコード自体が無い場合も有料にはできない', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue(null);
    const response = await PUT(
      putRequest({ chat: { shopMode: 'paid', shopChatPrice: 3000 } }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('課金オプション契約があれば有料モードを保存できる', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      billingOptionEnabled: true,
    });
    const response = await PUT(
      putRequest({
        chat: { enabled: true, shopMode: 'paid', shopChatPrice: 3000 },
      }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
    const [, patch] = mocks.updateEvent.mock.calls[0];
    expect(patch.chat).toMatchObject({
      enabled: true,
      shopMode: 'paid',
      shopChatPrice: 3000,
    });
  });

  it('無料モードは契約が無くても保存できる', async () => {
    const response = await PUT(
      putRequest({ chat: { enabled: true, shopMode: 'free' } }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
  });

  it('有料モードで金額が無ければ検証エラーで保存しない', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      billingOptionEnabled: true,
    });
    const response = await PUT(
      putRequest({ chat: { shopMode: 'paid', shopChatPrice: null } }),
      params,
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBeUndefined();
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
