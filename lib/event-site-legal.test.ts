// lib/event-site-legal.test.ts
// 法務ページの検証・正規化・読み取りと、公開ペイロード（siteLegal）の
// 組み立てを検証する。とくに特商法の電話番号必須と、未設定は null
// （本家デフォルトを使う）の往復が契約。
import { describe, expect, it } from 'vitest';
import {
  buildSiteLegal,
  DEFAULT_SITE_LEGAL_FAQ_ITEMS,
  DEFAULT_SITE_LEGAL_PRIVACY_TEXT,
  DEFAULT_SITE_LEGAL_TERMS_TEXT,
  MAX_LEGAL_TERMS_LENGTH,
  normalizeLegalFaqItems,
  normalizeLegalPrivacyText,
  normalizeLegalTermsText,
  normalizeLegalTokusho,
  parseLegalFaqItems,
  parseLegalPrivacyText,
  parseLegalTermsText,
  parseLegalTokusho,
  type SiteLegalTokusho,
} from './event-site-legal';

const TOKUSHO: SiteLegalTokusho = {
  businessName: '森里村観光協会',
  representativeName: '山田太郎',
  address: '埼玉県飯能市森里1-1',
  phone: '042-000-0000',
  email: 'info@example.com',
  additionalNote: null,
};

describe('利用規約・プライバシーポリシー', () => {
  it('未指定・空は null（デフォルト表示）', () => {
    expect(normalizeLegalTermsText(undefined)).toBeNull();
    expect(normalizeLegalTermsText(null)).toBeNull();
    expect(normalizeLegalTermsText('   ')).toBeNull();
    expect(normalizeLegalPrivacyText('')).toBeNull();
  });

  it('前後の空白を除いて保存する', () => {
    expect(normalizeLegalTermsText('  本文  ')).toBe('本文');
    expect(normalizeLegalPrivacyText('\n本文\n')).toBe('本文');
  });

  it('長すぎる文面と文字列でない値はエラー', () => {
    expect(() =>
      normalizeLegalTermsText('あ'.repeat(MAX_LEGAL_TERMS_LENGTH + 1)),
    ).toThrow();
    expect(() => normalizeLegalPrivacyText(123)).toThrow();
  });

  it('読み取りは文字列以外を null に倒し、長すぎる値は切り詰める', () => {
    expect(parseLegalTermsText(undefined)).toBeNull();
    expect(parseLegalTermsText(42)).toBeNull();
    expect(parseLegalTermsText('  ')).toBeNull();
    expect(parseLegalPrivacyText('本文')).toBe('本文');
    expect(
      parseLegalTermsText('あ'.repeat(MAX_LEGAL_TERMS_LENGTH + 10)),
    ).toHaveLength(MAX_LEGAL_TERMS_LENGTH);
  });

  it('デフォルト文が用意されている', () => {
    expect(DEFAULT_SITE_LEGAL_TERMS_TEXT).toContain('利用規約');
    expect(DEFAULT_SITE_LEGAL_PRIVACY_TEXT).toContain('プライバシーポリシー');
    expect(DEFAULT_SITE_LEGAL_TERMS_TEXT).toContain('端末認証');
    expect(DEFAULT_SITE_LEGAL_PRIVACY_TEXT).toContain('電話番号は取得しません');
  });
});

describe('FAQ', () => {
  it('未指定は null、空行は捨て、実質0件は null', () => {
    expect(normalizeLegalFaqItems(undefined)).toBeNull();
    expect(normalizeLegalFaqItems(null)).toBeNull();
    expect(normalizeLegalFaqItems([])).toBeNull();
    expect(normalizeLegalFaqItems([{ q: ' ', a: '' }])).toBeNull();
  });

  it('前後の空白を除いて保存する', () => {
    expect(normalizeLegalFaqItems([{ q: ' 質問 ', a: ' 回答 ' }])).toEqual([
      { q: '質問', a: '回答' },
    ]);
  });

  it('片方だけの行と長すぎる値はエラー', () => {
    expect(() => normalizeLegalFaqItems([{ q: '質問', a: '' }])).toThrow();
    expect(() => normalizeLegalFaqItems([{ q: '', a: '回答' }])).toThrow();
    expect(() =>
      normalizeLegalFaqItems([{ q: 'あ'.repeat(201), a: '回答' }]),
    ).toThrow();
    expect(() => normalizeLegalFaqItems('x')).toThrow();
  });

  it('読み取りは不正な行を捨て、実質0件は null', () => {
    expect(parseLegalFaqItems(undefined)).toBeNull();
    expect(parseLegalFaqItems([{ q: '', a: '' }, { q: 1, a: 'x' }])).toBeNull();
    expect(
      parseLegalFaqItems([
        { q: '質問', a: '回答' },
        { q: '', a: '回答だけ' },
      ]),
    ).toEqual([{ q: '質問', a: '回答' }]);
  });

  it('デフォルトの質問集が用意されている', () => {
    expect(DEFAULT_SITE_LEGAL_FAQ_ITEMS.length).toBeGreaterThan(0);
    for (const item of DEFAULT_SITE_LEGAL_FAQ_ITEMS) {
      expect(item.q).not.toBe('');
      expect(item.a).not.toBe('');
    }
  });
});

