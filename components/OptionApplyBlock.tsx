'use client';

// components/OptionApplyBlock.tsx
// 有料オプション（広告／課金）の未契約時の申込ブロック。
// 「広告は広告のところ、課金は課金に」（2026-12-11、初詣で確定）を
// スタンプラリーにも落とし、広告オプションは広告管理、課金オプションは
// 課金管理に置く。
// 申込フロー（初詣 PR #118 相当）: 「申し込む」を押すとまず確認画面
// （料金・期間・返金・同意みなし）が出る。確認画面で「申し込む」を
// 押して初めて申込APIが呼ばれ、申込記録と受付メール（契約者・
// 運営の両方）が作られ、その後ハンドオフリンクで本家の契約ページを
// 開く。キャンセル（または画面外クリック）では何も起きない
// （申込記録もメールも作られない）。別途の規約ページは作らず、
// 確認画面の条件表示＋確定で同意とみなす形。
// 決済先は既存の本家契約ページ（stamprally-account）のまま。
// スタンプラリー側に Square リンクは無いため新規作成しない。
import { useState } from 'react';
import { adminText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { auth } from '@/lib/firebase-client';
import { openHonkeLink } from '@/lib/honke-handoff-client';
import { ADMIN_CARD_SHADOW } from '@/components/AdminBrand';

export type OptionApplyKind = 'ads' | 'billing';

const HONKE_ACCOUNT_URL = 'https://push-taro.com/stamprally-account';

// 要確認: 料金は lib/option-apply.ts の定数と合わせる（月額・税別）。
const OPTION_PRICE_EXCL = '¥15,800';
const OPTION_AMOUNT_CHARGED = '¥17,380';

const cardStyle: React.CSSProperties = {
  backgroundColor: '#FBF6EA',
  border: '1px solid #E7D3AC',
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
  padding: 24,
  marginTop: 22,
};

const primaryButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: '#8B5E34',
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: '0 4px 12px rgba(139, 94, 52, 0.25)',
  fontFamily: 'inherit',
  marginTop: 12,
};

const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(15, 23, 42, 0.55)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1000,
  padding: 16,
};

const dialogStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: 18,
  boxShadow: '0 18px 48px rgba(15, 23, 42, 0.3)',
  padding: 24,
  maxWidth: 480,
  width: '100%',
  fontFamily: 'inherit',
};

const cancelButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: '#ffffff',
  color: '#475569',
  border: '1px solid #CBD5E1',
  borderRadius: 12,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

export function OptionApplyBlock({
  eventId,
  kind,
  locale,
}: {
  eventId: string;
  kind: OptionApplyKind;
  locale: Locale;
}) {
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submitApplication() {
    setSubmitting(true);
    setFailed(false);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('not signed in');
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/options/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ kind, confirmed: true }),
      });
      if (!res.ok) throw new Error('apply failed');
      setConfirming(false);
      await openHonkeLink({
        purpose: 'account',
        eventId,
        fallbackUrl: HONKE_ACCOUNT_URL,
      });
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section style={cardStyle}>
      <div style={{ fontWeight: 800, fontSize: 15, color: '#74471F' }}>
        {adminText(
          locale,
          kind === 'ads' ? 'adsOptionApplyTitle' : 'billingOptionApplyTitle',
        )}
      </div>
      <p style={{ fontSize: 13.5, color: '#475569', marginTop: 8, lineHeight: 1.7 }}>
        {adminText(
          locale,
          kind === 'ads' ? 'adsOptionApplyNote' : 'billingOptionApplyNote',
        )}
      </p>
      <button
        type="button"
        onClick={() => {
          setFailed(false);
          setConfirming(true);
        }}
        style={primaryButtonStyle}
      >
        {adminText(
          locale,
          kind === 'ads' ? 'adsOptionApplyButton' : 'billingOptionApplyButton',
        )}
      </button>

      {confirming ? (
        <div
          style={overlayStyle}
          role="dialog"
          aria-modal="true"
          aria-label={adminText(locale, 'optionConfirmTitle')}
          onClick={() => {
            if (!submitting) setConfirming(false);
          }}
        >
          <div style={dialogStyle} onClick={(event) => event.stopPropagation()}>
            <div style={{ fontWeight: 800, fontSize: 17, color: '#74471F' }}>
              {adminText(locale, 'optionConfirmTitle')}
            </div>
            <div
              style={{
                fontWeight: 700,
                fontSize: 15,
                color: '#1E293B',
                marginTop: 12,
              }}
            >
              {adminText(
                locale,
                kind === 'ads'
                  ? 'adsOptionApplyTitle'
                  : 'billingOptionApplyTitle',
              )}
            </div>
            <ul
              style={{
                fontSize: 14,
                color: '#334155',
                lineHeight: 1.9,
                marginTop: 10,
                paddingLeft: 20,
              }}
            >
              <li>
                {adminText(locale, 'optionConfirmPrice', {
                  priceExcl: OPTION_PRICE_EXCL,
                  amountCharged: OPTION_AMOUNT_CHARGED,
                })}
              </li>
              <li>{adminText(locale, 'optionConfirmPeriod')}</li>
              <li>{adminText(locale, 'optionConfirmNoRefund')}</li>
            </ul>
            <p style={{ fontSize: 13.5, color: '#475569', lineHeight: 1.7 }}>
              {adminText(locale, 'optionConfirmAgree')}
            </p>
            <p style={{ fontSize: 13.5, color: '#475569', lineHeight: 1.7 }}>
              {adminText(locale, 'optionConfirmProceedNote')}
            </p>
            {failed ? (
              <p
                role="alert"
                style={{ fontSize: 13.5, color: '#B91C1C', lineHeight: 1.7 }}
              >
                {adminText(locale, 'optionConfirmError')}
              </p>
            ) : null}
            <div
              style={{
                display: 'flex',
                gap: 12,
                justifyContent: 'flex-end',
                marginTop: 18,
              }}
            >
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirming(false)}
                style={cancelButtonStyle}
              >
                {adminText(locale, 'optionConfirmCancel')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitApplication()}
                style={{ ...primaryButtonStyle, marginTop: 0 }}
              >
                {adminText(
                  locale,
                  submitting ? 'optionConfirmSubmitting' : 'optionConfirmSubmit',
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
