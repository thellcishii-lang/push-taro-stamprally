// app/api/ai/v1/me/coupons/route.test.ts
// 参加店の自分専用キーのクーポン API（一覧・作成）:
// - GET は自店のクーポンだけ（承認待ち・支払い待ちも含む）を、
//   プロジェクトのクーポン投稿設定・自分のクーポン可・発行手数料と
//   一緒に返す
// - POST（作成）は店舗専用ページと同じ投稿方式の判定
//   （evaluateShopCouponSubmission の実物）に従う: そのまま公開は
//   即公開、承認制は承認待ち、課金はクーポン可の参加店だけ・承認待ち、
//   課金で未入金は 403、全体オフは作成できない
// - 発行手数料が有料の作成は確認カード必須（confirmed: true が無いと
//   409）。確認済みなら支払い待ちで作られ支払いページが返る
// - 協賛アカウントは使えない（403）
// - 上限チェックは createCoupon 側のエラーをそのまま返す
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  recordAiEditLog: vi.fn(),
  listCoupons: vi.fn(),
  createCoupon: vi.fn(),
  isShopListedForCharges: vi.fn(),
  resolveAdAvailability: vi.fn(),
  startOneTimeCharge: vi.fn(),
  setCouponChargeSession: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...actual,
    listCoupons: mocks.listCoupons,
    createCoupon: mocks.createCoupon,
  };
});
vi.mock('@/lib/event-ads', () => ({
  resolveAdAvailability: mocks.resolveAdAvailability,
}));
vi.mock('@/lib/event-charges', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-charges')>();
  return {
    ...actual,
    isShopListedForCharges: mocks.isShopListedForCharges,
    startOneTimeCharge: mocks.startOneTimeCharge,
    setCouponChargeSession: mocks.setCouponChargeSession,
  };
});

import { GET, POST } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR = {
  id: 'exhibitor-1',
  kind: 'shop',
  name: 'テスト食堂',
  email: 'shop@example.com',
  address: null,
  hasAccessCode: true,
  lang: 'ja',
  source: 'admin',
  delistedAt: null,
  closedAt: null,
  couponPaid: false,
};

function coupon(overrides: Record<string, unknown> = {}) {
  return {
    id: 'coupon-1',
    exhibitorId: EXHIBITOR.id,
    exhibitorName: EXHIBITOR.name,
    title: '大盛り無料',
    description: '',
    titleI18n: {},
    descriptionI18n: {},
    keywords: [],
    active: true,
    issuedBy: 'shop',
    paymentPending: false,
    feeAmount: null,
    approvalStatus: 'approved',
    ...overrides,
  };
}

function guardWith(
  couponSettings: unknown,
  exhibitor = EXHIBITOR,
  couponIssuePrice: number | null = null,
) {
  return {
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: EVENT_ID,
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      couponSettings,
      couponIssuePrice,
    },
    exhibitor,
  };
}

function getRequest() {
  return new Request('http://localhost/api/ai/v1/me/coupons', {
    headers: { 'X-AI-Key': 'secret' },
  });
}

function postRequest(body: unknown) {
  return new Request('http://localhost/api/ai/v1/me/coupons', {
    method: 'POST',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireExhibitorAiKey.mockResolvedValue(
    guardWith({ enabled: true, mode: 'immediate' }),
  );
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.listCoupons.mockResolvedValue([]);
  mocks.isShopListedForCharges.mockResolvedValue(true);
  mocks.createCoupon.mockImplementation(
    async (_eventId: string, input: Record<string, unknown>) => ({
      ...coupon(),
      id: 'coupon-new',
      title: input.title,
      paymentPending: input.paymentPending === true,
      feeAmount: (input.feeAmount as number | null) ?? null,
      approvalStatus: input.approvalStatus ?? 'approved',
      active:
        input.approvalStatus === 'approved' && input.paymentPending !== true,
    }),
  );
});

describe('GET /api/ai/v1/me/coupons', () => {
  it('自店のクーポンだけ（承認待ちも含む）を返し、他店のものは出さない', async () => {
    mocks.listCoupons.mockResolvedValue([
      coupon(),
      coupon({ id: 'coupon-2', approvalStatus: 'pending', title: '承認待ち' }),
      coupon({ id: 'coupon-3', exhibitorId: 'exhibitor-2', title: '他店' }),
    ]);
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.coupons.map((c: { id: string }) => c.id)).toEqual([
      'coupon-1',
      'coupon-2',
    ]);
    expect(body.coupons[1].approvalStatus).toBe('pending');
  });

  it('クーポン投稿設定・自分のクーポン可・発行手数料を一緒に返す', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith(
        { enabled: true, mode: 'paid' },
        { ...EXHIBITOR, couponPaid: true },
        500,
      ),
    );
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.couponSettings).toEqual({ enabled: true, mode: 'paid' });
    expect(body.couponPaid).toBe(true);
    expect(body.fee).toBe(500);
  });

  it('協賛アカウントは 403', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith(
        { enabled: true, mode: 'immediate' },
        { ...EXHIBITOR, kind: 'advertiser' },
      ),
    );
    const response = await GET(getRequest());
    expect(response.status).toBe(403);
    expect(mocks.listCoupons).not.toHaveBeenCalled();
  });

  it('キーが不正ならガードの 401 をそのまま返す', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue({
      error: NextResponse.json(
        { error: 'キーが正しくありません。' },
        { status: 401 },
      ),
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(401);
    expect(mocks.listCoupons).not.toHaveBeenCalled();
  });
});

