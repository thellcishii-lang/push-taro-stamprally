'use client';

// components/OperatorChatPushButton.tsx
// 運営側（参加店・主催者）のチャット新着プッシュの有効化ボタン。
// 許可済みの端末では開いたときにトークンを登録し直し、未許可では
// ボタンで許可を求める。拒否済みでは設定の案内だけ出す。
import { useCallback, useEffect, useState } from 'react';
import { auth, requestFCMToken } from '@/lib/firebase-client';

type PushState = 'unknown' | 'granted' | 'default' | 'denied' | 'unsupported';

export function OperatorChatPushButton({
  endpoint,
}: {
  /** トークン登録先（例: /api/events/{eventId}/chat/exhibitor/push-token） */
  endpoint: string;
}) {
  const [state, setState] = useState<PushState>('unknown');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const registerToken = useCallback(async (): Promise<boolean> => {
    try {
      const user = auth.currentUser;
      if (!user) return false;
      const fcmToken = await requestFCMToken();
      if (!fcmToken) return false;
      const idToken = await user.getIdToken();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ fcmToken }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, [endpoint]);

  useEffect(() => {
    if (typeof Notification === 'undefined') {
      setState('unsupported');
      return;
    }
    const permission = Notification.permission;
    setState(permission);
    if (permission === 'granted') {
      // 許可済みなら開いたときに付け直す（許可ダイアログは出さない）
      void registerToken();
    }
  }, [registerToken]);

  const enable = async () => {
    setBusy(true);
    setMessage('');
    try {
      const permission = await Notification.requestPermission();
      setState(permission);
      if (permission !== 'granted') {
        setMessage(
          permission === 'denied'
            ? '通知が拒否されています。端末の設定から通知を許可してください。'
            : '許可されませんでした。もう一度お試しください。',
        );
        return;
      }
      const ok = await registerToken();
      setMessage(
        ok
          ? '通知を有効にしました。閉じている間の新着も届きます。'
          : '登録に失敗しました。もう一度お試しください。',
      );
    } catch {
      setMessage('登録に失敗しました。もう一度お試しください。');
    } finally {
      setBusy(false);
    }
  };

  if (state === 'unsupported' || state === 'unknown') return null;

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
        margin: '8px 0',
      }}
    >
      {state === 'granted' ? (
        <span style={{ fontSize: 13, opacity: 0.85 }}>
          🔔 チャットの新着通知は有効です
        </span>
      ) : (
        <button
          type="button"
          onClick={enable}
          disabled={busy}
          style={{
            padding: '8px 14px',
            borderRadius: 999,
            border: '1px solid currentColor',
            background: 'transparent',
            color: 'inherit',
            fontSize: 13,
            cursor: busy ? 'default' : 'pointer',
          }}
        >
          {busy ? '登録中…' : '🔔 チャットの新着通知を有効化'}
        </button>
      )}
      {state === 'denied' && !message && (
        <span style={{ fontSize: 13, opacity: 0.85 }}>
          通知が拒否されています。端末の設定から通知を許可してください。
        </span>
      )}
      {message && <span style={{ fontSize: 13 }}>{message}</span>}
    </div>
  );
}
