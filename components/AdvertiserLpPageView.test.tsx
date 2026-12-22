// @vitest-environment jsdom
// components/AdvertiserLpPageView.test.tsx
// 広告主ページのLP風描画:
// - スロットが埋まっている段だけが出て、空の段は見出しごと出ないこと
// - 料金プランの価格表示（割引前→価格／おすすめ）
// - CTA（公式リンク）と掲載中の広告が出ること
import { describe, it, expect, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdvertiserLpPageView from './AdvertiserLpPageView';
import type { PublicAdvertiserView } from './AdvertiserViews';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

async function render(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

const FULL_ADVERTISER: PublicAdvertiserView = {
  exhibitorId: 'adv1',
  name: 'ゆの里温泉',
  description: '飯能の山あいにある温泉施設です。',
  imageUrl: 'https://example.com/onsen.jpg',
  linkUrl: 'https://example.com/yunosato',
  pageStyle: 'lp',
  lpPage: {
    catchCopy: '山あいの湯で、ほっと一息。',
    shop: null,
    advertiser: {
      benefits: [
        {
          title: '源泉かけ流し',
          body: '加水なしの源泉をそのまま注いでいます。',
          imageUrl: 'https://example.com/bath.jpg',
          dataTags: ['泉温42℃'],
        },
      ],
      plans: [
        {
          name: '日帰り入浴',
          description: 'タオル付き',
          price: 900,
          priceBefore: 1100,
          unit: '1名',
          recommended: true,
        },
        {
          name: '宿泊プラン',
          description: '朝食付き',
          price: 12000,
          priceBefore: null,
          unit: '1名',
          recommended: false,
        },
      ],
      access: {
        transport: '飯能駅からバス15分',
        busTimes: '送迎バス 10:00 / 15:00',
        hours: '10:00〜21:00',
      },
      cta: {
        heading: 'ご予約はこちら',
        body: '当日予約も受け付けています。',
        buttonLabel: '予約する',
        buttonUrl: 'https://example.com/yunosato/reserve',
      },
    },
  },
  ad: {
    exhibitorId: 'adv1',
    shopName: 'ゆの里温泉',
    isSponsor: true,
    imageUrl: 'https://example.com/ad.jpg',
    title: '冬の温泉まつり',
    text: '入浴料100円引き',
    linkUrl: 'https://example.com/yunosato',
    pageStyle: 'lp',
  },
};

describe('AdvertiserLpPageView（スロットあり）', () => {
  it('ヒーロー・ご紹介・魅力・料金プラン・アクセス・広告・CTAを出す', async () => {
    const { container, root } = await render(
      <AdvertiserLpPageView
        eventId="event-1"
        locale="ja"
        eventName="飯能カレープロジェクト"
        advertiser={FULL_ADVERTISER}
      />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('ゆの里温泉');
    expect(text).toContain('山あいの湯で、ほっと一息。');
    expect(text).toContain('ご紹介');
    expect(text).toContain('飯能の山あいにある温泉施設です。');
    expect(text).toContain('魅力・特長');
    expect(text).toContain('源泉かけ流し');
    expect(text).toContain('泉温42℃');
    expect(text).toContain('料金プラン');
    expect(text).toContain('日帰り入浴');
    expect(text).toContain('900円');
    expect(text).toContain('1,100円');
    expect(text).toContain('おすすめ');
    expect(text).toContain('アクセス');
    expect(text).toContain('飯能駅からバス15分');
    expect(text).toContain('送迎バス 10:00 / 15:00');
    expect(text).toContain('掲載中の広告');
    expect(text).toContain('冬の温泉まつり');
    expect(text).toContain('ご予約はこちら');
    expect(text).toContain('予約する');
    expect(
      container.querySelector(
        'a[href="https://example.com/yunosato/reserve"]',
      ),
    ).not.toBeNull();
    root.unmount();
  });

  it('空の段は見出しごと出ない', async () => {
    const advertiser: PublicAdvertiserView = {
      ...FULL_ADVERTISER,
      description: '',
      lpPage: {
        catchCopy: '山あいの湯で、ほっと一息。',
        shop: null,
        advertiser: {
          benefits: [],
          plans: [],
          access: { transport: '', busTimes: '', hours: '' },
          cta: { heading: '', body: '', buttonLabel: '', buttonUrl: null },
        },
      },
      ad: null,
    };
    const { container, root } = await render(
      <AdvertiserLpPageView
        eventId="event-1"
        locale="ja"
        eventName="飯能カレープロジェクト"
        advertiser={advertiser}
      />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('ゆの里温泉');
    expect(text).not.toContain('ご紹介');
    expect(text).not.toContain('魅力・特長');
    expect(text).not.toContain('料金プラン');
    expect(text).not.toContain('掲載中の広告');
    root.unmount();
  });
});
