// app/ai-connect/[key]/route.test.ts
// AI連携URL（/ai-connect/{token}、ワンタイム・24時間）:
// - 未消費トークンでは、元の接続メッセージそのものが返る
//   （見出し・ガイド全文など余分なものは足さない。Accept: text/html
//   には同じ本文を <pre> に入れた最小HTMLで返す）
// - 消費済み・期限切れ・失効済み・存在しない（消費で引けない）ものは
//   理由を区別しない 404 で、トークンやプロジェクト情報を漏らさない
// - HEAD とプリフェッチでは消費しない
// - noindex / no-store 等のヘッダが付く
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  consumeAiConnectToken: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/ai-connect-token', () => ({
  consumeAiConnectToken: mocks.consumeAiConnectToken,
}));

import { GET, HEAD } from './route';
import {
  buildAiConnectionMessage,
  buildExhibitorAiConnectionMessage,
} from '@/lib/event-ai-edit-guide';

function requestFor(token: string, headers?: Record<string, string>) {
  return new Request(`https://example.com/ai-connect/${token}`, { headers });
}

function paramsFor(token: string) {
  return { params: Promise.resolve({ key: token }) };
}

beforeEach(() => {
  mocks.consumeAiConnectToken.mockReset();
  mocks.consumeAiConnectToken.mockResolvedValue(null);
});

describe('GET /ai-connect/[key]', () => {
  it('主催者の未消費トークンでは接続メッセージそのものが返る', async () => {
    mocks.consumeAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'proj-1',
      exhibitorId: null,
      keyId: 'aikey_1',
      key: 'issued-key',
    });

    const res = await GET(requestFor('good-token'), paramsFor('good-token'));
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    // 本文は元の接続メッセージと完全一致（余分な見出し・注意書き・
    // ガイド全文は足さない）
    expect(body).toBe(
      buildAiConnectionMessage({
        origin: 'https://example.com',
        eventId: 'proj-1',
        key: 'issued-key',
      }),
    );
    expect(body).toContain('https://example.com/ai-edit-guide');
    expect(body).toContain('- プロジェクトID: proj-1');
    expect(body).toContain(
      '- APIのベースURL: https://example.com/api/ai/v1/events/proj-1',
    );
    expect(body).toContain(
      '- セットアップ状況（最初に取得）: https://example.com/api/ai/v1/events/proj-1/setup-status',
    );
    expect(body).toContain('- 認証ヘッダ: X-AI-Key: issued-key');
    expect(body).toContain('はじめの進め方（ガイド付きセットアップ）');
    expect(body).not.toContain('このページは1度だけ開けます');
    expect(body).not.toContain('/api/ai/v1/events/{eventId}');
    expect(body).not.toContain('good-token');
  });

  it('参加店・協賛の未消費トークンでは接続メッセージそのものが返る', async () => {
    mocks.consumeAiConnectToken.mockResolvedValue({
      kind: 'exhibitor',
      eventId: 'proj-1',
      exhibitorId: 'shop-1',
      exhibitorKind: 'advertiser',
      keyId: 'aikey_2',
      key: 'issued-shop-key',
    });

    const res = await GET(requestFor('shop-token'), paramsFor('shop-token'));
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    // 本文は元の接続メッセージ（協賛の文面）と完全一致
    expect(body).toBe(
      buildExhibitorAiConnectionMessage({
        origin: 'https://example.com',
        kind: 'advertiser',
        key: 'issued-shop-key',
        eventId: 'proj-1',
        exhibitorId: 'shop-1',
      }),
    );
    expect(body).toContain('私の広告');
    expect(body).toContain('- プロジェクトID: proj-1');
    expect(body).toContain('- 参加店・協賛ID: shop-1');
    expect(body).toContain('https://example.com/api/ai/v1/me');
    expect(body).toContain('- 認証ヘッダ: X-AI-Key: issued-shop-key');
    expect(body).toContain('ページ作りの進め方（基本形）');
    expect(body).not.toContain('このページは1度だけ開けます');
    // 主催者用ベースURL（プロジェクトID入り）は出さない
    expect(body).not.toContain('/api/ai/v1/events/proj-1');
  });

  it('Accept: text/html には同じ本文をHTMLで返し、本文はエスケープされる', async () => {
    mocks.consumeAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'proj-1',
      exhibitorId: null,
      keyId: 'aikey_1',
      key: 'key<with>&"chars"',
    });
    const res = await GET(
      requestFor('good-token', { accept: 'text/html,application/xhtml+xml' }),
      paramsFor('good-token'),
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(body).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(body).toContain('X-AI-Key: key&lt;with&gt;&amp;&quot;chars&quot;');
    expect(body).not.toContain('key<with>');
    expect(body).toContain(
      'https://example.com/api/ai/v1/events/proj-1/setup-status',
    );
    // <pre> の中身は平文の接続メッセージと同一（エスケープのみ）
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'proj-1',
      key: 'key<with>&"chars"',
    });
    const pre = body.match(/<pre>([\s\S]*)<\/pre>/)?.[1] ?? '';
    const unescaped = pre
      .replaceAll('&quot;', '"')
      .replaceAll('&gt;', '>')
      .replaceAll('&lt;', '<')
      .replaceAll('&amp;', '&');
    expect(unescaped).toBe(message);
  });

  it('消費済み・期限切れ・失効済みは同じ404で、情報を漏らさない', async () => {
    const res = await GET(
      requestFor('used-or-expired-token'),
      paramsFor('used-or-expired-token'),
    );
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(body).toContain('この連携URLは使えません');
    expect(body).not.toContain('used-or-expired-token');
    expect(body).not.toContain('X-AI-Key');
    expect(body).not.toContain('/api/ai/v1/events/');
    // HTMLで取りに来ても404は同じ平文（理由を区別しない）
    const htmlRes = await GET(
      requestFor('used-or-expired-token', { accept: 'text/html' }),
      paramsFor('used-or-expired-token'),
    );
    expect(htmlRes.status).toBe(404);
    expect(htmlRes.headers.get('content-type')).toContain('text/plain');
    expect(await htmlRes.text()).toBe(body);
  });

  it('トークンの形から外れる値は消費せず404になる', async () => {
    const res = await GET(requestFor('a%20b'), paramsFor('a b'));
    expect(res.status).toBe(404);
    expect(mocks.consumeAiConnectToken).not.toHaveBeenCalled();
  });

  it('プリフェッチでは消費せず404になる', async () => {
    const res = await GET(
      requestFor('good-token', { 'sec-purpose': 'prefetch' }),
      paramsFor('good-token'),
    );
    expect(res.status).toBe(404);
    expect(mocks.consumeAiConnectToken).not.toHaveBeenCalled();
  });

  it('HEADでは消費しない', async () => {
    const res = await HEAD();
    expect(res.status).toBe(404);
    expect(mocks.consumeAiConnectToken).not.toHaveBeenCalled();
  });

  it('消費で障害が起きても詳細やトークンを漏らさない', async () => {
    mocks.consumeAiConnectToken.mockRejectedValue(
      new Error('firestore down'),
    );
    const res = await GET(requestFor('some-token'), paramsFor('some-token'));
    const body = await res.text();
    expect(res.status).toBe(503);
    expect(body).not.toContain('some-token');
    expect(body).not.toContain('firestore down');
  });
});
