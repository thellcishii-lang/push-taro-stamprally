// lib/option-apply.ts
// 有料オプション（広告オプション／課金オプション）の申込まわり。
//
// スタンプラリーのオプション申込・決済は本家の契約ページで行う
// （components/OptionApplyBlock のハンドオフリンク。スタンプラリー側に
// Square リンクは無く、既存の契約ページ導線が決済先）。このモジュールは
// その手前に挟む確認画面の条件と、申込・決済完了のメールを担う:
// - 申込時: 確認画面で確定したら申込を記録し、契約者と運営の
//   両方へ申込受付メールを送る。その後、本家の契約ページで
//   決済に進む（決済リンクはメールにも入れる）。
// - 決済完了時: 本家で決済が完了するとプロビジョニング更新で
//   オプションが有効化されるため、その遷移（無効→有効）を検知
//   して、契約者へ決済完了メール、運営へ決済完了通知メールを
//   送る。既に有効な状態への再送では送らない（二重送信防止）。
// 送信はすべてベストエフォート: 失敗しても申込・更新は止めない。
//
// 要確認: 料金は初詣の月額継続レート（¥15,800 税別）に合わせた
// 定数。スタンプラリーの正式なオプション料金が異なる場合はここだけ直す。
import { sendEmail } from './mailer';
import { OPERATOR_ALERT_EMAIL } from './monitoring';

export type OptionApplyKind = 'ads' | 'billing';

export const OPTION_MONTHLY_PRICE_EXCL = 15800;
export const OPTION_MONTHLY_AMOUNT_CHARGED = 17380;

/** 本家の契約ページ（既存の申込導線と同じリンク。新規リンクは作らない）。 */
export const HONKE_ACCOUNT_URL = 'https://push-taro.com/stamprally-account';

export const OPTION_LABELS: Record<OptionApplyKind, string> = {
  ads: '広告オプション',
  billing: '課金オプション（参加店課金）',
};

export function parseOptionApplyKind(value: unknown): OptionApplyKind | null {
  return value === 'ads' || value === 'billing' ? value : null;
}

export interface OptionApplicationRecord {
  kind: OptionApplyKind;
  eventId: string;
  eventName: string;
  contractId: string;
  organizerEmail: string;
  priceExcl: number;
  amountCharged: number;
  createdAt: string;
}

/** 申込記録のコレクション（プロジェクト配下）。 */
export const OPTION_APPLICATIONS_COLLECTION = 'optionApplications';

export function formatYen(amount: number): string {
  return `¥${amount.toLocaleString('ja-JP')}`;
}

// ─── 決済完了（有効化）の遷移判定 ───

export interface OptionEnabledState {
  billingOptionEnabled: boolean;
  adsOptionEnabled: boolean;
}

/**
 * プロビジョニング更新で新たに有効化されたオプションを返す。
 * 無効→有効の遷移だけを「決済完了」として扱い、既に有効な状態への
 * 再送では空を返す（二重送信防止）。
 */
export function detectOptionActivations(
  before: OptionEnabledState,
  after: OptionEnabledState,
): OptionApplyKind[] {
  const activated: OptionApplyKind[] = [];
  if (!before.billingOptionEnabled && after.billingOptionEnabled) {
    activated.push('billing');
  }
  if (!before.adsOptionEnabled && after.adsOptionEnabled) {
    activated.push('ads');
  }
  return activated;
}

// ─── メール文面（純粋関数） ───

const FOOTER = `
<hr />
<p><strong>Push-taro.com</strong></p>
<p>運営会社：the合同会社</p>
<p><a href="mailto:info@push-taro.com">info@push-taro.com</a></p>
`;

/** 決済ボタンの色は機能別統一（2026-11-24 決定）: 決済は Push-taro オレンジ。 */
const PAYMENT_BUTTON_COLOR = '#ff4500';

function paymentButton(url: string): string {
  return `
<p>
<a href="${url}" style="display:inline-block;padding:12px 24px;background:${PAYMENT_BUTTON_COLOR};color:#fff;border-radius:6px;text-decoration:none;font-weight:bold;">
契約ページで決済へ進む
</a>
</p>`;
}

export interface OptionMailContext {
  kind: OptionApplyKind;
  eventName: string;
  eventId: string;
  contractId: string;
  organizerEmail: string;
  applicationId?: string;
}

export function buildApplicationMailForOrganizer(
  ctx: OptionMailContext,
): { subject: string; html: string } {
  const label = OPTION_LABELS[ctx.kind];
  return {
    subject: `${label}のお申し込みを受け付けました`,
    html: `
<p>${label}のお申し込みを受け付けました。</p>
<p>プロジェクト：${ctx.eventName}</p>
<p>料金：月額 ${formatYen(OPTION_MONTHLY_PRICE_EXCL)}（税別）／ ${formatYen(OPTION_MONTHLY_AMOUNT_CHARGED)}（税込）</p>
<p>決済はまだ完了していません。下のボタンから契約ページに進み、決済を完了してください。決済が完了するとオプションが有効になります。</p>
${paymentButton(HONKE_ACCOUNT_URL)}
<p>※お申し込み後の返金はできません。</p>
${FOOTER}`,
  };
}

