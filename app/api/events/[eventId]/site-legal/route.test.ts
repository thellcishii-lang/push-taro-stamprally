// app/api/events/[eventId]/site-legal/route.test.ts
// 法務ページ API: 現在値とデフォルト・特商法の初期値候補を返すこと、
// 項目ごとに保存できること、電話番号の無い特商法は 400 で保存されない
// ことを検証する。検証・正規化の実体は lib/event-site-legal.ts。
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

const EVENT_ID = 'event-1';

const EVENT = {
  ownerUid: 'owner-1',
  siteLegalTermsText: null,
  siteLegalPrivacyText: null,
  siteLegalFaqItems: null,
  siteLegalTokusho: null,
};

const TOKUSHO = {
  businessName: '森里村観光協会',
  representativeName: '山田太郎',
  address: '埼玉県飯能市森里1-1',
  phone: '042-000-0000',
  email: 'info@example.com',
  additionalNote: null,
};

function callGet() {
  return GET(new Request(`http://localhost/api/events/${EVENT_ID}/site-legal`), {
    params: Promise.resolve({ eventId: EVENT_ID }),
  });
}

function callPut(body: unknown) {
  return PUT(
    new Request(`http://localhost/api/events/${EVENT_ID}/site-legal`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ eventId: EVENT_ID }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({ uid: 'owner-1', event: EVENT });
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.findOrganizerByOwnerUid.mockResolvedValue({
    companyName: '森里村観光協会',
    address: '埼玉県飯能市森里1-1',
    phone: '042-000-0000',
    email: 'info@example.com',
  });
});

describe('GET /api/events/[eventId]/site-legal', () => {
  it('未設定は null で返し、デフォルト文と特商法の初期値候補を添える', async () => {
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.termsText).toBeNull();
    expect(body.privacyText).toBeNull();
    expect(body.faqItems).toBeNull();
    expect(body.tokusho).toBeNull();
    expect(body.defaults.termsText).toContain('利用規約');
    expect(body.defaults.privacyText).toContain('プライバシーポリシー');
    expect(body.defaults.faqItems.length).toBeGreaterThan(0);
    // 契約者レコード（companyName / address / phone / email）が初期値になる
    expect(body.tokushoPrefill).toEqual({
      businessName: '森里村観光協会',
      representativeName: '',
      address: '埼玉県飯能市森里1-1',
      phone: '042-000-0000',
      email: 'info@example.com',
    });
  });
});

describe('PUT /api/events/[eventId]/site-legal', () => {
  it('利用規約だけを保存できる（他の項目には触れない）', async () => {
    const response = await callPut({ termsText: ' 独自の規約 ' });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteLegalTermsText: '独自の規約',
    });
    const body = await response.json();
    expect(body.termsText).toBe('独自の規約');
    expect(body.tokusho).toBeNull();
  });

  it('明示的な null はデフォルトに戻す（未設定化）', async () => {
    const response = await callPut({ privacyText: null });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteLegalPrivacyText: null,
    });
  });

  it('FAQ を保存できる', async () => {
    const response = await callPut({
      faqItems: [{ q: '質問', a: '回答' }],
    });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteLegalFaqItems: [{ q: '質問', a: '回答' }],
    });
  });

  it('特商法は電話番号が無いと 400 で、保存されない', async () => {
    const response = await callPut({
      tokusho: { ...TOKUSHO, phone: '' },
    });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('電話番号は必ずご記入下さい');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('特商法は電話番号があれば保存できる', async () => {
    const response = await callPut({ tokusho: TOKUSHO });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteLegalTokusho: TOKUSHO,
    });
    const body = await response.json();
    expect(body.tokusho).toEqual(TOKUSHO);
  });

  it('項目が無いリクエストは 400', async () => {
    const response = await callPut({});
    expect(response.status).toBe(400);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