describe('特商法表記', () => {
  it('揃った値はそのまま保存する（追記は空なら null）', () => {
    expect(normalizeLegalTokusho({ ...TOKUSHO, additionalNote: '  ' })).toEqual(
      TOKUSHO,
    );
    expect(
      normalizeLegalTokusho({ ...TOKUSHO, additionalNote: ' 追記 ' }),
    ).toEqual({ ...TOKUSHO, additionalNote: '追記' });
  });

  it('未指定は null（未設定に戻す）', () => {
    expect(normalizeLegalTokusho(undefined)).toBeNull();
    expect(normalizeLegalTokusho(null)).toBeNull();
  });

  it('電話番号が無いと保存できない', () => {
    expect(() =>
      normalizeLegalTokusho({ ...TOKUSHO, phone: '' }),
    ).toThrow('電話番号は必ずご記入下さい');
    expect(() =>
      normalizeLegalTokusho({ ...TOKUSHO, phone: '   ' }),
    ).toThrow('電話番号は必ずご記入下さい');
    const { phone: _phone, ...withoutPhone } = TOKUSHO;
    expect(() => normalizeLegalTokusho(withoutPhone)).toThrow(
      '電話番号は必ずご記入下さい',
    );
  });

  it('他の必須項目が欠けても保存できない', () => {
    expect(() =>
      normalizeLegalTokusho({ ...TOKUSHO, businessName: '' }),
    ).toThrow();
    expect(() => normalizeLegalTokusho({ ...TOKUSHO, address: '' })).toThrow();
    expect(() => normalizeLegalTokusho({ ...TOKUSHO, email: '' })).toThrow();
    expect(() =>
      normalizeLegalTokusho({ ...TOKUSHO, representativeName: '' }),
    ).toThrow();
  });

  it('読み取りは必須項目が欠けた保存値を null に倒す（公開しない）', () => {
    expect(parseLegalTokusho(null)).toBeNull();
    expect(parseLegalTokusho('x')).toBeNull();
    expect(parseLegalTokusho({ ...TOKUSHO, phone: '' })).toBeNull();
    expect(parseLegalTokusho(TOKUSHO)).toEqual(TOKUSHO);
    expect(
      parseLegalTokusho({ ...TOKUSHO, additionalNote: '' }),
    ).toEqual(TOKUSHO);
  });
});

describe('buildSiteLegal', () => {
  it('保存値を siteLegal の形に組み立てる（未設定は null のまま）', () => {
    expect(
      buildSiteLegal({
        siteLegalTermsText: null,
        siteLegalPrivacyText: null,
        siteLegalFaqItems: null,
        siteLegalTokusho: null,
      }),
    ).toEqual({
      termsText: null,
      privacyText: null,
      faqItems: null,
      tokusho: null,
    });
    expect(
      buildSiteLegal({
        siteLegalTermsText: '規約本文',
        siteLegalPrivacyText: 'ポリシー本文',
        siteLegalFaqItems: [{ q: '質問', a: '回答' }],
        siteLegalTokusho: TOKUSHO,
      }),
    ).toEqual({
      termsText: '規約本文',
      privacyText: 'ポリシー本文',
      faqItems: [{ q: '質問', a: '回答' }],
      tokusho: TOKUSHO,
    });
  });

  it('保存→読み取りの往復で値が保たれる', () => {
    const saved = {
      siteLegalTermsText: normalizeLegalTermsText(' 規約 '),
      siteLegalPrivacyText: normalizeLegalPrivacyText(' ポリシー '),
      siteLegalFaqItems: normalizeLegalFaqItems([{ q: ' q ', a: ' a ' }]),
      siteLegalTokusho: normalizeLegalTokusho(TOKUSHO),
    };
    const readBack = {
      siteLegalTermsText: parseLegalTermsText(saved.siteLegalTermsText),
      siteLegalPrivacyText: parseLegalPrivacyText(saved.siteLegalPrivacyText),
      siteLegalFaqItems: parseLegalFaqItems(saved.siteLegalFaqItems),
      siteLegalTokusho: parseLegalTokusho(saved.siteLegalTokusho),
    };
    expect(readBack).toEqual(saved);
    expect(buildSiteLegal(readBack).tokusho?.phone).toBe(TOKUSHO.phone);
  });
});
