'use client';

// app/e/[eventId]/advertiser-login/page.tsx
// Push-taro.スタンプラリー の広告主専用ログイン画面。
// 参加店の消込・店舗ページとは入口を分け、広告主宛のメール
// （パスワード通知・再発行）はすべてここへ案内する。
// ログインの作法は参加店と同じ（メール+プロジェクト専用パスワード →
// カスタムトークンのセッション）。ログイン後は広告・広告主ページの
// 編集画面（/e/{eventId}/shop の広告主表示）へ進む。
// 参加店のアカウントで入った場合は店舗ページへ案内する。
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  User,
  onAuthStateChanged,
  signInWithCustomToken,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { normalizeLocale, type Locale, DEFAULT_LOCALE } from '@/lib/i18n';
import { redeemText, uiText } from '@/lib/ui-text';
import { exhibitorSessionScope } from '@/lib/exhibitor-session-uid';
import { themeCssVars } from '@/lib/theme-color';
import PasswordInput from '@/components/PasswordInput';
import PoweredByFooter from '@/components/PoweredByFooter';

const VIOLET = '#6d28d9';

const containerStyle: React.CSSProperties = {
  padding: '16px 16px 32px',
  maxWidth: 480,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: '#f8fafc',
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '12px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 16,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const primaryButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '14px 20px',
  fontWeight: 700,
  fontSize: 16,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
};

export default function AdvertiserLoginPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [themeColor, setThemeColor] = useState<string | null>(null);
  const [eventName, setEventName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotMessage, setForgotMessage] = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/public`);
        if (!res.ok || !active) return;
        const data = await res.json().catch(() => ({}));
        setLocale(normalizeLocale(data.event?.defaultLocale));
        if (typeof data.event?.themeColor === 'string') {
          setThemeColor(data.event.themeColor);
        }
        if (typeof data.event?.name === 'string') setEventName(data.event.name);
      } catch {
        // 表示情報が取れなくてもログイン自体は止めない
      }
    })();
    return () => {
      active = false;
    };
  }, [eventId]);

  // このプロジェクトのセッションが既にあれば、種類を見て編集画面へ進む。
  const goToConsole = useCallback(
    async (currentUser: User) => {
      try {
        const idToken = await currentUser.getIdToken();
        const res = await fetch(`/api/events/${eventId}/exhibitor-me`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.exhibitor) {
          router.replace(`/e/${eventId}/shop`);
          return true;
        }
      } catch {
        // 判定できなければログイン画面に留まる
      }
      return false;
    },
    [eventId, router],
  );

  useEffect(() => {
    if (!authReady || !user) return;
    if (exhibitorSessionScope(user.uid, eventId) !== 'own') return;
    void goToConsole(user);
  }, [authReady, user, eventId, goToConsole]);

  const handleLogin = async () => {
    setBusy(true);
    setLoginError('');
    try {
      const res = await fetch(`/api/events/${eventId}/exhibitor-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.customToken !== 'string') {
        throw new Error('login failed');
      }
      const credential = await signInWithCustomToken(auth, data.customToken);
      const moved = await goToConsole(credential.user);
      if (!moved) router.replace(`/e/${eventId}/shop`);
    } catch {
      setLoginError(redeemText(locale, 'loginFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setForgotMessage(redeemText(locale, 'forgotPasswordNeedEmail'));
      return;
    }
    setForgotBusy(true);
    setForgotMessage('');
    try {
      const res = await fetch(`/api/events/${eventId}/exhibitor-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error('request failed');
      setForgotMessage(redeemText(locale, 'forgotPasswordDone'));
    } catch {
      setForgotMessage(redeemText(locale, 'forgotPasswordFailed'));
    } finally {
      setForgotBusy(false);
    }
  };

  if (!authReady) {
    return (
      <main style={containerStyle}>{uiText(locale, 'loading')}</main>
    );
  }

  return (
    <main
      style={{ ...containerStyle, ...themeCssVars(themeColor) } as React.CSSProperties}
    >
      <h1 style={{ fontSize: 20, fontWeight: 800, margin: '8px 0 0' }}>
        {eventName}
      </h1>
      <section style={{ ...cardStyle, padding: 20, marginTop: 16 }}>
        <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
          {redeemText(locale, 'advertiserLoginTitle')}
        </h2>
        <p style={{ fontSize: 13.5, lineHeight: 1.7, margin: '10px 0 0' }}>
          {redeemText(locale, 'advertiserLoginNote')}
        </p>
        <label
          style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 16 }}
        >
          {redeemText(locale, 'emailLabel')}
          <input
            style={inputStyle}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label
          style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 12 }}
        >
          {redeemText(locale, 'passwordLabel')}
          <PasswordInput
            style={inputStyle}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
          />
        </label>
        <button
          onClick={() => void handleLogin()}
          disabled={busy}
          style={{ ...primaryButtonStyle, marginTop: 20, opacity: busy ? 0.6 : 1 }}
        >
          {redeemText(locale, 'loginButton')}
        </button>
        <button
          onClick={() => void handleForgotPassword()}
          disabled={forgotBusy}
          style={{
            display: 'block',
            margin: '14px auto 0',
            padding: 0,
            background: 'none',
            border: 'none',
            color: VIOLET,
            fontSize: 13.5,
            fontWeight: 600,
            textDecoration: 'underline',
            cursor: 'pointer',
            opacity: forgotBusy ? 0.6 : 1,
          }}
        >
          {redeemText(locale, 'forgotPasswordLink')}
        </button>
        {forgotMessage && (
          <p
            style={{
              fontSize: 13.5,
              color: '#334155',
              marginTop: 10,
              textAlign: 'center',
            }}
          >
            {forgotMessage}
          </p>
        )}
        {loginError && (
          <p
            style={{
              fontSize: 14,
              fontWeight: 600,
              color: '#b91c1c',
              marginTop: 12,
            }}
          >
            {loginError}
          </p>
        )}
        <p style={{ marginTop: 18, fontSize: 13.5 }}>
          <a
            href={`/e/${eventId}/shop`}
            style={{ color: VIOLET, fontWeight: 700 }}
          >
            {redeemText(locale, 'advertiserToShopLogin')}
          </a>
        </p>
      </section>
      <PoweredByFooter />
    </main>
  );
}
