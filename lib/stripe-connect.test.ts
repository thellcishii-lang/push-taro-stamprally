// lib/stripe-connect.test.ts
import { describe, expect, it, vi } from 'vitest';
import {
  applicationFeeAmount,
  connectAccountIdFromV2Event,
  connectStatusFromAccount,
  createConnectCheckout,
  createConnectedAccount,
  createOnboardingLink,
  parseApplicationFeePercent,
  type ConnectStripeClient,
} from './stripe-connect';

function mockClient(): ConnectStripeClient {
  return {
    v2: {
      core: {
        accounts: {
          create: vi.fn(async () => ({ id: 'acct_test123' })),
          retrieve: vi.fn(async () => ({
            configuration: {
              merchant: {
                capabilities: { card_payments: { status: 'active' } },
              },
            },
            requirements: {
              summary: { minimum_deadline: { status: 'eventually_due' } },
            },
          })),
        },
        accountLinks: {
          create: vi.fn(async () => ({ url: 'https://connect.stripe.test/link' })),
        },
        events: {
          retrieve: vi.fn(async () => ({
            id: 'evt_1',
            type: 'v2.core.account[requirements].updated',
            related_object: { id: 'acct_test123', type: 'v2.core.account' },
          })),
        },
      },
    },
    customers: {
      create: vi.fn(async () => ({ id: 'cus_test123' })),
    },
    checkout: {
      sessions: {
        create: vi.fn(async () => ({
          id: 'cs_test123',
          url: 'https://checkout.stripe.test/pay',
        })),
      },
    },
    subscriptions: {
      cancel: vi.fn(async () => ({})),
    },
    webhooks: {
      constructEvent: vi.fn(),
    },
    parseEventNotification: vi.fn(() => ({ id: 'evt_1' })),
  } as unknown as ConnectStripeClient;
}

describe('parseApplicationFeePercent / applicationFeeAmount', () => {
  it('未設定・不正・0以下は取り分なし（0）', () => {
    expect(parseApplicationFeePercent(undefined)).toBe(0);
    expect(parseApplicationFeePercent('')).toBe(0);
    expect(parseApplicationFeePercent('abc')).toBe(0);
    expect(parseApplicationFeePercent('-1')).toBe(0);
    expect(parseApplicationFeePercent('0')).toBe(0);
  });

  it('小数を受け付け、上限未満に丸める', () => {
    expect(parseApplicationFeePercent('2.5')).toBe(2.5);
    expect(parseApplicationFeePercent('150')).toBe(99.99);
  });

  it('金額に対する取り分は切り捨て', () => {
    expect(applicationFeeAmount(10000, 0)).toBe(0);
    expect(applicationFeeAmount(10000, 2.5)).toBe(250);
    expect(applicationFeeAmount(999, 10)).toBe(99);
  });
});

describe('connectStatusFromAccount', () => {
  it('active かつ期限付き要件なしなら決済可能・接続完了', () => {
    expect(
      connectStatusFromAccount({
        configuration: {
          merchant: { capabilities: { card_payments: { status: 'active' } } },
        },
        requirements: {
          summary: { minimum_deadline: { status: 'eventually_due' } },
        },
      }),
    ).toEqual({
      readyToProcessPayments: true,
      onboardingComplete: true,
      requirementsStatus: 'eventually_due',
    });
  });

  it('currently_due なら接続未完了、inactive なら決済不可', () => {
    expect(
      connectStatusFromAccount({
        configuration: {
          merchant: {
            capabilities: { card_payments: { status: 'inactive' } },
          },
        },
        requirements: {
          summary: { minimum_deadline: { status: 'currently_due' } },
        },
      }),
    ).toEqual({
      readyToProcessPayments: false,
      onboardingComplete: false,
      requirementsStatus: 'currently_due',
    });
  });

  it('空のアカウントでも落ちない', () => {
    expect(connectStatusFromAccount({})).toEqual({
      readyToProcessPayments: false,
      onboardingComplete: true,
      requirementsStatus: null,
    });
  });
});

describe('connectAccountIdFromV2Event', () => {
  it('related_object の acct_ を引く', () => {
    expect(
      connectAccountIdFromV2Event({
        related_object: { id: 'acct_abc', type: 'v2.core.account' },
      }),
    ).toBe('acct_abc');
  });

  it('acct_ でなければ null', () => {
    expect(
      connectAccountIdFromV2Event({
        related_object: { id: 'evt_1', type: 'v2.core.event' },
      }),
    ).toBeNull();
    expect(connectAccountIdFromV2Event({})).toBeNull();
  });
});

