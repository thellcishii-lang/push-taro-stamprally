// @vitest-environment jsdom
// components/ShopLpPageView.test.tsx
// お店ページのLP風描画:
// - スロットが埋まっている段だけが出て、空の段は見出しごと出ないこと
// - メニューの価格表示（元価格→クーポン価格＋引き額／価格のみ／価格なし）
// - クーポンがあるときだけ下部固定バーが出ること
// - LPスロットが無いときはプロフィールのメニュー・営業時間・住所で補うこと
import { describe, it, expect, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ShopLpPageView, { type ShopLpCoupon } from './ShopLpPageView';
import { emptyShopProfile, type PublicShop } from '@/lib/event-shop';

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

const FULL_SHOP: PublicShop = {
  exhibitorId: 'shop1',
  name: 'たこ焼き八福',
  kind: 'shop',
  checkpointNumber: null,
  topFeatured: false,
  pageStyle: 'lp',
  profile: {
    ...emptyShopProfile(),
    displayName: 'たこ焼き八福',
    description: '紹介文です',
    coverImageUrl: 'https://example.com/hero.jpg',
    hoursText: '10:00〜20:00',
    address: '飯能市本町1-1',
    phone: '042-000-0000',
    links: [{ label: 'Instagram', url: 'https://instagram.com/example' }],
  },
  lpPage: {
    catchCopy: '外はカリッと、中はとろ〜り。',
    shop: {
      sellingPoints: [
        { title: '出汁が決め手', text: '鰹と昆布の自家製出汁' },
        { title: '焼きたて提供', text: '注文ごとに焼き上げ' },
      ],
      menuItems: [
        {
          name: '八福たこ焼き 8個',
          description: '看板メニューです',
          price: 600,
          couponPrice: 500,
          imageUrl: 'https://example.com/menu.jpg',
          badge: '人気 No.1',
        },
        {
          name: 'ねぎポン酢たこ焼き',
          description: 'さっぱり味',
          price: 650,
          couponPrice: null,
          imageUrl: null,
          badge: '',
        },
        {
          name: '価格なし商品',
          description: '説明だけの商品',
          price: null,
          couponPrice: null,
          imageUrl: null,
          badge: '',
        },
      ],
      story: {
        quote: '焼きたてをお渡しします。',
        body: '地元で12年続けています。',
        ownerName: '店主 八福健一',
        imageUrl: null,
      },
      galleryImages: [
        'https://example.com/g1.jpg',
        'https://example.com/g2.jpg',
      ],
      shopInfo: {
        hours: '9:00〜17:00',
        location: '飯能駅から徒歩5分',
        access: '駅から徒歩5分',
        payment: '現金・PayPay',
        period: '',
      },
    },
    advertiser: null,
  },
};

const COUPONS: ShopLpCoupon[] = [
  { id: 'c1', title: '全品100円引き', description: '1人1回まで' },
];

function findArticle(container: HTMLElement, text: string) {
  return Array.from(container.querySelectorAll('article')).find((a) =>
    (a.textContent ?? '').includes(text),
  );
}

describe('ShopLpPageView（スロットあり）', () => {
  it('ヒーロー・こだわり・お品書き・ストーリー・ギャラリー・お店情報・クーポン・固定バーを出す', async () => {
    const { container, root } = await render(
      <ShopLpPageView
        eventId="event-1"
        locale="ja"
        eventName="飯能カレープロジェクト"
        shop={FULL_SHOP}
        coupons={COUPONS}
        chatInfo={{ inquiryAvailable: true, openAvailable: true }}
      />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('たこ焼き八福');
    expect(text).toContain('外はカリッと、中はとろ〜り。');
    expect(text).toContain('飯能カレープロジェクト');
    expect(text).toContain('飯能駅から徒歩5分');
    const heroPrice = container.querySelector('.lpp-hero-price');
    expect(heroPrice?.textContent).toContain('500円');
    expect(heroPrice?.textContent).toContain('600円');
    expect(text).toContain('POINT 01');
    expect(text).toContain('出汁が決め手');
    expect(text).toContain('お品書き');
    expect(text).toContain('人気 No.1');
    expect(text).toContain('こだわり');
    expect(text).toContain('焼きたてをお渡しします。');
    expect(text).toContain('店主 八福健一');
    expect(text).toContain('ギャラリー');
    expect(text).toContain('お店情報');
    expect(text).toContain('営業時間');
    expect(text).toContain('9:00〜17:00');
    expect(text).toContain('お支払い');
    expect(text).toContain('042-000-0000');
    expect(text).toContain('Instagram');
    expect(text).toContain('全品100円引き');
    expect(text).toContain('1人1回まで');
    const sticky = container.querySelector('.lpp-sticky');
    expect(sticky).not.toBeNull();
    expect(sticky?.textContent).toContain('クーポン価格');
    expect(sticky?.textContent).toContain('500円');
    expect(sticky?.querySelector('a[href="/e/event-1"]')).not.toBeNull();
    expect(container.querySelector('a[href="/e/event-1/chat"]')).not.toBeNull();
    expect(
      container.querySelector('a[href="/e/event-1/chat/open/shop1"]'),
    ).not.toBeNull();
    expect(text).toContain('お店一覧へ戻る');
    root.unmount();
  });

  it('メニューの価格表示: クーポン価格ありは元価格と引き額、価格のみは価格だけ、価格なしは価格行なし', async () => {
    const { container, root } = await render(
      <ShopLpPageView
        eventId="event-1"
        locale="ja"
        eventName="飯能カレープロジェクト"
        shop={FULL_SHOP}
        coupons={COUPONS}
      />,
    );
    const pair = findArticle(container, '八福たこ焼き 8個');
    expect(pair?.textContent).toContain('600円');
    expect(pair?.textContent).toContain('500円');
    expect(pair?.textContent).toContain('クーポンで100円引き');

    const priceOnly = findArticle(container, 'ねぎポン酢たこ焼き');
    expect(priceOnly?.textContent).toContain('650円');
    expect(priceOnly?.textContent).not.toContain('引き');

    const noPrice = findArticle(container, '価格なし商品');
    expect(noPrice).toBeDefined();
    expect(noPrice?.querySelector('.lpp-menu-price')).toBeNull();
    root.unmount();
  });

  it('クーポンが無いときは固定バーを出さない', async () => {
    const { container, root } = await render(
      <ShopLpPageView
        eventId="event-1"
        locale="ja"
        eventName="飯能カレープロジェクト"
        shop={FULL_SHOP}
        coupons={[]}
      />,
    );
    expect(container.querySelector('.lpp-sticky')).toBeNull();
    root.unmount();
  });
});

describe('ShopLpPageView（スロットなし・プロフィール補完）', () => {
  it('空の段は見出しごと出ず、プロフィールのメニューと営業時間・住所で補う', async () => {
    const shop: PublicShop = {
      ...FULL_SHOP,
      lpPage: null,
      profile: {
        ...FULL_SHOP.profile,
        menuName: '飯能カレー',
        menuDescription: '地元野菜のカレー',
        freeDish: {
          name: 'ミニカレー',
          description: 'スタンプ達成で無料',
          photoUrl: null,
        },
      },
    };
    const { container, root } = await render(
      <ShopLpPageView
        eventId="event-1"
        locale="ja"
        eventName="飯能カレープロジェクト"
        shop={shop}
        coupons={[]}
      />,
    );
    const text = container.textContent ?? '';
    expect(text).not.toContain('POINT 01');
    expect(text).not.toContain('ギャラリー');
    expect(text).toContain('紹介文です');
    expect(text).toContain('飯能カレー');
    expect(text).toContain('ミニカレー');
    expect(text).toContain('10:00〜20:00');
    expect(text).toContain('飯能市本町1-1');
    root.unmount();
  });
});
