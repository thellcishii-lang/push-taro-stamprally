import { describe, expect, it } from 'vitest';
import {
  summarizePushHistory,
  type PushHistoryCampaign,
} from './push-history-summary';

function campaign(
  overrides: Partial<PushHistoryCampaign>,
): PushHistoryCampaign {
  return {
    id: 'c1',
    title: 'お知らせ',
    body: '本文',
    status: 'sent',
    sentAt: '2026-12-22T01:00:00.000Z',
    sentCount: 10,
    error: null,
    createdAt: '2026-12-22T01:00:00.000Z',
    ...overrides,
  };
}

describe('summarizePushHistory', () => {
  it('送信済み・失敗だけを数え、送信数を積み上げる', () => {
    const summary = summarizePushHistory([
      campaign({ id: 'a', sentCount: 120 }),
      campaign({ id: 'b', sentCount: 30, sentAt: '2026-12-22T02:00:00.000Z' }),
      campaign({ id: 'c', status: 'failed', sentCount: null, error: 'x' }),
      campaign({ id: 'd', status: 'scheduled', sentAt: null, sentCount: null }),
      campaign({ id: 'e', status: 'draft', sentAt: null, sentCount: null }),
    ]);
    expect(summary.sentCampaigns).toBe(2);
    expect(summary.failedCampaigns).toBe(1);
    expect(summary.totalSentCount).toBe(150);
    expect(summary.recent.map((c) => c.id)).toEqual(['b', 'a', 'c']);
  });

  it('直近は上限件数まで新しい順に返す', () => {
    const campaigns = Array.from({ length: 8 }, (_, i) =>
      campaign({
        id: `c${i}`,
        sentAt: `2026-12-22T0${i}:00:00.000Z`,
        createdAt: `2026-12-22T0${i}:00:00.000Z`,
      }),
    );
    const summary = summarizePushHistory(campaigns);
    expect(summary.recent).toHaveLength(5);
    expect(summary.recent[0].id).toBe('c7');
  });

  it('履歴が無ければゼロで返す', () => {
    expect(summarizePushHistory([])).toEqual({
      sentCampaigns: 0,
      failedCampaigns: 0,
      totalSentCount: 0,
      recent: [],
    });
  });
});
