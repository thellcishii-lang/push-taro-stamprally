'use client';

// app/e/[eventId]/chat/friend/page.tsx
// 友達 QR の読み取り先。スマホのカメラで開かれる前提で、
// 端末認証を用意してその場で即接続し、1対1チャットへ進む。
// まだ参加登録していない場合はコードを控えて登録へ案内し、
// 登録後にチャット画面へ来た時点で接続する。
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
const adContainerStyle: React.CSSProperties = {
  padding: '16px 16px 32px',
  maxWidth: 480,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: '#f8fafc',
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};


type FriendLandingState =
  | 'connecting'
  | 'needs-registration'
  | 'invalid'
  | 'own'
  | 'failed';

export default function FriendQrLandingPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [state, setState] = useState<FriendLandingState>('connecting');
  const startedRef = useRef(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(`event-locale:${eventId}`);
      if (stored) setLocale(normalizeLocale(stored));
    } catch {
      // 読めなくても続行する
    }
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, [eventId]);

  useEffect(() => {
    void ensureVisitorUser(auth);
  }, []);

  useEffect(() => {
    if (!user || startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      const code =
        new URLSearchParams(window.location.search).get('code') ?? '';
      if (!code) {
        setState('invalid');
        return;
      }
      let name = '';
      try {
        name =
          window.localStorage.getItem(`event-chat-name:${eventId}`) ?? '';
      } catch {
        // 読めなくても続行する
      }
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/member-friends/qr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ eventId, code, name }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.friend?.threadId) {
          try {
            window.localStorage.removeItem(
              `member-friend-pending:${eventId}`,
            );
          } catch {
            // 消せなくても続行する
          }
          window.location.href = `/e/${eventId}/chat/member/${data.friend.threadId}`;
          return;
        }
        if (data.code === 'needs-registration') {
          try {
            window.localStorage.setItem(
              `member-friend-pending:${eventId}`,
              code,
            );
          } catch {
            // 保存できなくても案内は出す
          }
          setState('needs-registration');
          return;
        }
        if (res.status === 400) {
          setState('own');
          return;
        }
        if (res.status === 404) {
          setState('invalid');
          return;
        }
        setState('failed');
      } catch {
        setState('failed');
      }
    })();
  }, [user, eventId]);

  return (
    <main
      style={{
        ...adContainerStyle,
        backgroundColor: '#0a0a0a',
        color: '#f5f5f5',
        minHeight: '100dvh',
        boxSizing: 'border-box',
      }}
    >
      <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>
        {uiText(locale, 'friendAdd')}
      </h1>
      <p style={{ fontSize: 15, lineHeight: 1.7, marginTop: 18 }}>
        {state === 'connecting' && uiText(locale, 'friendConnecting')}
        {state === 'needs-registration' &&
          uiText(locale, 'friendRegisterFirst')}
        {state === 'invalid' && uiText(locale, 'friendInvalidQr')}
        {state === 'own' && uiText(locale, 'friendOwnQr')}
        {state === 'failed' && uiText(locale, 'friendActionFailed')}
      </p>
      {state === 'needs-registration' ? (
        <a
          href={`/e/${eventId}`}
          style={{
            display: 'inline-block',
            marginTop: 14,
            padding: '12px 20px',
            borderRadius: 999,
            backgroundColor: '#19b8a6',
            color: '#ffffff',
            fontSize: 15,
            fontWeight: 800,
            textDecoration: 'none',
          }}
        >
          {uiText(locale, 'friendRegisterButton')}
        </a>
      ) : (
        state !== 'connecting' && (
          <a
            href={`/e/${eventId}/chat/friend-add`}
            style={{
              display: 'inline-block',
              marginTop: 14,
              color: '#7dd3c8',
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            {uiText(locale, 'friendAdd')}
          </a>
        )
      )}
    </main>
  );
}
