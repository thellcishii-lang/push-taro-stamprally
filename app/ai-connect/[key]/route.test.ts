// app/ai-connect/[key]/route.test.ts
// AI連携URL（/ai-connect/{token}、DX-taro形）:
// - 本文の頭は「接続できています」＋現在の状態。続いてガイドURL、
//   APIベースURL＝連携URL自体、最初の一手、ヘッダー形式の代替
// - 本文表示猶予（最初に開いてから30分）を過ぎるとキー入り本文は
//   出さず、ベースURLと最初の一手だけを伝える
// - 無効・未開封24時間経過・失効済みは理由を区別しない404
// - HEAD・プリフェッチでは404にせず、開いた時刻も記録しない
//   （openAiConnectToken を呼ばない）
// - 内部ホストで開かれても本文URLは公開 origin になる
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

import { GET, HEAD } from './route';
import { APP_ORIGIN } from '@/lib/app-origin';

const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function requestFor(
  url = `https://example.com/ai-connect/${TOKEN}`,
  headers?: Record<string, string>,
) {
  return new Request(url, { headers });
}

function paramsFor(token = TOKEN) {
  return { params: Promise.resolve({ key: token }) };
}

const fetchMock = vi.fn();

beforeEach(() => {
  mocks.openAiConnectToken.mockReset();
  mocks.openAiConnectToken.mockResolvedValue(null);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes('/setup-status')) {
      return new Response(
        JSON.stringify({
          event: { name: '春まつりスタンプラリー', status: 'draft' },
          summary: 'セットアップは 2/7 項目（必須）まで進んでいます。',
          next: { label: 'トップ画像' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (String(url).endsWith('/api/ai/v1/me')) {
      return new Response(
        JSON.stringify({
          event: { name: '春まつりスタンプラリー' },
          exhibitor: { name: 'まる八', kind: 'advertiser', lpMissing: [] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /ai-connect/[key]', () => {
  it('主催者: 接続できています＋現在の状態＋ベースURL＋ヘッダー代替', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'proj-1',
      exhibitorId: null,
      exhibitorKind: null,
      keyId: 'aikey_1',
      key: 'issued-key',
      openedAt: new Date(),
      bodyVisible: true,
    });

    const res = await GET(requestFor(), paramsFor());
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(body.startsWith('接続できています。')).toBe(true);
    expect(body).toContain('現在の状態:');
    expect(body).toContain('プロジェクト「春まつりスタンプラリー」');
    expect(body).toContain('次に進める項目: トップ画像');
    expect(body).toContain('https://example.com/ai-edit-guide');
    expect(body).toContain('- プロジェクトID: proj-1');
    expect(body).toContain(
      `- APIベースURL: https://example.com/ai-connect/${TOKEN}`,
    );
    expect(body).toContain(
      `まず GET https://example.com/ai-connect/${TOKEN}/setup-status`,
    );
    expect(body).toContain('認証ヘッダーは不要です');
    // ヘッダー形式の代替
    expect(body).toContain('https://example.com/api/ai/v1/events/proj-1');
    expect(body).toContain('X-AI-Key: issued-key');
    expect(body).toContain('はじめの進め方（ガイド付きセットアップ）');
    expect(body).toContain('最初に開いてから30分以内なら何度でも開けます');
    // 現在の状態取得は内部APIへキー付きで
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://example.com/api/ai/v1/events/proj-1/setup-status',
    );
    expect((init.headers as Record<string, string>)['x-ai-key']).toBe(
      'issued-key',
    );
  });

  it('参加店・協賛: /me の現在の状態＋ベースURL/me＋ヘッダー代替', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'exhibitor',
      eventId: 'proj-1',
      exhibitorId: 'shop-1',
      exhibitorKind: 'advertiser',
      keyId: 'aikey_2',
      key: 'issued-shop-key',
      openedAt: new Date(),
      bodyVisible: true,
    });

    const res = await GET(requestFor(), paramsFor());
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body.startsWith('接続できています。')).toBe(true);
    expect(body).toContain('プロジェクト「春まつりスタンプラリー」');
    expect(body).toContain('協賛「まる八」として接続しています');
    expect(body).toContain('私の広告');
    expect(body).toContain('- 参加店・協賛ID: shop-1');
    expect(body).toContain(
      `- APIベースURL: https://example.com/ai-connect/${TOKEN}`,
    );
    expect(body).toContain(
      `まず GET https://example.com/ai-connect/${TOKEN}/me`,
    );
    expect(body).toContain('https://example.com/api/ai/v1/me');
    expect(body).toContain('X-AI-Key: issued-shop-key');
    expect(body).toContain('ページ作りの進め方（基本形）');
  });

  it('30分を過ぎたらキー入り本文は出さず、ベースURLと最初の一手だけ', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'proj-1',
      exhibitorId: null,
      exhibitorKind: null,
      keyId: 'aikey_1',
      key: 'issued-key',
      openedAt: new Date(Date.now() - 31 * 60 * 1000),
      bodyVisible: false,
    });
    const res = await GET(requestFor(), paramsFor());
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body.startsWith('接続できています。')).toBe(true);
    expect(body).toContain('現在の状態:');
    expect(body).toContain('本文表示期間（最初に開いてから30分）を過ぎた');
    expect(body).toContain(
      `APIベースURLはこのURLそのものです: https://example.com/ai-connect/${TOKEN}`,
    );
    expect(body).toContain(
      `まず GET https://example.com/ai-connect/${TOKEN}/setup-status`,
    );
    expect(body).toContain('https://example.com/ai-edit-guide');
    expect(body).not.toContain('issued-key');
    expect(body).not.toContain('X-AI-Key');
  });

  it('Accept: text/html には同じ本文をHTMLで返し、本文はエスケープされる', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'proj-1',
      exhibitorId: null,
      exhibitorKind: null,
      keyId: 'aikey_1',
      key: 'key<with>&"chars"',
      openedAt: new Date(),
      bodyVisible: true,
    });
    const res = await GET(
      requestFor(undefined, { accept: 'text/html,application/xhtml+xml' }),
      paramsFor(),
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(body).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(body).toContain('X-AI-Key: key&lt;with&gt;&amp;&quot;chars&quot;');
    expect(body).not.toContain('key<with>');
  });

  it('内部ホストで開かれても本文URLは公開 origin になる', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'proj-1',
      exhibitorId: null,
      exhibitorKind: null,
      keyId: 'aikey_1',
      key: 'issued-key',
      openedAt: new Date(),
      bodyVisible: true,
    });
    const res = await GET(
      requestFor(`https://0.0.0.0:8080/ai-connect/${TOKEN}`),
      paramsFor(),
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).not.toContain('0.0.0.0');
    expect(body).toContain(`${APP_ORIGIN}/ai-connect/${TOKEN}`);
    expect(body).toContain(`${APP_ORIGIN}/ai-edit-guide`);
    // 現在の状態の内部取得は http ループバック
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'http://127.0.0.1:8080/api/ai/v1/events/proj-1/setup-status',
    );
  });

  it('無効・期限切れ・失効済みは同じ404で、情報を漏らさない', async () => {
    const res = await GET(requestFor(), paramsFor());
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(body).toContain('この連携URLは使えません');
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain('X-AI-Key');
    const htmlRes = await GET(
      requestFor(undefined, { accept: 'text/html' }),
      paramsFor(),
    );
    expect(htmlRes.status).toBe(404);
    expect(htmlRes.headers.get('content-type')).toContain('text/plain');
    expect(await htmlRes.text()).toBe(body);
  });

  it('トークンの形から外れる値は照合せず404になる', async () => {
    const res = await GET(
      requestFor('https://example.com/ai-connect/a%20b'),
      paramsFor('a b'),
    );
    expect(res.status).toBe(404);
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });

  it('プリフェッチでは404にせず、開いた時刻も記録しない', async () => {
    const res = await GET(
      requestFor(undefined, { 'sec-purpose': 'prefetch' }),
      paramsFor(),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });

  it('HEADでは404にせず、開いた時刻も記録しない', async () => {
    const res = await HEAD(requestFor(), paramsFor());
    expect(res.status).toBe(200);
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });

  it('障害が起きても詳細やトークンを漏らさない', async () => {
    mocks.openAiConnectToken.mockRejectedValue(new Error('firestore down'));
    const res = await GET(requestFor(), paramsFor());
    const body = await res.text();
    expect(res.status).toBe(503);
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain('firestore down');
  });
});
