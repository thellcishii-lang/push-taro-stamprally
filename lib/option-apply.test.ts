// lib/option-apply.test.ts
// オプション申込まわり:
// - 有効化の遷移判定（無効→有効だけが決済完了。既に有効への再送は空）
// - メール文面（料金・決済リンク・未完了の明記）
// - 送信は契約者と運営の両方へ（ベストエフォート）
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
}));

vi.mock('./mailer', () => ({
  sendEmail: mocks.sendEmail,
}));

import {
  OPTION_MONTHLY_AMOUNT_CHARGED,
  OPTION_MONTHLY_PRICE_EXCL,
  buildApplicationMailForOperator,
  buildApplicationMailForOrganizer,
  buildCompletionMailForOperator,
  buildCompletionMailForOrganizer,
  detectOptionActivations,
  parseOptionApplyKind,
  sendOptionApplicationEmails,
  sendOptionCompletionEmails,
} from './option-apply';

const CTX = {
  kind: 'billing' as const,
  eventName: 'テスト商店街',
  eventId: 'event-1',
  contractId: 'contract-1',
  organizerEmail: 'owner@example.com',
  applicationId: 'app-1',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendEmail.mockResolvedValue({ success: true });
});

describe('detectOptionActivations', () => {
  it('無効→有効の遷移だけを返す', () => {
    expect(
      detectOptionActivations(
        { billingOptionEnabled: false, adsOptionEnabled: false },
        { billingOptionEnabled: true, adsOptionEnabled: false },
      ),
    ).toEqual(['billing']);
    expect(
      detectOptionActivations(
        { billingOptionEnabled: false, adsOptionEnabled: false },
        { billingOptionEnabled: true, adsOptionEnabled: true },
      ),
    ).toEqual(['billing', 'ads']);
  });

  it('既に有効な状態への再送では空（決済完了メールを二重送信しない）', () => {
    expect(
      detectOptionActivations(
        { billingOptionEnabled: true, adsOptionEnabled: true },
        { billingOptionEnabled: true, adsOptionEnabled: true },
      ),
    ).toEqual([]);
  });

  it('有効→無効では空', () => {
    expect(
      detectOptionActivations(
        { billingOptionEnabled: true, adsOptionEnabled: false },
        { billingOptionEnabled: false, adsOptionEnabled: false },
      ),
    ).toEqual([]);
  });
});

describe('parseOptionApplyKind', () => {
  it('ads / billing だけを受け付ける', () => {
    expect(parseOptionApplyKind('ads')).toBe('ads');
    expect(parseOptionApplyKind('billing')).toBe('billing');
    expect(parseOptionApplyKind('coupon')).toBeNull();
    expect(parseOptionApplyKind(undefined)).toBeNull();
  });
});

describe('メール文面', () => {
  it('料金は税別 ¥15,800 / 税込 ¥17,380', () => {
    expect(OPTION_MONTHLY_PRICE_EXCL).toBe(15800);
    expect(OPTION_MONTHLY_AMOUNT_CHARGED).toBe(17380);
  });

  it('申込受付メール（契約者）は料金と決済リンク、未完了の旨を含む', () => {
    const mail = buildApplicationMailForOrganizer(CTX);
    expect(mail.html).toContain('¥15,800（税別）');
    expect(mail.html).toContain('¥17,380（税込）');
    expect(mail.html).toContain('https://push-taro.com/stamprally-account');
    expect(mail.html).toContain('決済はまだ完了していません');
    expect(mail.html).toContain('返金はできません');
  });

  it('申込通知メール（運営）は契約情報と未完了の旨を含む', () => {
    const mail = buildApplicationMailForOperator(CTX);
    expect(mail.html).toContain('テスト商店街');
    expect(mail.html).toContain('contract-1');
    expect(mail.html).toContain('owner@example.com');
    expect(mail.html).toContain('app-1');
    expect(mail.html).toContain('決済はまだ完了していません');
  });

  it('決済完了メールは有効化を伝える', () => {
    const organizerMail = buildCompletionMailForOrganizer(CTX);
    expect(organizerMail.html).toContain('決済が完了し');
    expect(organizerMail.html).toContain('有効になりました');
    const operatorMail = buildCompletionMailForOperator(CTX);
    expect(operatorMail.html).toContain('有効化されました');
  });
});

describe('送信', () => {
  it('申込メールは契約者と運営の両方へ送る', async () => {
    const result = await sendOptionApplicationEmails(CTX);
    expect(result).toEqual({ organizerSent: true, operatorSent: true });
    const recipients = mocks.sendEmail.mock.calls.map((call) => call[0].to);
    expect(recipients).toContain('owner@example.com');
    expect(recipients).toContain('info@push-taro.com');
  });

  it('決済完了メールは契約者と運営の両方へ送る', async () => {
    const result = await sendOptionCompletionEmails(CTX);
    expect(result).toEqual({ organizerSent: true, operatorSent: true });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
  });

  it('送信失敗でも例外にしない（ベストエフォート）', async () => {
    mocks.sendEmail.mockRejectedValue(new Error('smtp down'));
    const result = await sendOptionApplicationEmails(CTX);
    expect(result).toEqual({ organizerSent: false, operatorSent: false });
  });
});
