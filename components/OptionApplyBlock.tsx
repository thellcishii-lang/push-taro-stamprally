'use client';

// components/OptionApplyBlock.tsx
// 有料オプション（広告／課金）の未契約時の申込ブロック。
// 「広告は広告のところ、課金は課金に」（2026-12-11、初詣で確定）を
// スタンプラリーにも落とし、広告オプションは広告管理、課金オプションは
// 課金管理に置く。申込そのものは本家の契約ページで行うため、
// ボタンはハンドオフリンクで契約ページを開く（クーポンオプションの
// 申込ブロックと同じ作法）。確認画面＋申込メールは後段で扱う。
import { adminText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { openHonkeLink } from '@/lib/honke-handoff-client';
import { ADMIN_CARD_SHADOW } from '@/components/AdminBrand';

export type OptionApplyKind = 'ads' | 'billing';

const HONKE_ACCOUNT_URL = 'https://push-taro.com/stamprally-account';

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

export function OptionApplyBlock({
  eventId,
  kind,
  locale,
}: {
  eventId: string;
  kind: OptionApplyKind;
  locale: Locale;
}) {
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
        onClick={() =>
          void openHonkeLink({
            purpose: 'account',
            eventId,
            fallbackUrl: HONKE_ACCOUNT_URL,
          })
        }
        style={primaryButtonStyle}
      >
        {adminText(
          locale,
          kind === 'ads' ? 'adsOptionApplyButton' : 'billingOptionApplyButton',
        )}
      </button>
    </section>
  );
}
