// lib/visitor-tiles.test.ts
// 参加者画面タイル列の組み立て（表示条件・並び順・補助行）と
// アコーディオン開閉の検証。
import { describe, expect, it } from 'vitest';
import {
  buildVisitorTiles,
  toggleTileSection,
  type VisitorTileInput,
} from './visitor-tiles';

const BASE: VisitorTileInput = {
  eventId: 'event-1',
  memberVisible: false,
  hasStampCard: false,
  stampRemaining: 0,
  myClaimsCount: 0,
  gachaCouponCount: 0,
  couponsCount: 0,
  noticesCount: 0,
  reviewableShopsCount: 0,
  loginBonusEnabled: false,
  loginBonusCountInCycle: 0,
  loginBonusGoalDays: 7,
  gachaEnabled: false,
  gachaDrawn: false,
  gachaWon: false,
  infoPdfsCount: 0,
  linksCount: 0,
  adsEnabled: false,
  admissionQrEnabled: false,
  admissionQrStored: false,
  chatVisible: false,
  chatUnreadCount: 0,
};

function ids(input: Partial<VisitorTileInput>): string[] {
  return buildVisitorTiles({ ...BASE, ...input }).map((tile) => tile.id);
}

describe('buildVisitorTiles', () => {
  it('何も無い登録前は言語と引き継ぎ・連携タイルだけ', () => {
    expect(ids({})).toEqual(['language', 'link']);
  });

  it('登録前でも案内PDF・リンク・広告は出る', () => {
    expect(ids({ infoPdfsCount: 2, linksCount: 1, adsEnabled: true })).toEqual([
      'pdf',
      'links',
      'ads',
      'language',
      'link',
    ]);
  });

  it('会員向けタイルは memberVisible のときだけ出る', () => {
    const data = {
      hasStampCard: true,
      myClaimsCount: 1,
      couponsCount: 3,
      noticesCount: 2,
      reviewableShopsCount: 1,
      loginBonusEnabled: true,
      admissionQrEnabled: true,
    };
    expect(ids(data)).toEqual(['language', 'link']);
    expect(ids({ ...data, memberVisible: true })).toEqual([
      'stamps',
      'my-coupons',
      'catalog',
      'notices',
      'reviews',
      'login-bonus',
      'qr',
      'language',
      'link',
    ]);
  });

  it('件数が0のセクションは出ない', () => {
    expect(
      ids({ memberVisible: true, hasStampCard: false, couponsCount: 0 }),
    ).toEqual(['language', 'link']);
  });

  it('チャットタイルは登録前でも出るリンクタイルで未読バッジを持つ', () => {
    const tiles = buildVisitorTiles({
      ...BASE,
      chatVisible: true,
      chatUnreadCount: 3,
    });
    expect(tiles.map((tile) => tile.id)).toEqual(['chat', 'language', 'link']);
    const chat = tiles.find((tile) => tile.id === 'chat');
    expect(chat?.kind).toBe('link');
    expect(chat?.href).toBe('/e/event-1/chat');
    expect(chat?.badge).toBe(3);
  });

  it('広告タイルは遷移先つきのリンクタイル', () => {
    const tiles = buildVisitorTiles({ ...BASE, adsEnabled: true });
    const ads = tiles.find((tile) => tile.id === 'ads');
    expect(ads?.kind).toBe('link');
    expect(ads?.href).toBe('/e/event-1/ads');
  });

  it('補助行: 件数・スタンプ残り・QR保存状態が入る', () => {
    const tiles = buildVisitorTiles({
      ...BASE,
      memberVisible: true,
      hasStampCard: true,
      stampRemaining: 2,
      myClaimsCount: 4,
      admissionQrEnabled: true,
      admissionQrStored: true,
    });
    expect(tiles.find((t) => t.id === 'stamps')?.meta).toEqual({
      type: 'stamps',
      remaining: 2,
    });
    expect(tiles.find((t) => t.id === 'my-coupons')?.meta).toEqual({
      type: 'count',
      count: 4,
    });
    expect(tiles.find((t) => t.id === 'qr')?.meta).toEqual({
      type: 'qrStored',
      stored: true,
    });
  });

  it('全条件が揃ったときの並び順', () => {
    expect(
      ids({
        memberVisible: true,
        hasStampCard: true,
        myClaimsCount: 1,
        couponsCount: 1,
        noticesCount: 1,
        reviewableShopsCount: 1,
        loginBonusEnabled: true,
        gachaEnabled: true,
        infoPdfsCount: 1,
        linksCount: 1,
        adsEnabled: true,
        admissionQrEnabled: true,
        chatVisible: true,
      }),
    ).toEqual([
      'stamps',
      'my-coupons',
      'catalog',
      'notices',
      'reviews',
      'login-bonus',
      'gacha',
      'chat',
      'pdf',
      'links',
      'ads',
      'qr',
      'language',
      'link',
    ]);
  });

  it('ガチャタイルは有効な会員にだけプレゼントアイコンで出る', () => {
    expect(ids({ gachaEnabled: true })).toEqual(['language', 'link']);
    const tiles = buildVisitorTiles({
      ...BASE,
      memberVisible: true,
      gachaEnabled: true,
    });
    const gacha = tiles.find((t) => t.id === 'gacha');
    expect(gacha?.kind).toBe('section');
    expect(gacha?.icon).toBe('🎁');
    expect(gacha?.labelKey).toBe('gachaTitle');
    expect(gacha?.meta).toEqual({ type: 'gacha', drawn: false, won: false });
  });

  it('ガチャの補助行は抽選・当選の状態を持つ', () => {
    const tiles = buildVisitorTiles({
      ...BASE,
      memberVisible: true,
      gachaEnabled: true,
      gachaDrawn: true,
      gachaWon: true,
    });
    expect(tiles.find((t) => t.id === 'gacha')?.meta).toEqual({
      type: 'gacha',
      drawn: true,
      won: true,
    });
  });

  it('ガチャ当選クーポンだけでも取得済みクーポンのタイルが出て件数に足される', () => {
    const tiles = buildVisitorTiles({
      ...BASE,
      memberVisible: true,
      myClaimsCount: 2,
      gachaCouponCount: 1,
    });
    expect(tiles.find((t) => t.id === 'my-coupons')?.meta).toEqual({
      type: 'count',
      count: 3,
    });
    expect(
      ids({ memberVisible: true, myClaimsCount: 0, gachaCouponCount: 1 }),
    ).toContain('my-coupons');
  });
});

describe('toggleTileSection', () => {
  it('閉じている状態で押すと開く', () => {
    expect(toggleTileSection(null, 'stamps')).toBe('stamps');
  });

  it('開いているタイルをもう一度押すと閉じる', () => {
    expect(toggleTileSection('stamps', 'stamps')).toBeNull();
  });

  it('別のタイルを押すと開くタイルが切り替わる（同時に1つだけ）', () => {
    expect(toggleTileSection('stamps', 'notices')).toBe('notices');
  });
});
