import { describe, expect, it } from 'vitest';
import {
  applyCustomDomain,
  buildCustomDomainHeaders,
  fetchCustomDomainStatus,
  removeCustomDomain,
  CustomDomainHonkeError,
} from './custom-domain-client';
import { computeSignature } from './hmac';
import type { ApiKeyRecord } from './api-keys';

const KEY: ApiKeyRecord = {
  id: 'key_test_1',
  secret: 'test-secret-value',
  label: 'テスト',
  revoked: false,
};

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

function fakeFetch(
  handler: (url: string, init?: RequestInit) => { status: number; body: unknown },
) {
  const calls: RecordedCall[] = [];
  const impl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const { status, body } = handler(url, init);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { impl, calls };
}

const DOMAIN = {
  hostname: 'rally.example.com',
  product: 'stamprally',
  siteId: 'ev1',
  status: 'pending',
  ownerUid: 'uid1',
  apiStatus: null,
  dnsRecords: [],
  lastError: null,
  lastCheckedAt: null,
  verifiedAt: null,
  createdAt: '2026-12-02T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
};

describe('buildCustomDomainHeaders', () => {
  it('HMAC 署名ヘッダーを作る（lib/hmac.ts と一致）', () => {
    const headers = buildCustomDomainHeaders(KEY, '1700000000', '{"a":1}');
    expect(headers['X-Event-Key-Id']).toBe('key_test_1');
    expect(headers['X-Event-Timestamp']).toBe('1700000000');
    expect(headers['X-Event-Signature']).toBe(
      computeSignature(KEY.secret, '1700000000', '{"a":1}'),
    );
  });
});

describe('applyCustomDomain', () => {
  it('本家へ署名付き POST し、domain を返す', async () => {
    const { impl, calls } = fakeFetch(() => ({
      status: 201,
      body: { domain: DOMAIN },
    }));
    const info = await applyCustomDomain(
      { siteId: 'ev1', hostname: 'rally.example.com', ownerUid: 'uid1' },
      { key: KEY, fetchImpl: impl, nowSec: 1700000000 },
    );
    expect(info.hostname).toBe('rally.example.com');
    expect(info.status).toBe('pending');
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url).toBe('https://push-taro.com/api/custom-domains');
    expect(init?.method).toBe('POST');
    const body = init?.body as string;
    expect(JSON.parse(body)).toEqual({
      product: 'stamprally',
      siteId: 'ev1',
      hostname: 'rally.example.com',
      ownerUid: 'uid1',
    });
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Event-Signature']).toBe(
      computeSignature(KEY.secret, '1700000000', body),
    );
  });
  it('ownerUid が無いときは送らない', async () => {
    const { impl, calls } = fakeFetch(() => ({
      status: 200,
      body: { domain: DOMAIN },
    }));
    await applyCustomDomain(
      { siteId: 'ev1', hostname: 'rally.example.com' },
      { key: KEY, fetchImpl: impl, nowSec: 1700000000 },
    );
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({
      product: 'stamprally',
      siteId: 'ev1',
      hostname: 'rally.example.com',
    });
  });
  it('本家の 4xx エラーは status とメッセージを持って投げる', async () => {
    const { impl } = fakeFetch(() => ({
      status: 409,
      body: { error: 'このドメインは別のサイトに登録されています' },
    }));
    await expect(
      applyCustomDomain(
        { siteId: 'ev1', hostname: 'rally.example.com' },
        { key: KEY, fetchImpl: impl },
      ),
    ).rejects.toMatchObject({
      name: 'CustomDomainHonkeError',
      status: 409,
      message: 'このドメインは別のサイトに登録されています',
    });
  });
});

describe('fetchCustomDomainStatus', () => {
  it('空ボディで署名して GET し、domain を返す', async () => {
    const { impl, calls } = fakeFetch(() => ({
      status: 200,
      body: { domain: { ...DOMAIN, status: 'active' } },
    }));
    const info = await fetchCustomDomainStatus('rally.example.com', {
      key: KEY,
      fetchImpl: impl,
      nowSec: 1700000000,
    });
    expect(info?.status).toBe('active');
    const { url, init } = calls[0];
    expect(url).toBe(
      'https://push-taro.com/api/custom-domains?hostname=rally.example.com',
    );
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Event-Signature']).toBe(
      computeSignature(KEY.secret, '1700000000', ''),
    );
  });
  it('404 は null（未登録）', async () => {
    const { impl } = fakeFetch(() => ({
      status: 404,
      body: { error: 'ドメインが見つかりません' },
    }));
    await expect(
      fetchCustomDomainStatus('none.example.com', {
        key: KEY,
        fetchImpl: impl,
      }),
    ).resolves.toBeNull();
  });
});

describe('removeCustomDomain', () => {
  it('署名付き DELETE し、apiDeleted を返す', async () => {
    const { impl, calls } = fakeFetch(() => ({
      status: 200,
      body: { ok: true, status: 'disabled', apiDeleted: true },
    }));
    const result = await removeCustomDomain('rally.example.com', {
      key: KEY,
      fetchImpl: impl,
      nowSec: 1700000000,
    });
    expect(result).toEqual({ apiDeleted: true });
    const { url, init } = calls[0];
    expect(url).toBe('https://push-taro.com/api/custom-domains');
    expect(init?.method).toBe('DELETE');
    expect(JSON.parse(init?.body as string)).toEqual({
      hostname: 'rally.example.com',
    });
  });
});

describe('署名キーが無い場合', () => {
  it('fetch を呼ばずにエラーを投げる', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: {} }));
    await expect(
      applyCustomDomain(
        { siteId: 'ev1', hostname: 'rally.example.com' },
        { key: null, fetchImpl: impl },
      ),
    ).rejects.toBeInstanceOf(CustomDomainHonkeError);
    expect(calls).toHaveLength(0);
  });
});
