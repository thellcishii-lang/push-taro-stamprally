// lib/event-setup-status.test.ts
// ガイド付きセットアップの状況導出:
// - 実データから完了／未完了が導かれる
// - next は必須の未完了を優先する
// - 画像項目は via: 'image' で、チャットで受け取る案内が入る
import { describe, expect, it } from 'vitest';
import type { EventConfig } from './event';
import { deriveSetupStatus, type SetupCounts } from './event-setup-status';

const ZERO_COUNTS: SetupCounts = {
  shops: 0,
  spots: 0,
  advertisers: 0,
  coupons: 0,
  activeCoupons: 0,
  publishedSitePages: 0,
  pushDrafts: 0,
  pushScheduled: 0,
};

function fakeEvent(overrides: Partial<EventConfig> = {}): EventConfig {
  return {
    id: 'evt-1',
    name: 'まる八スタンプラリー',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
    bandDisplayName: null,
    siteDescription: '',
    gourmetDefinition: '',
    heroImageUrl: null,
    topVisual: null,
    topBlocks: [],
    siteNotes: [],
    stampGoalCount: 5,
    stampRewardType: 'free-dish',
    stampBenefitText: '',
    gachaEnabled: false,
    gachaPrizes: [],
    adsEnabled: false,
    adsSlots: 3,
    adsPrice: null,
    adsApplicationEnabled: false,
    couponSettings: { enabled: true, mode: 'immediate' },
    shopMonthlyPrice: null,
    customDomain: null,
    customDomainStatus: null,
    status: 'live',
    ...overrides,
  } as EventConfig;
}

function itemByKey(
  status: ReturnType<typeof deriveSetupStatus>,
  key: string,
) {
  const item = status.items.find((entry) => entry.key === key);
  if (!item) throw new Error(`item not found: ${key}`);
  return item;
}