export function buildApplicationMailForOperator(
  ctx: OptionMailContext,
): { subject: string; html: string } {
  const label = OPTION_LABELS[ctx.kind];
  return {
    subject: `${label}の申込通知（${ctx.eventName}）`,
    html: `
<p>スタンプラリーのオプション申込がありました。</p>
<p>オプション：${label}</p>
<p>プロジェクト：${ctx.eventName}（${ctx.eventId}）</p>
<p>契約者：${ctx.organizerEmail}</p>
<p>契約ID：${ctx.contractId}</p>
<p>料金：月額 ${formatYen(OPTION_MONTHLY_PRICE_EXCL)}（税別）／ ${formatYen(OPTION_MONTHLY_AMOUNT_CHARGED)}（税込）</p>
${ctx.applicationId ? `<p>申込ID：${ctx.applicationId}</p>` : ''}
<p>※決済はまだ完了していません（本家の契約ページでの決済待ちです）。</p>
${FOOTER}`,
  };
}

export function buildCompletionMailForOrganizer(
  ctx: OptionMailContext,
): { subject: string; html: string } {
  const label = OPTION_LABELS[ctx.kind];
  return {
    subject: `${label}の決済が完了しました`,
    html: `
<p>${label}の決済が完了し、オプションが有効になりました。</p>
<p>プロジェクト：${ctx.eventName}</p>
<p>料金：月額 ${formatYen(OPTION_MONTHLY_PRICE_EXCL)}（税別）／ ${formatYen(OPTION_MONTHLY_AMOUNT_CHARGED)}（税込）</p>
<p>管理画面からそのままご利用いただけます。</p>
${FOOTER}`,
  };
}

export function buildCompletionMailForOperator(
  ctx: OptionMailContext,
): { subject: string; html: string } {
  const label = OPTION_LABELS[ctx.kind];
  return {
    subject: `${label}の決済完了通知（${ctx.eventName}）`,
    html: `
<p>スタンプラリーのオプション決済が完了し、有効化されました。</p>
<p>オプション：${label}</p>
<p>プロジェクト：${ctx.eventName}（${ctx.eventId}）</p>
<p>契約者：${ctx.organizerEmail}</p>
<p>契約ID：${ctx.contractId}</p>
<p>料金：月額 ${formatYen(OPTION_MONTHLY_PRICE_EXCL)}（税別）／ ${formatYen(OPTION_MONTHLY_AMOUNT_CHARGED)}（税込）</p>
${FOOTER}`,
  };
}

// ─── 送信（ベストエフォート） ───

async function sendBestEffort(
  to: string,
  built: { subject: string; html: string },
  logTag: string,
): Promise<boolean> {
  if (!to) {
    console.error(`[${logTag}] 送信先メールアドレスが無いため送信をスキップしました`);
    return false;
  }
  try {
    const result = await sendEmail({
      to,
      subject: built.subject,
      html: built.html,
    });
    if (!result.success) {
      console.error(`[${logTag}] メール送信に失敗しました: ${result.error || 'unknown'}`);
    }
    return result.success;
  } catch (error) {
    console.error(
      `[${logTag}] メール送信エラー:`,
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

/** 申込受付メールを契約者と運営の両方へ送る。 */
export async function sendOptionApplicationEmails(
  ctx: OptionMailContext,
): Promise<{ organizerSent: boolean; operatorSent: boolean }> {
  const [organizerSent, operatorSent] = await Promise.all([
    sendBestEffort(
      ctx.organizerEmail,
      buildApplicationMailForOrganizer(ctx),
      'option-apply',
    ),
    sendBestEffort(
      OPERATOR_ALERT_EMAIL,
      buildApplicationMailForOperator(ctx),
      'option-apply',
    ),
  ]);
  return { organizerSent, operatorSent };
}

/** 決済完了メールを契約者と運営の両方へ送る。 */
export async function sendOptionCompletionEmails(
  ctx: OptionMailContext,
): Promise<{ organizerSent: boolean; operatorSent: boolean }> {
  const [organizerSent, operatorSent] = await Promise.all([
    sendBestEffort(
      ctx.organizerEmail,
      buildCompletionMailForOrganizer(ctx),
      'option-complete',
    ),
    sendBestEffort(
      OPERATOR_ALERT_EMAIL,
      buildCompletionMailForOperator(ctx),
      'option-complete',
    ),
  ]);
  return { organizerSent, operatorSent };
}
