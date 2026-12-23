'use client';

// components/AdminPasswordReset.tsx
// 主催者 管理画面のログイン共通「パスワードをお忘れですか」導線。
// ログインカード内のメールアドレス欄に入力済みのアドレス宛に、
// Firebase Auth のパスワード再設定メールを送る。
// 送信前に Auth の言語を表示言語へ合わせる（再設定メールの言語が
// ユーザーの言語になるようにするため。日本語利用者には日本語で届く）。
// 完了文はアカウントの登録有無に触れない中立な文面にし、
// 失敗時は汎用の失敗文だけを出す（ログイン自体の挙動には触れない）。
import { useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';

// Firebase Auth のメール言語コード。UI の zh は中国語全般を指すため
// 簡体字の zh-CN に寄せる。
const AUTH_LANGUAGE_CODE: Record<Locale, string> = {
  ja: 'ja',
  en: 'en',
  zh: 'zh-CN',
  ko: 'ko',
};

const linkStyle: React.CSSProperties = {
  display: 'block',
  margin: '14px auto 0',
  padding: 0,
  background: 'none',
  border: 'none',
  color: '#8B5E34',
  fontSize: 13.5,
  fontWeight: 600,
  textDecoration: 'underline',
  cursor: 'pointer',
};

const messageStyle: React.CSSProperties = {
  fontSize: 13.5,
  color: '#334155',
  marginTop: 10,
  textAlign: 'center',
};

export function AdminPasswordReset({
  locale,
  email,
}: {
  locale: Locale;
  /** ログインカードのメールアドレス欄に現在入力されている値 */
  email: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const handleReset = async () => {
    const target = email.trim();
    if (!target) {
      setMessage(adminText(locale, 'forgotPasswordNeedEmail'));
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      auth.languageCode = AUTH_LANGUAGE_CODE[locale];
      await sendPasswordResetEmail(auth, target);
      setMessage(adminText(locale, 'forgotPasswordDone'));
    } catch {
      setMessage(adminText(locale, 'forgotPasswordFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={() => void handleReset()}
        disabled={busy}
        style={{ ...linkStyle, opacity: busy ? 0.6 : 1 }}
      >
        {adminText(locale, 'forgotPasswordLink')}
      </button>
      {message && <p style={messageStyle}>{message}</p>}
    </div>
  );
}