describe('deriveSetupStatus', () => {
  it('空のプロジェクトでは必須項目が未完了になり、next は最初の必須未完了', () => {
    const status = deriveSetupStatus(fakeEvent(), ZERO_COUNTS, 'https://example.com');
    expect(itemByKey(status, 'name').status).toBe('done');
    expect(itemByKey(status, 'siteDescription').status).toBe('missing');
    expect(itemByKey(status, 'topImage').status).toBe('missing');
    expect(status.next?.key).toBe('siteDescription');
    expect(status.progress.requiredDone).toBe(2); // name + period
    expect(status.links.visitor).toBe('https://example.com/e/evt-1');
    expect(status.links.console).toBe(
      'https://example.com/event-admin/evt-1/settings',
    );
  });

  it('実データがそろうと完了になる（紹介文・画像・クーポン）', () => {
    const status = deriveSetupStatus(
      fakeEvent({
        siteDescription: 'まちを巡るスタンプラリーです',
        gourmetDefinition: '地元食材を使った料理',
        topVisual: { mode: 'single', images: ['https://example.com/hero.jpg'] },
        topBlocks: [
          { type: 'heading-text', level: 2, heading: '楽しみ方', text: '本文' },
        ],
        siteNotes: [{ title: 'お知らせ', body: '本文' }],
      }),
      { ...ZERO_COUNTS, shops: 2, spots: 3, coupons: 1, activeCoupons: 1 },
      'https://example.com/',
    );
    expect(itemByKey(status, 'siteDescription').status).toBe('done');
    expect(itemByKey(status, 'gourmetDefinition').status).toBe('done');
    expect(itemByKey(status, 'topImage').status).toBe('done');
    expect(itemByKey(status, 'exhibitors').status).toBe('done');
    expect(itemByKey(status, 'coupons').status).toBe('done');
    expect(status.next?.key).toBe('gacha'); // 必須は完了、任意の未完了へ進む
  });

  it('画像項目は via=image で、チャットで画像を受け取る案内が入る', () => {
    const status = deriveSetupStatus(fakeEvent(), ZERO_COUNTS, 'https://example.com');
    const topImage = itemByKey(status, 'topImage');
    expect(topImage.via).toBe('image');
    expect(topImage.hint).toContain('チャットに送ってください');
    expect(topImage.hint).toContain('アップロード');
  });

  it('ガチャは有効な等位が無いと未完了扱い', () => {
    const status = deriveSetupStatus(
      fakeEvent({
        gachaEnabled: true,
        gachaPrizes: [{ rank: 1, name: '', probability: 10, stock: null }],
      }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(status, 'gacha').status).toBe('missing');
    const done = deriveSetupStatus(
      fakeEvent({
        gachaEnabled: true,
        gachaPrizes: [{ rank: 1, name: '景品', probability: 10, stock: null }],
      }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(done, 'gacha').status).toBe('done');
  });

  it('広告は有効化と料金設定の両方がそろって完了', () => {
    const noPrice = deriveSetupStatus(
      fakeEvent({ adsEnabled: true, adsPrice: null }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(noPrice, 'ads').status).toBe('missing');
    const priced = deriveSetupStatus(
      fakeEvent({ adsEnabled: true, adsPrice: 10000 }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(priced, 'ads').status).toBe('done');
  });

  it('スタンプ達成の設定は特典クーポンのとき特典文が要る', () => {
    const noText = deriveSetupStatus(
      fakeEvent({ stampRewardType: 'benefit', stampBenefitText: '' }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(noText, 'stamp').status).toBe('missing');
    const withText = deriveSetupStatus(
      fakeEvent({ stampRewardType: 'benefit', stampBenefitText: '特典クーポン' }),
      ZERO_COUNTS,
      'https://example.com',
    );
    expect(itemByKey(withText, 'stamp').status).toBe('done');
  });

  it('特設サイト作成の項目（サイト名・説明ページ・受け入れ・独自ドメイン）が導かれる', () => {
    const status = deriveSetupStatus(fakeEvent(), ZERO_COUNTS, 'https://example.com');
    expect(itemByKey(status, 'siteName').status).toBe('missing');
    expect(itemByKey(status, 'sitePages').status).toBe('missing');
    expect(itemByKey(status, 'acceptance').via).toBe('console');
    const domain = itemByKey(status, 'customDomain');
    expect(domain.status).toBe('missing');
    expect(domain.hint).toContain('申し込み');
    const done = deriveSetupStatus(
      fakeEvent({
        bandDisplayName: 'まる八スタンプラリー',
        shopMonthlyPrice: 3000,
        customDomain: 'rally.example.jp',
        customDomainStatus: 'active',
      }),
      { ...ZERO_COUNTS, publishedSitePages: 2 },
      'https://example.com',
    );
    expect(itemByKey(done, 'siteName').status).toBe('done');
    expect(itemByKey(done, 'sitePages').status).toBe('done');
    expect(itemByKey(done, 'acceptance').status).toBe('done');
    expect(itemByKey(done, 'customDomain').status).toBe('done');
  });

  it('全項目完了なら next は null', () => {
    const status = deriveSetupStatus(
      fakeEvent({
        siteDescription: '紹介文',
        gourmetDefinition: '定義',
        topVisual: { mode: 'single', images: ['https://example.com/a.jpg'] },
        topBlocks: [{ type: 'text', text: '説明' }],
        siteNotes: [{ title: 'お知らせ', body: '本文' }],
        gachaEnabled: true,
        gachaPrizes: [{ rank: 1, name: '景品', probability: 10, stock: null }],
        adsEnabled: true,
        adsPrice: 0,
        bandDisplayName: 'まる八スタンプラリー',
        shopMonthlyPrice: 3000,
        customDomain: 'rally.example.jp',
        customDomainStatus: 'active',
      }),
      {
        shops: 1,
        spots: 1,
        advertisers: 0,
        coupons: 1,
        activeCoupons: 1,
        publishedSitePages: 1,
        pushDrafts: 1,
        pushScheduled: 0,
      },
      'https://example.com',
    );
    expect(status.next).toBeNull();
    expect(status.progress.done).toBe(status.progress.total);
  });
});