describe('POST /api/ai/v1/me/coupons（自店クーポンの作成）', () => {
  it('そのまま公開（immediate）は即公開で作る', async () => {
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        exhibitorId: EXHIBITOR.id,
        title: '大盛り無料',
        issuedBy: 'shop',
        approvalStatus: 'approved',
        paymentPending: false,
      }),
    );
    const body = await response.json();
    expect(body.coupon.active).toBe(true);
    expect(body.checkoutUrl).toBeNull();
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ keyId: 'exkey_1', action: 'create' }),
    );
  });

  it('取得・使用期間を指定して作れる（未指定の期間は制限なし）', async () => {
    const response = await POST(
      postRequest({
        title: '先行取得クーポン',
        claimFrom: '2026-12-01',
        claimUntil: '2026-12-31',
        useFrom: '2027-01-01',
        useUntil: '2027-01-31',
      }),
    );
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        claimFrom: '2026-12-01',
        claimUntil: '2026-12-31',
        useFrom: '2027-01-01',
        useUntil: '2027-01-31',
      }),
    );
  });

  it('承認制（approval）は承認待ちで作る', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: true, mode: 'approval' }),
    );
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ approvalStatus: 'pending' }),
    );
    const body = await response.json();
    expect(body.coupon.approvalStatus).toBe('pending');
    expect(body.coupon.active).toBe(false);
  });

  it('課金（paid）はクーポン可の参加店が作れて、承認待ちになる', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith(
        { enabled: true, mode: 'paid' },
        { ...EXHIBITOR, couponPaid: true },
      ),
    );
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ approvalStatus: 'pending' }),
    );
  });

  it('課金（paid）で未入金の参加店は 403 で作れない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: true, mode: 'paid' }),
    );
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(403);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('全体オフは 403 で作れない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: false, mode: 'immediate' }),
    );
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(403);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('掲載中でない参加店は 403 で作れない', async () => {
    mocks.isShopListedForCharges.mockResolvedValue(false);
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(403);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('発行手数料が有料なら確認（confirmed: true）が無いと 409 で作れない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: true, mode: 'immediate' }, EXHIBITOR, 500),
    );
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.confirmationRequired).toBe(true);
    expect(body.fee).toBe(500);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('発行手数料が有料でも確認済みなら支払い待ちで作られ支払いページが返る', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: true, mode: 'immediate' }, EXHIBITOR, 500),
    );
    mocks.resolveAdAvailability.mockResolvedValue({
      available: true,
      organizer: { contractId: 'contract-1' },
    });
    mocks.startOneTimeCharge.mockResolvedValue({
      ok: true,
      sessionId: 'cs_1',
      checkoutUrl: 'https://checkout.example/cs_1',
    });
    mocks.setCouponChargeSession.mockResolvedValue(undefined);
    const response = await POST(
      postRequest({ title: '大盛り無料', confirmed: true }),
    );
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ paymentPending: true, feeAmount: 500 }),
    );
    const body = await response.json();
    expect(body.checkoutUrl).toBe('https://checkout.example/cs_1');
    expect(body.coupon.paymentPending).toBe(true);
  });

  it('上限到達は createCoupon のエラーをそのまま返す', async () => {
    mocks.createCoupon.mockRejectedValue(
      new Error('クーポンはイベント全体で最大100件までです'),
    );
    const response = await POST(postRequest({ title: '大盛り無料' }));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('最大100件');
  });

  it('タイトルが無ければ 400', async () => {
    const response = await POST(postRequest({ title: '  ' }));
    expect(response.status).toBe(400);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });
});
