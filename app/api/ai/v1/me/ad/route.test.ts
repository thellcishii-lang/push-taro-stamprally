// app/api/ai/v1/me/ad/route.test.ts
// 協賛の自分専用キーによる広告API:
// - PUT は下書き（申請中の版）を作るだけで、掲載中の版は変わらない
//   （公開は主催者の承認を経てから。承認系の関数は呼ばれない）
// - 参加店（kind 'shop'）のキーでは使えない（403）
// - 広告が受け付けられていないプロジェクトでは 403
// - タイトル無しなどの不正な内容は 400 で、保存もされない
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  getShopAd: vi.fn(),
  getAdPlacement: vi.fn(),
  resolveAdsOptionEnabled: vi.fn(),
  submitShopAd: vi.fn(),
  approveShopAd: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-ads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-ads')>();
  return {
    ...actual,
    getShopAd: mocks.getShopAd,
    getAdPlacement: mocks.getAdPlacement,
    resolveAdsOptionEnabled: mocks.resolveAdsOptionEnabled,
    submitShopAd: mocks.submitShopAd,
    approveShopAd: mocks.approveShopAd,
  };
});
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, PUT } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';

const LIVE_CONTENT = {
  imageUrl: null,
  title: '掲載中の広告',
  text: '掲載中の本文',
  linkUrl: null,
};
const NEW_CONTENT = {
  imageUrl: 'https://example.com/ad.jpg',
  title: '新しい広告',
  text: '新しい本文',
  linkUrl: 'https://example.com',
};

let adDoc: {
  live: typeof LIVE_CONTENT | null;
  pending: typeof NEW_CONTENT | null;
  pendingSubmittedAt: string | null;
  approvedAt: string | null;
  lastRejectedAt: string | null;
};

function guard(kind: 'shop' | 'advertiser', adsEnabled = true) {
  return {
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: EVENT_ID,
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      adsEnabled,
      adsPrice: 5000,
    },
    exhibitor: { id: EXHIBITOR_ID, kind, name: '協賛社A' },
  };
}

function putRequest(body: unknown) {
  return new Request('http://localhost/api/ai/v1/me/ad', {
    method: 'PUT',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  adDoc = {
    live: LIVE_CONTENT,
    pending: null,
    pendingSubmittedAt: null,
    approvedAt: '2026-12-20T00:00:00.000Z',
    lastRejectedAt: null,
  };
  mocks.requireExhibitorAiKey.mockResolvedValue(guard('advertiser'));
  mocks.getShopAd.mockImplementation(async () => adDoc);
  mocks.getAdPlacement.mockResolvedValue({ status: 'active' });
  mocks.resolveAdsOptionEnabled.mockResolvedValue(true);
  mocks.submitShopAd.mockImplementation(
    async (
      _db: unknown,
      _eventId: string,
      _exhibitorId: string,
      content: typeof NEW_CONTENT,
    ) => {
      adDoc = {
        ...adDoc,
        pending: content,
        pendingSubmittedAt: '2026-12-25T00:00:00.000Z',
      };
      return { ok: true, ad: adDoc };
    },
  );
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('PUT /api/ai/v1/me/ad', () => {
  it('下書き（申請中）だけが作られ、掲載中の版は変わらない', async () => {
    const res = await PUT(putRequest(NEW_CONTENT));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ad: {
        live: typeof LIVE_CONTENT | null;
        pending: typeof NEW_CONTENT | null;
      };
    };
    expect(mocks.submitShopAd).toHaveBeenCalledTimes(1);
    expect(mocks.submitShopAd).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      EXHIBITOR_ID,
      expect.objectContaining({ title: '新しい広告' }),
    );
    expect(mocks.approveShopAd).not.toHaveBeenCalled();
    expect(json.ad.pending?.title).toBe('新しい広告');
    expect(json.ad.live?.title).toBe('掲載中の広告');
    expect(mocks.recordAiEditLog).toHaveBeenCalledTimes(1);
  });

  it('参加店（shop）のキーでは 403 で、保存もされない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('shop'));
    const res = await PUT(putRequest(NEW_CONTENT));
    expect(res.status).toBe(403);
    expect(mocks.submitShopAd).not.toHaveBeenCalled();
  });

  it('広告を受け付けていないプロジェクトでは 403', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('advertiser', false));
    const res = await PUT(putRequest(NEW_CONTENT));
    expect(res.status).toBe(403);
    expect(mocks.submitShopAd).not.toHaveBeenCalled();
  });

  it('タイトルが空なら 400 で、保存もされない', async () => {
    const res = await PUT(putRequest({ ...NEW_CONTENT, title: ' ' }));
    expect(res.status).toBe(400);
    expect(mocks.submitShopAd).not.toHaveBeenCalled();
  });
});

describe('GET /api/ai/v1/me/ad', () => {
  it('自分の広告の状態（掲載中・申請中）が返る', async () => {
    const res = await GET(
      new Request('http://localhost/api/ai/v1/me/ad', {
        headers: { 'X-AI-Key': 'secret' },
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ad: { live: typeof LIVE_CONTENT | null };
      published: boolean;
    };
    expect(json.ad.live?.title).toBe('掲載中の広告');
    expect(json.published).toBe(true);
  });
});