describe('createConnectedAccount / createOnboardingLink', () => {
  it('V2 で JP・dashboard full・responsibilities stripe で作る', async () => {
    const client = mockClient();
    const id = await createConnectedAccount(client, {
      displayName: '飯能神社',
      contactEmail: 'info@example.com',
    });
    expect(id).toBe('acct_test123');
    expect(client.v2.core.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        display_name: '飯能神社',
        contact_email: 'info@example.com',
        identity: { country: 'JP' },
        dashboard: 'full',
        defaults: {
          responsibilities: {
            fees_collector: 'stripe',
            losses_collector: 'stripe',
          },
        },
      }),
    );
    const params = (
      client.v2.core.accounts.create as ReturnType<typeof vi.fn>
    ).mock.calls[0][0] as Record<string, unknown>;
    expect(params).not.toHaveProperty('type');
  });

  it('オンボーディングリンクは account_onboarding で作る', async () => {
    const client = mockClient();
    const url = await createOnboardingLink(client, {
      accountId: 'acct_test123',
      returnUrl: 'https://example.test/return',
      refreshUrl: 'https://example.test/return',
    });
    expect(url).toBe('https://connect.stripe.test/link');
    expect(client.v2.core.accountLinks.create).toHaveBeenCalledWith({
      account: 'acct_test123',
      use_case: {
        type: 'account_onboarding',
        account_onboarding: {
          refresh_url: 'https://example.test/return',
          return_url: 'https://example.test/return',
        },
      },
    });
  });
});

describe('createConnectCheckout', () => {
  it('一括払い: 金額だけの price_data を接続アカウント上に作る（取り分なし）', async () => {
    const client = mockClient();
    const result = await createConnectCheckout(client, {
      accountId: 'acct_test123',
      customerId: null,
      customerName: 'テスト屋台',
      amount: 5000,
      billingType: 'one-time',
      productName: 'Push-taro.スタンプラリー 参加店 料金',
      metadata: { contractId: 'c1', eventId: 'e1', exhibitorId: 'x1' },
      successUrl: 'https://example.test/ok',
      cancelUrl: 'https://example.test/ng',
      feePercent: 0,
    });
    expect(result).toEqual({
      sessionId: 'cs_test123',
      url: 'https://checkout.stripe.test/pay',
      customerId: 'cus_test123',
    });
    expect(client.customers.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'テスト屋台' }),
      { stripeAccount: 'acct_test123' },
    );
    const [params, options] = (
      client.checkout.sessions.create as ReturnType<typeof vi.fn>
    ).mock.calls[0];
    expect(options).toEqual({ stripeAccount: 'acct_test123' });
    expect(params.mode).toBe('payment');
    expect(params.line_items[0].price_data).toEqual({
      currency: 'jpy',
      unit_amount: 5000,
      product_data: { name: 'Push-taro.スタンプラリー 参加店 料金' },
    });
    expect(params.payment_intent_data).not.toHaveProperty(
      'application_fee_amount',
    );
  });

  it('取り分ありの一括払いは application_fee_amount を付ける', async () => {
    const client = mockClient();
    await createConnectCheckout(client, {
      accountId: 'acct_test123',
      customerId: 'cus_existing',
      customerName: 'テスト屋台',
      amount: 10000,
      billingType: 'one-time',
      productName: '料金',
      metadata: {},
      successUrl: 'https://example.test/ok',
      cancelUrl: 'https://example.test/ng',
      feePercent: 2.5,
    });
    expect(client.customers.create).not.toHaveBeenCalled();
    const [params] = (
      client.checkout.sessions.create as ReturnType<typeof vi.fn>
    ).mock.calls[0];
    expect(params.payment_intent_data.application_fee_amount).toBe(250);
  });

  it('月額は subscription モードで application_fee_percent を付ける', async () => {
    const client = mockClient();
    await createConnectCheckout(client, {
      accountId: 'acct_test123',
      customerId: 'cus_existing',
      customerName: 'テスト屋台',
      amount: 3000,
      billingType: 'subscription',
      productName: '月額料金',
      metadata: {},
      successUrl: 'https://example.test/ok',
      cancelUrl: 'https://example.test/ng',
      feePercent: 3,
    });
    const [params, options] = (
      client.checkout.sessions.create as ReturnType<typeof vi.fn>
    ).mock.calls[0];
    expect(options).toEqual({ stripeAccount: 'acct_test123' });
    expect(params.mode).toBe('subscription');
    expect(params.line_items[0].price_data.recurring).toEqual({
      interval: 'month',
    });
    expect(params.subscription_data.application_fee_percent).toBe(3);
  });
});
