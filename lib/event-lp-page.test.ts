// lib/event-lp-page.test.ts
// LP風ページのスロット（lib/event-lp-page.ts）:
// - parseLpPage は寛容（壊れた項目を落とし、上限で切り、使える中身が
//   無ければ null）
// - normalizeLpPageInput は厳密（上限超過・不正な価格・httpsでない
//   画像を日本語エラーで弾き、中身の無い項目は落とす）
// - 必須スロット判定（missingLpSlots）とクーポン価格の組
//   （lpCouponPricePair）
import { describe, expect, it } from 'vitest';
import {
  LP_PAGE_LIMITS,
  hasAdvertiserLpContent,
  hasShopLpContent,
  lpCouponPricePair,
  missingLpSlots,
  normalizeLpPageInput,
  parseLpPage,
  type ExhibitorLpPage,
} from './event-lp-page';

const SHOP_LP_INPUT = {
  catchCopy: '焼きたて熱々、外はカリッと中はとろとろ',
  shop: {
    sellingPoints: [{ title: '国産たこ', text: '毎朝仕入れ' }],
    menuItems: [
      {
        name: 'たこ焼き8個',
        description: 'ソースとマヨネーズ',
        price: 600,
        couponPrice: 500,
        imageUrl: 'https://example.com/takoyaki.jpg',
        badge: '人気No.1',
      },
      { name: 'たこ焼き12個', price: 800 },
    ],
    story: { quote: '三代目の味', body: '祖父の屋台から', ownerName: '八福' },
    galleryImages: ['https://example.com/stall.jpg'],
    shopInfo: {
      hours: '9:00〜17:00',
      location: '境内・屋台エリア3番',
      payment: '現金・PayPay',
    },
  },
};

const ADVERTISER_LP_INPUT = {
  catchCopy: '参拝の帰り道に、湯けむりでひと息',
  advertiser: {
    benefits: [
      {
        title: '源泉かけ流し',
        body: '加水なしの温泉',
        imageUrl: 'https://example.com/onsen.jpg',
        dataTags: ['泉温42℃', '神社から車で5分'],
      },
    ],
    plans: [
      {
        name: '日帰り入浴',
        description: 'タオル付き',
        price: 1000,
        priceBefore: 1200,
        unit: '1名',
        recommended: true,
      },
    ],
    access: { transport: '飯能駅からバス10分', busTimes: '毎時0分発' },
    cta: {
      heading: 'ご予約はこちら',
      body: 'お電話でどうぞ',
      buttonLabel: '予約する',
      buttonUrl: 'https://example.com/reserve',
    },
  },
};

