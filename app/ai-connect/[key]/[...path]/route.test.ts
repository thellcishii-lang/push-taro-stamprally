// AI連携URLの中継（/ai-connect/{token}/...、DX-taro と同じ入口）:
// - 続きにパスを付けると、サーバー側でキー復号して内部APIへ
//   X-AI-Key 付きで中継する（AI側にヘッダー不要）
// - 参加店・協賛は /api/ai/v1/me 配下へ（スタンプラリーは実装済み）
// - 本文表示猶予（30分）を過ぎても中継は使える
// - 無効・失効は理由を区別しない404、HEAD・プリフェッチは404にしない
// - パス遡行は受け付けない
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  openAiConnectToken: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/ai-connect-token', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/ai-connect-token')>();
  return {
    ...original,
    openAiConnectToken: mocks.openAiConnectToken,
  };
});

import { GET, HEAD, POST, aiConnectInternalPath } from './route';

const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function opened(bodyVisible = true) {
  return {
    kind: 'organizer',
    eventId: 'proj-1',
    exhibitorId: null,
    exhibitorKind: null,
    keyId: 'aikey_1',
    key: 'organizer-key-plaintext',
    openedAt: new Date(),
    bodyVisible,
  };
}

function paramsFor(path: string[], token = TOKEN) {
  return { params: Promise.resolve({ key: token, path }) };
}

const fetchMock = vi.fn();

beforeEach(() => {
  mocks.openAiConnectToken.mockReset();
  mocks.openAiConnectToken.mockResolvedValue(opened());
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('aiConnectInternalPath', () => {
  it('主催者は続きのパスを内部APIへ組み立てる', () => {
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'proj-1',
        path: ['setup-status'],
      }),
    ).toBe('/api/ai/v1/events/proj-1/setup-status');
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'proj-1',
        path: ['summary'],
      }),
    ).toBe('/api/ai/v1/events/proj-1');
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'proj-1',
        path: ['coupons', 'c1'],
      }),
    ).toBe('/api/ai/v1/events/proj-1/coupons/c1');
  });

  it('参加店・協賛は /me 配下へ組み立てる', () => {
    expect(
      aiConnectInternalPath({ kind: 'exhibitor', eventId: 'p', path: ['me'] }),
    ).toBe('/api/ai/v1/me');
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['me', 'profile'],
      }),
    ).toBe('/api/ai/v1/me/profile');
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['profile'],
      }),
    ).toBe('/api/ai/v1/me/profile');
    // 主催者向けの最初の一手の形（setup-status / summary）でも
    // 自分の現状へ倒して404にしない
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['setup-status'],
      }),
    ).toBe('/api/ai/v1/me');
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['summary'],
      }),
    ).toBe('/api/ai/v1/me');
  });

  it('遡行・空セグメントは弾く', () => {
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'p',
        path: ['..', 'secret'],
      }),
    ).toBeNull();
    expect(
      aiConnectInternalPath({ kind: 'organizer', eventId: 'p', path: [''] }),
    ).toBeNull();
    expect(
      aiConnectInternalPath({ kind: 'organizer', eventId: 'p', path: [] }),
    ).toBeNull();
  });
});

describe('/ai-connect/[key]/[...path]（中継）', () => {
  it('setup-status はヘッダー無しで内部APIへ中継される', async () => {
    const res = await GET(
      new Request(`https://example.com/ai-connect/${TOKEN}/setup-status`),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://example.com/api/ai/v1/events/proj-1/setup-status',
    );
    expect((init.headers as Headers).get('x-ai-key')).toBe(
      'organizer-key-plaintext',
    );
  });

  it('参加店・協賛の /me は内部の発見入口へ中継される', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      ...opened(),
      kind: 'exhibitor',
      exhibitorId: 'shop-1',
      exhibitorKind: 'shop',
      key: 'shop-key-plaintext',
    });
    const res = await GET(
      new Request(`https://example.com/ai-connect/${TOKEN}/me`),
      paramsFor(['me']),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.com/api/ai/v1/me');
    expect((init.headers as Headers).get('x-ai-key')).toBe(
      'shop-key-plaintext',
    );
  });

  it('参加店・協賛の /setup-status は自分の現状へ中継される', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      ...opened(),
      kind: 'exhibitor',
      exhibitorId: 'ad-1',
      exhibitorKind: 'advertiser',
      key: 'advertiser-key-plaintext',
    });
    const res = await GET(
      new Request(`https://example.com/ai-connect/${TOKEN}/setup-status`),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.com/api/ai/v1/me');
    expect((init.headers as Headers).get('x-ai-key')).toBe(
      'advertiser-key-plaintext',
    );
  });

  it('内部ホストで開かれても中継先は http ループバックになる', async () => {
    const res = await GET(
      new Request(`https://0.0.0.0:8080/ai-connect/${TOKEN}/setup-status`),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(200);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'http://127.0.0.1:8080/api/ai/v1/events/proj-1/setup-status',
    );
  });

  it('本文表示猶予を過ぎても中継は使える', async () => {
    mocks.openAiConnectToken.mockResolvedValue(opened(false));
    const res = await GET(
      new Request(`https://example.com/ai-connect/${TOKEN}/setup-status`),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(200);
  });

  it('POST の本文とクエリをそのまま中継する', async () => {
    const res = await POST(
      new Request(
        `https://example.com/ai-connect/${TOKEN}/site-settings?target=preview`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ themeColor: '#123456' }),
        },
      ),
      paramsFor(['site-settings']),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://example.com/api/ai/v1/events/proj-1/site-settings?target=preview',
    );
    expect(init.method).toBe('POST');
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe(
      JSON.stringify({ themeColor: '#123456' }),
    );
  });

  it('無効・失効は同じ404で中継しない', async () => {
    mocks.openAiConnectToken.mockResolvedValue(null);
    const res = await GET(
      new Request(`https://example.com/ai-connect/${TOKEN}/setup-status`),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HEAD・プリフェッチでは404にせず中継もしない', async () => {
    const head = await HEAD(
      new Request(`https://example.com/ai-connect/${TOKEN}/setup-status`, {
        method: 'HEAD',
      }),
      paramsFor(['setup-status']),
    );
    expect(head.status).toBe(200);

    const prefetch = await GET(
      new Request(`https://example.com/ai-connect/${TOKEN}/setup-status`, {
        headers: { 'sec-purpose': 'prefetch' },
      }),
      paramsFor(['setup-status']),
    );
    expect(prefetch.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });
});
