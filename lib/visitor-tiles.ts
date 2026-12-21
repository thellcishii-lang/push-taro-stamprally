// lib/visitor-tiles.ts
// 参加者画面の上部タイル列の組み立てと開閉状態の純粋ロジック。
//
// タイルは2種類: 押すとタイル列の下に中身が展開する「セクション」
// タイルと、別ページへ移る「リンク」タイル。セクションは
// アコーディオン式で、同時に開けるのは1つだけ（開いているタイルを
// もう一度押すと閉じる）。
//
// チャット（S7）は別ページへのリンクタイルとしてここに足した。
// ガチャ（S8）は展開セクションタイルとして足した（プレゼントの
// アイコン）。表示条件の判定と並び順はこのファイルが持ち、画面は
// 描画だけを行う。

import type { UiTextKey } from './ui-text';

/** タイルの識別子。セクションタイルの開閉キーも兼ねる。 */
export type VisitorTileId =
  | 'stamps'
  | 'my-coupons'
  | 'catalog'
  | 'notices'
  | 'reviews'
  | 'login-bonus'
  | 'gacha'
  | 'chat'
  | 'pdf'
  | 'links'
  | 'ads'
  | 'qr'
  | 'language'
  | 'link';

/** タイルの補助行の種類。文言の組み立ては画面側（言語辞書）が行う。 */
export type VisitorTileMeta =
  | { type: 'count'; count: number }
  | { type: 'stamps'; remaining: number }
  | { type: 'loginBonus'; countInCycle: number; goalDays: number }
  | { type: 'gacha'; drawn: boolean; won: boolean }
  | { type: 'qrStored'; stored: boolean }
  | { type: 'none' };

export interface VisitorTile {
  id: VisitorTileId;
  /** 'section' は展開、'link' は遷移。 */
  kind: 'section' | 'link';
  /** タイル上部の絵文字アイコン。 */
  icon: string;
  /** ラベルの言語辞書キー（lib/ui-text.ts）。 */
  labelKey: UiTextKey;
  meta: VisitorTileMeta;
  /** リンクタイルの遷移先（セクションタイルでは undefined）。 */
  href?: string;
  /** 未読バッジの件数（0 または未設定ならバッジを出さない）。 */
  badge?: number;
}

/** タイルの表示判定に必要な画面側の状態。 */
export interface VisitorTileInput {
  eventId: string;
  /**
   * 会員向けセクションが見える状態か（ログイン済みで、登録中または
   * 登録完了）。登録前の画面では会員向けタイルは出さない。
   */
  memberVisible: boolean;
  /** スタンプカードを持っているか。 */
  hasStampCard: boolean;
  /** スタンプ達成までの残り個数（カードが無い間は 0）。 */
  stampRemaining: number;
  /** 取得済みクーポンの件数。 */
  myClaimsCount: number;
  /**
   * ガチャ当選クーポンの件数（0 か 1）。取得済みクーポンの一覧にも
   * 出すため、「取得済みクーポン」タイルの件数に足す。
   */
  gachaCouponCount: number;
  /** クーポンカタログの件数。 */
  couponsCount: number;
  /** お知らせの件数。 */
  noticesCount: number;
  /** レビューを書ける参加店の件数。 */
  reviewableShopsCount: number;
  /** ログインボーナスが有効で状態が取れているか。 */
  loginBonusEnabled: boolean;
  /** ログインボーナスの現在の連続日数（補助行の表示用）。 */
  loginBonusCountInCycle: number;
  /** ログインボーナスの達成日数（補助行の表示用）。 */
  loginBonusGoalDays: number;
  /** ガチャが有効か（公開情報の gachaEnabled）。 */
  gachaEnabled: boolean;
  /** ガチャを抽選済みか（補助行の表示用）。 */
  gachaDrawn: boolean;
  /** ガチャで当選したか（補助行の表示用）。 */
  gachaWon: boolean;
  /** 案内PDFの件数。 */
  infoPdfsCount: number;
  /** 主催者リンクの件数。 */
  linksCount: number;
  /** 広告が有効か（広告一覧への入口タイル）。 */
  adsEnabled: boolean;
  /** 入場用QRが有効か（memberVisible のときだけタイルになる）。 */
  admissionQrEnabled: boolean;
  /** 入場用QRを保存済みか（補助行の表示用）。 */
  admissionQrStored: boolean;
  /** チャットタイルを出すか（公開情報の chat.visible）。 */
  chatVisible: boolean;
  /** チャットの未読合計（バッジ表示用。未取得は 0）。 */
  chatUnreadCount: number;
}

/**
 * 表示するタイルを並び順で返す。
 *
 * 並びは「日常の中心（スタンプ・クーポン・お知らせ）→ レビュー・
 * ログインボーナス・ガチャ → チャット → 案内（PDF・リンク・広告）→
 * 入場用QR → 言語 → 引き継ぎ・連携」。言語タイルと
 * 引き継ぎ・連携タイルは常時出す（登録前でも言語を切り替えられ、
 * 新しい端末でも引き継ぎの入口に届くように）。案内PDF・
 * 主催者リンク・広告も登録前から見える（従来の表示と同じ）。
 * チャットは登録前でも入口を出す（公開のオープンチャットは
 * 登録前でも読めるため）。
 */
