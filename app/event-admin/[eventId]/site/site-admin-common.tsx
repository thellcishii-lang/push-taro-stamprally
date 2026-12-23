'use client';

// app/event-admin/[eventId]/site/site-admin-common.tsx
// 特設サイト管理まわりの画面（設定TOP・サイト編集・AI設定）で共用する
// ログイン画面と API 呼び出し。作法は広告管理（ads/page.tsx）と同じ。
import { useCallback, useState } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import type { Locale } from '@/lib/i18n';
import { AdminLanguageSelect } from '@/components/AdminLocale';
import { AdminPasswordReset } from '@/components/AdminPasswordReset';
import {
  ADMIN_CARD_BORDER,
  ADMIN_CARD_SHADOW,
  ADMIN_PAGE_BG,
  AdminBrandBar,
  ButtonSpinner,
  adminButtonContentStyle,
} from '@/components/AdminBrand';
import { adminText } from '@/lib/ui-text';
import type { User } from 'firebase/auth';

export const siteContainerStyle: React.CSSProperties = {
  padding: '20px 16px 48px',
  maxWidth: 880,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: ADMIN_PAGE_BG,
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

export const siteCardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
};

export const siteInputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: '1px solid #E8DCC4',
  borderRadius: 12,
  fontSize: 14,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

export const siteLabelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 12,
};

export const sitePrimaryButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: '#8B5E34',
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: '0 4px 12px rgba(139, 94, 52, 0.25)',
};

/** 主催者 API 呼び出し（ID トークン付き）。広告管理の callApi と同じ作法。 */
export function useSiteCallApi(user: User | null, locale: Locale) {
  return useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error(adminText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const res = await fetch(path, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...(init?.headers ?? {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ??
            adminText(locale, 'apiError', { status: String(res.status) }),
        );
      }
      return data;
    },
    [user, locale],
  );
}

/** 未ログイン時のログイン画面（広告管理と同じ構成）。 */
export function SiteLoginForm({
  locale,
  onLocaleChange,
}: {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const handleLogin = async () => {
    setBusy(true);
    setMessage('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setMessage(adminText(locale, 'loginFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main style={{ ...siteContainerStyle, maxWidth: 480 }}>
      <AdminBrandBar
        right={
          <AdminLanguageSelect locale={locale} onChange={onLocaleChange} />
        }
      />
      <section style={{ ...siteCardStyle, padding: 24, marginTop: 16 }}>
        <h1 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 16px' }}>
          {adminText(locale, 'adminLoginTitle')}
        </h1>
        <label style={siteLabelStyle}>
          {adminText(locale, 'emailLabel')}
          <input
            style={siteInputStyle}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label style={siteLabelStyle}>
          {adminText(locale, 'passwordLabel')}
          <input
            style={siteInputStyle}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button
          onClick={handleLogin}
          disabled={busy}
          style={{ ...sitePrimaryButtonStyle, width: '100%' }}
        >
          <span style={adminButtonContentStyle}>
            {busy && <ButtonSpinner />}
            {adminText(locale, 'loginButton')}
          </span>
        </button>
        {message && (
          <p style={{ color: '#b91c1c', marginTop: 12, fontSize: 14 }}>
            {message}
          </p>
        )}
        <AdminPasswordReset locale={locale} email={email} />
      </section>
    </main>
  );
}
