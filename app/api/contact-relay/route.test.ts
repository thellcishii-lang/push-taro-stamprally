// app/api/contact-relay/route.test.ts
// お問い合わせ中継API: 署名検証の失敗・入力検証・レート制限・
// 中継本体への委譲を検証する。本体ロジックは lib/contact-relay のテストで担保する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyProvisioningRequest: vi.fn(),
  enforceContactRelayRateLimit: vi.fn(),
  relayContactMessage: vi.fn(),
}));

vi.mock('@/lib/provisioning-auth', () => ({
  verifyProvisioningRequest: mocks.verifyProvisioningRequest,
}));
vi.mock('@/lib/contact-relay', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/contact-relay')>();
  return {
    ...original,
    enforceContactRelayRateLimit: mocks.enforceContactRelayRateLimit,
    relayContactMessage: mocks.relayContactMessage,
  };
});

import { POST } from './route';

const validPayload = {
  eventId: 'event-1',
  replyTo: 'visitor@example.com',
  subject: '開催日について',
  body: '来週の開催日を教えてください。',
};

function request(payload: unknown = validPayload) {
  return new Request('http://localhost/api/contact-relay', {
    method: 'POST',
    headers: {
      'x-event-key-id': 'key-1',
      'x-event-timestamp': '1700000000',
      'x-event-signature': 'sig',
    },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyProvisioningRequest.mockResolvedValue(true);
  mocks.enforceContactRelayRateLimit.mockResolvedValue(null);
  mocks.relayContactMessage.mockResolvedValue({ ok: true });
});

describe('POST /api/contact-relay', () => {
  it('署名検証に失敗したら 401 で中継しない', async () => {
    mocks.verifyProvisioningRequest.mockResolvedValue(false);
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(mocks.enforceContactRelayRateLimit).not.toHaveBeenCalled();
    expect(mocks.relayContactMessage).not.toHaveBeenCalled();
  });

  it('署名検証には生ボディがそのまま渡る', async () => {
    await POST(request());
    expect(mocks.verifyProvisioningRequest).toHaveBeenCalledTimes(1);
    const [, rawBody] = mocks.verifyProvisioningRequest.mock.calls[0];
    expect(rawBody).toBe(JSON.stringify(validPayload));
  });

  it('JSON でなければ 400', async () => {
    const response = await POST(request('not-json'));
    expect(response.status).toBe(400);
    expect(mocks.relayContactMessage).not.toHaveBeenCalled();
  });

  it('入力検証に失敗したら 400 で中継しない', async () => {
    const response = await POST(request({ ...validPayload, replyTo: 'invalid' }));
    expect(response.status).toBe(400);
    expect(mocks.enforceContactRelayRateLimit).not.toHaveBeenCalled();
    expect(mocks.relayContactMessage).not.toHaveBeenCalled();
  });

  it('レート制限を超えたら 429（Retry-After 付き）で中継しない', async () => {
    mocks.enforceContactRelayRateLimit.mockResolvedValue(120);
    const response = await POST(request());
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(mocks.relayContactMessage).not.toHaveBeenCalled();
  });

  it('レート制限はプロジェクト単位で確認する', async () => {
    await POST(request());
    expect(mocks.enforceContactRelayRateLimit).toHaveBeenCalledWith('event-1');
  });

  it('正常時は { ok: true } を返し、正規化した入力で中継する', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(mocks.relayContactMessage).toHaveBeenCalledWith({
      eventId: 'event-1',
      visitorName: null,
      replyTo: 'visitor@example.com',
      subject: '開催日について',
      body: '来週の開催日を教えてください。',
      siteName: null,
    });
  });

  it('中継本体の失敗はステータスとエラーをそのまま返す', async () => {
    mocks.relayContactMessage.mockResolvedValue({
      ok: false,
      status: 404,
      error: 'プロジェクトが見つかりません',
    });
    const response = await POST(request());
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'プロジェクトが見つかりません',
    });
  });
});