export function buildVisitorTiles(input: VisitorTileInput): VisitorTile[] {
  const tiles: VisitorTile[] = [];
  if (input.memberVisible && input.hasStampCard) {
    tiles.push({
      id: 'stamps',
      kind: 'section',
      icon: '🔖',
      labelKey: 'stampCardTitle',
      meta: { type: 'stamps', remaining: input.stampRemaining },
    });
  }
  // 取得済みクーポンは通常クーポンの取得記録とガチャ当選クーポンを
  // 合わせて数える（当選クーポンも同じ一覧に出すため）
  const myCouponsCount = input.myClaimsCount + input.gachaCouponCount;
  if (input.memberVisible && myCouponsCount > 0) {
    tiles.push({
      id: 'my-coupons',
      kind: 'section',
      icon: '🎫',
      labelKey: 'myCouponsTitle',
      meta: { type: 'count', count: myCouponsCount },
    });
  }
  if (input.memberVisible && input.couponsCount > 0) {
    tiles.push({
      id: 'catalog',
      kind: 'section',
      icon: '🎟️',
      labelKey: 'catalogTitle',
      meta: { type: 'count', count: input.couponsCount },
    });
  }
  if (input.memberVisible && input.noticesCount > 0) {
    tiles.push({
      id: 'notices',
      kind: 'section',
      icon: '📢',
      labelKey: 'noticesTitle',
      meta: { type: 'count', count: input.noticesCount },
    });
  }
  if (input.memberVisible && input.reviewableShopsCount > 0) {
    tiles.push({
      id: 'reviews',
      kind: 'section',
      icon: '⭐',
      labelKey: 'reviewSectionTitle',
      meta: { type: 'count', count: input.reviewableShopsCount },
    });
  }
  if (input.memberVisible && input.loginBonusEnabled) {
    tiles.push({
      id: 'login-bonus',
      kind: 'section',
      icon: '🎁',
      labelKey: 'loginBonusTitle',
      meta: {
        type: 'loginBonus',
        countInCycle: input.loginBonusCountInCycle,
        goalDays: input.loginBonusGoalDays,
      },
    });
  }
  if (input.memberVisible && input.gachaEnabled) {
    tiles.push({
      id: 'gacha',
      kind: 'section',
      icon: '🎁',
      labelKey: 'gachaTitle',
      meta: {
        type: 'gacha',
        drawn: input.gachaDrawn,
        won: input.gachaWon,
      },
    });
  }
  if (input.chatVisible) {
    tiles.push({
      id: 'chat',
      kind: 'link',
      icon: '💬',
      labelKey: 'chatTitle',
      meta: { type: 'none' },
      href: `/e/${input.eventId}/chat`,
      badge: input.chatUnreadCount,
    });
  }
  if (input.infoPdfsCount > 0) {
    tiles.push({
      id: 'pdf',
      kind: 'section',
      icon: '📄',
      labelKey: 'infoTitle',
      meta: { type: 'count', count: input.infoPdfsCount },
    });
  }
  if (input.linksCount > 0) {
    tiles.push({
      id: 'links',
      kind: 'section',
      icon: '🔗',
      labelKey: 'linksTitle',
      meta: { type: 'count', count: input.linksCount },
    });
  }
  if (input.adsEnabled) {
    tiles.push({
      id: 'ads',
      kind: 'link',
      icon: '📣',
      labelKey: 'adsListTitle',
      meta: { type: 'none' },
      href: `/e/${input.eventId}/ads`,
    });
  }
  if (input.memberVisible && input.admissionQrEnabled) {
    tiles.push({
      id: 'qr',
      kind: 'section',
      icon: '🔳',
      labelKey: 'admissionQrTitle',
      meta: { type: 'qrStored', stored: input.admissionQrStored },
    });
  }
  tiles.push({
    id: 'language',
    kind: 'section',
    icon: '🌐',
    labelKey: 'language',
    meta: { type: 'none' },
  });
  // 引き継ぎ・連携（Authenticator 連携と共通ポータルへの入口）。
  // 言語タイルの中から分けて独立させた。登録前でも常時出す。
  tiles.push({
    id: 'link',
    kind: 'section',
    icon: '🔐',
    labelKey: 'linkTileTitle',
    meta: { type: 'none' },
  });
  return tiles;
}

/**
 * アコーディオン式の開閉。開いているタイルをもう一度押すと閉じ、
 * 別のタイルを押すと今のものが閉じて新しいものが開く。
 */
export function toggleTileSection(
  current: VisitorTileId | null,
  key: VisitorTileId,
): VisitorTileId | null {
  return current === key ? null : key;
}