describe('normalizeLpPageInput（店舗）', () => {
  it('店舗スロットを正規化する（未指定は空・nullに倒す）', () => {
    const lp = normalizeLpPageInput(SHOP_LP_INPUT, 'shop');
    expect(lp?.catchCopy).toBe('焼きたて熱々、外はカリッと中はとろとろ');
    expect(lp?.advertiser).toBeNull();
    expect(lp?.shop?.menuItems).toHaveLength(2);
    expect(lp?.shop?.menuItems[0]).toEqual({
      name: 'たこ焼き8個',
      description: 'ソースとマヨネーズ',
      price: 600,
      couponPrice: 500,
      imageUrl: 'https://example.com/takoyaki.jpg',
      badge: '人気No.1',
    });
    expect(lp?.shop?.menuItems[1].couponPrice).toBeNull();
    expect(lp?.shop?.shopInfo.access).toBe('');
    expect(lp?.shop?.story?.imageUrl).toBeNull();
  });

  it('中身の無い項目（名前の無いメニュー等）は落とす', () => {
    const lp = normalizeLpPageInput(
      {
        catchCopy: 'キャッチ',
        shop: {
          menuItems: [{ name: '  ' }, { name: '商品', price: 100 }],
          sellingPoints: [{ title: '', text: '' }],
          story: { quote: '', body: '' },
        },
      },
      'shop',
    );
    expect(lp?.shop?.menuItems).toHaveLength(1);
    expect(lp?.shop?.sellingPoints).toEqual([]);
    expect(lp?.shop?.story).toBeNull();
  });

  it('使える中身が無ければ null（null入力も null）', () => {
    expect(normalizeLpPageInput(null, 'shop')).toBeNull();
    expect(normalizeLpPageInput({}, 'shop')).toBeNull();
    expect(
      normalizeLpPageInput({ shop: { menuItems: [{ name: '' }] } }, 'shop'),
    ).toBeNull();
  });

  it('スロットがトップレベルに直接ある書き方も読む', () => {
    const lp = normalizeLpPageInput(
      { catchCopy: 'キャッチ', menuItems: [{ name: '商品', price: 100 }] },
      'shop',
    );
    expect(lp?.shop?.menuItems).toHaveLength(1);
  });

  it('件数超過・文字数超過はエラー', () => {
    expect(() =>
      normalizeLpPageInput(
        {
          shop: {
            menuItems: Array.from(
              { length: LP_PAGE_LIMITS.menuItems + 1 },
              (_, i) => ({ name: `商品${i}` }),
            ),
          },
        },
        'shop',
      ),
    ).toThrow('メニューは12件までです');
    expect(() =>
      normalizeLpPageInput(
        { catchCopy: 'あ'.repeat(LP_PAGE_LIMITS.catchCopy + 1) },
        'shop',
      ),
    ).toThrow('キャッチコピーは80文字以内');
    expect(() =>
      normalizeLpPageInput(
        { shop: { galleryImages: ['https://a.example/1.jpg', 'x'] } },
        'shop',
      ),
    ).toThrow('https://');
  });

  it('価格の不正（小数・負数・上限超過・文字列）はエラー', () => {
    for (const price of [100.5, -1, LP_PAGE_LIMITS.priceMax + 1, '600']) {
      expect(() =>
        normalizeLpPageInput(
          { shop: { menuItems: [{ name: '商品', price }] } },
          'shop',
        ),
      ).toThrow('メニューの価格');
    }
  });

  it('クーポン価格が元価格より高いとエラー', () => {
    expect(() =>
      normalizeLpPageInput(
        { shop: { menuItems: [{ name: '商品', price: 500, couponPrice: 600 }] } },
        'shop',
      ),
    ).toThrow('クーポン適用後の価格は元の価格以下');
  });

  it('httpsでない画像URLはエラー、非オブジェクトはエラー', () => {
    expect(() =>
      normalizeLpPageInput(
        {
          shop: {
            menuItems: [{ name: '商品', imageUrl: 'http://example.com/x.jpg' }],
          },
        },
        'shop',
      ),
    ).toThrow('https://');
    expect(() => normalizeLpPageInput('lp', 'shop')).toThrow(
      'LPページの形式が不正です',
    );
    expect(() =>
      normalizeLpPageInput({ shop: { menuItems: ['x'] } }, 'shop'),
    ).toThrow('メニューの形式が不正です');
  });
});

describe('normalizeLpPageInput（広告主）', () => {
  it('広告主スロットを正規化する', () => {
    const lp = normalizeLpPageInput(ADVERTISER_LP_INPUT, 'advertiser');
    expect(lp?.shop).toBeNull();
    expect(lp?.advertiser?.benefits[0].dataTags).toEqual([
      '泉温42℃',
      '神社から車で5分',
    ]);
    expect(lp?.advertiser?.plans[0]).toEqual({
      name: '日帰り入浴',
      description: 'タオル付き',
      price: 1000,
      priceBefore: 1200,
      unit: '1名',
      recommended: true,
    });
    expect(lp?.advertiser?.cta.buttonUrl).toBe('https://example.com/reserve');
  });

  it('割引前の価格が価格以下ならエラー', () => {
    expect(() =>
      normalizeLpPageInput(
        {
          advertiser: {
            plans: [{ name: 'プラン', price: 1000, priceBefore: 1000 }],
          },
        },
        'advertiser',
      ),
    ).toThrow('割引前の価格は価格より大きく');
  });

  it('CTAのリンクがhttpsでなければエラー、数値データ超過もエラー', () => {
    expect(() =>
      normalizeLpPageInput(
        { advertiser: { cta: { buttonUrl: 'http://example.com' } } },
        'advertiser',
      ),
    ).toThrow('https://');
    expect(() =>
      normalizeLpPageInput(
        {
          advertiser: {
            benefits: [
              {
                title: '魅力',
                dataTags: ['1', '2', '3', '4', '5', '6'],
              },
            ],
          },
        },
        'advertiser',
      ),
    ).toThrow('数値データは5件まで');
  });
});

