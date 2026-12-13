// app/api/ai/v1/events/[eventId]/advertisers/[exhibitorId]/approve/route.test.ts
// AI編集の広告承認: 主催者の確認（confirmed: true）が無ければ実行せず
// 対象内容を返し、確認があれば承認できてログが残ることを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getExhibitor: vi.fn(),
  approveShopAd: vi.fn(),
  getShopAd: vi.fn(),
  isAdsActionAllowed: vi.fn(),
  resolveAdsOptionEnabled: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: { __db: true } }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
}));
vi.mock('@/lib/event-ads', () => ({
  approveShopAd: mocks.approveShopAd,
  getShopAd: mocks.getShopAd,
  isAdsActionAllowed: mocks.isAdsActionAllowed,
  resolveAdsOptionEnabled: mocks.resolveAdsOptionEnabled,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'adv-1';
const PENDING = {
  imageUrl: null,
  title: '広告タイトル',
  text: '本文',
  linkUrl: null,
};

function callApprove(body: unknown) {
  return POST(
    new Request(
      `http://localhost/api/ai/v1/events/${EVENT_ID}/advertisers/${EXHIBITOR_ID}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    ),
    {
      params: Promise.resolve({
        eventId: EVENT_ID,
        exhibitorId: EXHIBITOR_ID,
      }),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'key-1',
    keyLabel: 'テストキー',
    event: { id: EVENT_ID, ownerUid: 'owner-1', adsEnabled: true },
  });
  mocks.getExhibitor.mockResolvedValue({
    id: EXHIBITOR_ID,
    name: '協賛企業',
    kind: 'advertiser',
  });
  mocks.getShopAd.mockResolvedValue({
    live: null,
    pending: PENDING,
    pendingSubmittedAt: '2026-12-13T00:00:00.000Z',
    approvedAt: null,
    lastRejectedAt: null,
  });
  mocks.resolveAdsOptionEnabled.mockResolvedValue(true);
  mocks.isAdsActionAllowed.mockReturnValue(true);
  mocks.approveShopAd.mockResolvedValue({
    ok: true,
    ad: {
      live: PENDING,
      pending: null,
      pendingSubmittedAt: null,
      approvedAt: '2026-12-13T01:00:00.000Z',
      lastRejectedAt: null,
    },
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST（広告の承認）', () => {
  it('確認が無ければ 409 で対象内容を返し、承認しない', async () => {
    const res = await callApprove({});
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.confirmationRequired).toBe(true);
    expect(data.pendingAd).toEqual(PENDING);
    expect(mocks.approveShopAd).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('confirmed: true で承認できてログが残る', async () => {
    const res = await callApprove({ confirmed: true });
    expect(res.status).toBe(200);
    expect(mocks.approveShopAd).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      EXHIBITOR_ID,
    );
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({
        target: `advertisers/${EXHIBITOR_ID}/approve`,
      }),
    );
  });

  it('参加店（shop）には使えない（404）', async () => {
    mocks.getExhibitor.mockResolvedValue({
      id: EXHIBITOR_ID,
      name: '店A',
      kind: 'shop',
    });
    const res = await callApprove({ confirmed: true });
    expect(res.status).toBe(404);
    expect(mocks.approveShopAd).not.toHaveBeenCalled();
  });
});
