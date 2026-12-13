// app/api/events/[eventId]/route.test.ts
// DELETE が「主催者本人の確認（requireEventOwner）」を通し、
// 削除できる状態（下書き・終了）でのみ完全削除を実行することを検証する。
// 開催中は 409 で止まり、削除は一切呼ばれない。
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  deleteEventCompletely: vi.fn(),
  getUidFromRequest: vi.fn(),
  passwordChangeBlock: vi.fn(),
  getEvent: vi.fn(),
  updateEvent: vi.fn(),
  resolveAdsOptionEnabled: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  getUidFromRequest: mocks.getUidFromRequest,
  passwordChangeBlock: mocks.passwordChangeBlock,
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
  updateEvent: mocks.updateEvent,
  deleteEventCompletely: mocks.deleteEventCompletely,
}));
vi.mock('@/lib/event-ads', () => ({
  isAdsActionAllowed: (
    action: string,
    input: { adsOptionEnabled: boolean; adsEnabled: boolean },
  ) =>
    input.adsOptionEnabled &&
    (action === 'enable-setting' || input.adsEnabled),
  resolveAdsOptionEnabled: mocks.resolveAdsOptionEnabled,
}));

import { DELETE, PATCH } from './route';

const EVENT_ID = 'event-1';

function deleteRequest() {
  return new Request(`http://localhost/api/events/${EVENT_ID}`, {
    method: 'DELETE',
  });
}

function guardWith(status: string) {
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID, status },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteEventCompletely.mockResolvedValue(undefined);
  mocks.getUidFromRequest.mockResolvedValue('owner-1');
  mocks.passwordChangeBlock.mockResolvedValue(null);
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.resolveAdsOptionEnabled.mockResolvedValue(true);
});

describe('PATCH /api/events/[eventId]（広告設定）', () => {
  function patchRequest(body: Record<string, unknown>) {
    return new Request(`http://localhost/api/events/${EVENT_ID}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  }

  function eventWithAds(adsEnabled: boolean, adsPrice: number | null) {
    return {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      status: 'live',
      finalizedAt: null,
      adsEnabled,
      adsSlots: 5,
      adsPrice,
    };
  }

  it('広告設定を部分更新できる', async () => {
    mocks.getEvent.mockResolvedValue(eventWithAds(false, null));
    const response = await PATCH(
      patchRequest({ adsEnabled: true, adsSlots: 3, adsPrice: 3000 }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      adsEnabled: true,
      adsSlots: 3,
      adsPrice: 3000,
    });
  });

  it('料金なしでは広告を有効にできない', async () => {
    mocks.getEvent.mockResolvedValue(eventWithAds(false, null));
    const response = await PATCH(patchRequest({ adsEnabled: true }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('広告オプション未契約では新たに有効にできない', async () => {
    mocks.getEvent.mockResolvedValue(eventWithAds(false, 3000));
    mocks.resolveAdsOptionEnabled.mockResolvedValue(false);
    const response = await PATCH(patchRequest({ adsEnabled: true }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(403);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('既に有効なら料金だけの変更はオプション状態に依らない', async () => {
    mocks.getEvent.mockResolvedValue(eventWithAds(true, 3000));
    mocks.resolveAdsOptionEnabled.mockResolvedValue(false);
    const response = await PATCH(patchRequest({ adsPrice: 5000 }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, { adsPrice: 5000 });
  });
});

describe('DELETE /api/events/[eventId]', () => {
  it('本人確認で弾かれたらそのエラーを返し、削除しない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(403);
    expect(mocks.deleteEventCompletely).not.toHaveBeenCalled();
  });

  it('開催中は 409 で削除できない', async () => {
    guardWith('live');
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(409);
    expect(mocks.deleteEventCompletely).not.toHaveBeenCalled();
  });

  it('下書きは削除できる', async () => {
    guardWith('draft');
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(mocks.deleteEventCompletely).toHaveBeenCalledWith(EVENT_ID);
  });

  it('終了したイベントは削除できる', async () => {
    guardWith('ended');
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.deleteEventCompletely).toHaveBeenCalledWith(EVENT_ID);
  });

  it('削除処理が失敗したら 500 を返す', async () => {
    guardWith('draft');
    mocks.deleteEventCompletely.mockRejectedValue(new Error('storage error'));
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(500);
  });
});