describe('parseLpPage（読み取り・寛容）', () => {
  it('壊れた項目を落とし、価格・画像を安全側に倒す', () => {
    const lp = parseLpPage(
      {
        catchCopy: ' キャッチ ',
        shop: {
          menuItems: [
            { name: '商品A', price: -5, couponPrice: 100, imageUrl: 'http://x.example/a.jpg' },
            { name: '商品B', price: 500, couponPrice: 600 },
            { price: 100 },
            '壊れた項目',
          ],
          galleryImages: ['https://example.com/1.jpg', 'https://example.com/1.jpg', 42],
        },
      },
      'shop',
    );
    expect(lp?.catchCopy).toBe('キャッチ');
    expect(lp?.shop?.menuItems).toHaveLength(2);
    expect(lp?.shop?.menuItems[0].price).toBeNull();
    expect(lp?.shop?.menuItems[0].imageUrl).toBeNull();
    // クーポン価格が元価格を超える組はクーポン価格だけ落とす
    expect(lp?.shop?.menuItems[1].couponPrice).toBeNull();
    expect(lp?.shop?.galleryImages).toEqual(['https://example.com/1.jpg']);
  });

  it('件数は上限で切り、種類に合わない側は null', () => {
    const lp = parseLpPage(
      {
        advertiser: {
          benefits: Array.from({ length: 5 }, (_, i) => ({ title: `魅力${i}` })),
        },
        shop: { menuItems: [{ name: '商品', price: 100 }] },
      },
      'advertiser',
    );
    expect(lp?.advertiser?.benefits).toHaveLength(LP_PAGE_LIMITS.benefits);
    expect(lp?.shop).toBeNull();
  });

  it('使える中身が無ければ null（旧ドキュメントの未設定と同じ）', () => {
    expect(parseLpPage(undefined, 'shop')).toBeNull();
    expect(parseLpPage(null, 'shop')).toBeNull();
    expect(parseLpPage({}, 'shop')).toBeNull();
    expect(parseLpPage({ shop: { menuItems: [] } }, 'shop')).toBeNull();
  });

  it('スロット内の catchCopy も拾う', () => {
    const lp = parseLpPage(
      { shop: { catchCopy: 'スロット内のキャッチ' } },
      'shop',
    );
    expect(lp?.catchCopy).toBe('スロット内のキャッチ');
  });
});

describe('lpCouponPricePair / has*LpContent', () => {
  it('元価格とクーポン価格の両方がある最初のメニューを返す', () => {
    const lp = normalizeLpPageInput(SHOP_LP_INPUT, 'shop')!;
    expect(lpCouponPricePair(lp.shop!.menuItems)).toEqual({
      price: 600,
      couponPrice: 500,
    });
    expect(
      lpCouponPricePair([
        { name: 'a', description: '', price: 100, couponPrice: null, imageUrl: null, badge: '' },
      ]),
    ).toBeNull();
    expect(lpCouponPricePair([])).toBeNull();
  });

  it('中身の有無を判定する', () => {
    const shopLp = normalizeLpPageInput(SHOP_LP_INPUT, 'shop');
    expect(hasShopLpContent(shopLp)).toBe(true);
    expect(hasAdvertiserLpContent(shopLp)).toBe(false);
    expect(hasShopLpContent(null)).toBe(false);
    expect(hasShopLpContent({ catchCopy: 'x', shop: null, advertiser: null })).toBe(false);
  });
});

describe('missingLpSlots（LP必須スロット）', () => {
  it('店舗: 未設定なら必須4項目が不足', () => {
    expect(missingLpSlots(null, 'shop')).toEqual([
      'キャッチコピー',
      'メニュー・価格',
      '営業時間',
      'お店の場所',
    ]);
  });

  it('店舗: そろっていれば不足なし。価格なしメニューは不足', () => {
    const lp = normalizeLpPageInput(SHOP_LP_INPUT, 'shop');
    expect(missingLpSlots(lp, 'shop')).toEqual([]);
    const noPrice = normalizeLpPageInput(
      {
        catchCopy: 'キャッチ',
        shop: {
          menuItems: [{ name: '商品' }],
          shopInfo: { hours: '9:00〜17:00', location: '境内' },
        },
      },
      'shop',
    );
    expect(missingLpSlots(noPrice, 'shop')).toEqual(['メニュー・価格']);
  });

  it('広告主: 会社情報の住所・電話でもアクセス・問い合わせ先を満たす', () => {
    const lp = normalizeLpPageInput(
      {
        catchCopy: 'キャッチ',
        advertiser: {
          benefits: [{ title: '魅力' }],
          plans: [{ name: 'プラン', price: 1000 }],
        },
      },
      'advertiser',
    );
    expect(missingLpSlots(lp, 'advertiser')).toEqual([
      'アクセス情報',
      '問い合わせ先',
    ]);
    expect(
      missingLpSlots(lp, 'advertiser', {
        address: '飯能市…',
        phone: '042-000-0000',
        url: null,
      }),
    ).toEqual([]);
  });

  it('広告主: スロット側のアクセス・CTAでも満たす', () => {
    const lp = normalizeLpPageInput(ADVERTISER_LP_INPUT, 'advertiser');
    expect(missingLpSlots(lp, 'advertiser')).toEqual([]);
    const empty: ExhibitorLpPage = { catchCopy: '', shop: null, advertiser: null };
    expect(missingLpSlots(empty, 'advertiser')).toEqual([
      'キャッチコピー',
      '魅力・特長',
      '料金プラン・価格',
      'アクセス情報',
      '問い合わせ先',
    ]);
  });
});
