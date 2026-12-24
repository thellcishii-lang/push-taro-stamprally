import { describe, expect, it } from 'vitest';
import {
  APP_ORIGIN,
  eventShopApplyUrl,
  eventVisitorUrl,
  resolveAppOrigin,
} from './app-origin';

const EVENT_ID = 'evt_abc123';

describe('来場者ページ URL', () => {
  it('既定では本番 origin の /e/{eventId} になる', () => {
    expect(resolveAppOrigin()).toBe(APP_ORIGIN);
    expect(eventVisitorUrl(EVENT_ID)).toBe(`${APP_ORIGIN}/e/${EVENT_ID}`);
  });

  it('NEXT_PUBLIC_APP_ORIGIN があればそちらを優先し、末尾スラッシュを除く', () => {
    const original = process.env.NEXT_PUBLIC_APP_ORIGIN;
    process.env.NEXT_PUBLIC_APP_ORIGIN = 'https://example.com/';
    try {
      expect(eventVisitorUrl(EVENT_ID)).toBe(
        `https://example.com/e/${EVENT_ID}`,
      );
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_APP_ORIGIN;
      else process.env.NEXT_PUBLIC_APP_ORIGIN = original;
    }
  });
});

describe('参加店の自己登録ページ URL', () => {
  it('既定では本番 origin の /e/{eventId}/apply になる', () => {
    expect(eventShopApplyUrl(EVENT_ID)).toBe(
      `${APP_ORIGIN}/e/${EVENT_ID}/apply`,
    );
  });

  it('NEXT_PUBLIC_APP_ORIGIN があればそちらを優先する', () => {
    const original = process.env.NEXT_PUBLIC_APP_ORIGIN;
    process.env.NEXT_PUBLIC_APP_ORIGIN = 'https://example.com/';
    try {
      expect(eventShopApplyUrl(EVENT_ID)).toBe(
        `https://example.com/e/${EVENT_ID}/apply`,
      );
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_APP_ORIGIN;
      else process.env.NEXT_PUBLIC_APP_ORIGIN = original;
    }
  });
});

describe('resolvePublicOrigin（外部に見せる公開 origin）', () => {
  it('内部ホスト（0.0.0.0:8080）は本番 origin に倒す', async () => {
    const { resolvePublicOrigin } = await import('./app-origin');
    const req = new Request('https://0.0.0.0:8080/ai-connect/token');
    expect(resolvePublicOrigin(req)).toBe(APP_ORIGIN);
  });

  it('転送ヘッダーの公開ホストを優先する', async () => {
    const { resolvePublicOrigin } = await import('./app-origin');
    const req = new Request('https://0.0.0.0:8080/ai-connect/token', {
      headers: {
        'x-forwarded-host':
          new URL(APP_ORIGIN).host,
        'x-forwarded-proto': 'https',
      },
    });
    expect(resolvePublicOrigin(req)).toBe(APP_ORIGIN);
  });

  it('公開ホストの request.url はそのまま使う', async () => {
    const { resolvePublicOrigin } = await import('./app-origin');
    const req = new Request('https://example.com/ai-connect/token');
    expect(resolvePublicOrigin(req)).toBe('https://example.com');
  });

  it('localhost・IP は公開扱いしない', async () => {
    const { resolvePublicOrigin } = await import('./app-origin');
    expect(
      resolvePublicOrigin(new Request('http://localhost:3000/ai-connect/t')),
    ).toBe(APP_ORIGIN);
    expect(
      resolvePublicOrigin(new Request('http://127.0.0.1:8080/ai-connect/t')),
    ).toBe(APP_ORIGIN);
  });
});

describe('resolveInternalOrigin（内部API取得用）', () => {
  it('内部ホスト https://0.0.0.0:8080 は http のループバックに倒す', async () => {
    const { resolveInternalOrigin } = await import('./app-origin');
    expect(
      resolveInternalOrigin(
        new Request('https://0.0.0.0:8080/ai-connect/token/setup-status'),
      ),
    ).toBe('http://127.0.0.1:8080');
  });

  it('公開ホストは https のまま使う', async () => {
    const { resolveInternalOrigin } = await import('./app-origin');
    expect(
      resolveInternalOrigin(
        new Request('https://example.com/ai-connect/token/setup-status'),
      ),
    ).toBe('https://example.com');
  });
});
