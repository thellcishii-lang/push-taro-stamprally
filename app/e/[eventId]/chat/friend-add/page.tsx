'use client';

// app/e/[eventId]/chat/friend-add/page.tsx
// 友達追加画面。自分の QR 表示、画面内 QR 読み取り、友達申請の
// 受付設定、届いた申請の承諾・辞退、友達一覧をここに集約する。
// QR でつながった場合はその場で 1対1 チャットへ進む。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import {
  MemberFriendsPanel,
  type MemberBlockedViewItem,
  type MemberFriendViewItem,
} from '@/components/MemberFriendsPanel';
// スタンプラリーには AdsPublic が無いため、chat/friend と同じローカル定義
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

interface FriendAddSummary {
  registered: boolean;
  friendSettings: { acceptRequests: boolean; friendCode: string };
  friends: MemberFriendViewItem[];
  friendRequests: MemberFriendViewItem[];
  outgoingFriendRequests: MemberFriendViewItem[];
  blockedMembers: MemberBlockedViewItem[];
}

interface FriendApiError extends Error {
  code?: string;
  status?: number;
}

export default function FriendAddPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [summary, setSummary] = useState<FriendAddSummary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const pendingFriendHandledRef = useRef(false);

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

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      setSummary(data as FriendAddSummary);
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 20000);
    return () => clearInterval(timer);
  }, [load]);

  const storedName = useCallback((): string => {
    try {
      return window.localStorage.getItem(`event-chat-name:${eventId}`) ?? '';
    } catch {
      return '';
    }
  }, [eventId]);

  const friendApi = useCallback(
    async (
      path: string,
      init: RequestInit,
    ): Promise<Record<string, unknown>> => {
      if (!user) throw new Error('not signed in');
      const idToken = await user.getIdToken();
      const res = await fetch(path, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...(init.headers ?? {}),
        },
      });
      const data = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!res.ok) {
        const error = new Error(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'friendActionFailed'),
        ) as FriendApiError;
        if (typeof data.code === 'string') error.code = data.code;
        error.status = res.status;
        throw error;
      }
      return data;
    },
    [user, locale],
  );

  const connectByQr = useCallback(
    async (code: string) => {
      if (busy) return;
      setBusy(true);
      setMessage(uiText(locale, 'friendConnecting'));
      setNeedsRegistration(false);
      try {
        const data = await friendApi('/api/member-friends/qr', {
          method: 'POST',
          body: JSON.stringify({ eventId, code, name: storedName() }),
        });
        const friend = data.friend as
          | { threadId?: string | null }
          | undefined;
        try {
          window.localStorage.removeItem(`member-friend-pending:${eventId}`);
        } catch {
          // 消せなくても続行する
        }
        if (friend?.threadId) {
          window.location.href = `/e/${eventId}/chat/member/${friend.threadId}`;
          return;
        }
        setMessage(uiText(locale, 'friendConnected'));
        await load();
      } catch (error) {
        const apiError = error as FriendApiError;
        if (apiError.code === 'needs-registration') {
          try {
            window.localStorage.setItem(
              `member-friend-pending:${eventId}`,
              code,
            );
          } catch {
            // 保存できなくても案内は出す
          }
          setNeedsRegistration(true);
          setMessage(uiText(locale, 'friendRegisterFirst'));
        } else if (apiError.status === 400 || apiError.status === 404) {
          // つながれないコードは控えから消す（次回も試し続けない）
          try {
            window.localStorage.removeItem(
              `member-friend-pending:${eventId}`,
            );
          } catch {
            // 消せなくても続行する
          }
          setMessage(
            uiText(
              locale,
              apiError.status === 400 ? 'friendOwnQr' : 'friendInvalidQr',
            ),
          );
        } else {
          setMessage(uiText(locale, 'friendActionFailed'));
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, eventId, friendApi, load, locale, storedName],
  );

  // QR を読み取った時点で未登録だった場合、登録後にこの画面へ来たら
  // 控えたコードでそのままつなぐ。
  useEffect(() => {
    if (!user || !summary?.registered || pendingFriendHandledRef.current) {
      return;
    }
    let code = '';
    try {
      code =
        window.localStorage.getItem(`member-friend-pending:${eventId}`) ??
        '';
    } catch {
      return;
    }
    if (!code) return;
    pendingFriendHandledRef.current = true;
    void connectByQr(code);
  }, [user, summary?.registered, eventId, connectByQr]);

  const runAction = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setNeedsRegistration(false);
    try {
      await action();
      await load();
    } catch {
      setMessage(uiText(locale, 'friendActionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const toggleAcceptRequests = (acceptRequests: boolean) => {
    setSummary((current) =>
      current
        ? {
            ...current,
            friendSettings: { ...current.friendSettings, acceptRequests },
          }
        : current,
    );
    void runAction(async () => {
      await friendApi('/api/member-friends/settings', {
        method: 'PATCH',
        body: JSON.stringify({ acceptRequests }),
      });
    });
  };

  const respondFriendRequest = (
    otherMemberId: string,
    accept: boolean,
    block: boolean,
  ) => {
    void runAction(async () => {
      await friendApi(`/api/member-friends/requests/${otherMemberId}`, {
        method: 'POST',
        body: JSON.stringify({
          action: accept ? 'accept' : 'decline',
          // 辞退と同時にブロックする指定
          block: !accept && block,
          eventId,
          name: storedName(),
        }),
      });
      if (accept) setMessage(uiText(locale, 'friendConnected'));
    });
  };

  const deleteFriend = (otherMemberId: string) => {
    void runAction(async () => {
      await friendApi(`/api/member-friends/${otherMemberId}`, {
        method: 'DELETE',
      });
    });
  };

  const unblockMember = (otherMemberId: string) => {
    void runAction(async () => {
      await friendApi(`/api/member-friends/blocks/${otherMemberId}`, {
        method: 'DELETE',
      });
    });
  };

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
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <a
          href={`/e/${eventId}/chat`}
          aria-label={uiText(locale, 'chatTitle')}
          style={{
            fontSize: 20,
            fontWeight: 700,
            color: '#f5f5f5',
            textDecoration: 'none',
            padding: '2px 6px 2px 0',
          }}
        >
          ←
        </a>
        <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0, flex: 1 }}>
          {uiText(locale, 'friendAdd')}
        </h1>
      </div>

      {summary === null && !loadFailed && (
        <p style={{ fontSize: 14, color: '#a3a3a3', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {loadFailed && (
        <p style={{ fontSize: 14, color: '#f87171', marginTop: 16 }}>
          {uiText(locale, 'chatLoadFailed')}
        </p>
      )}

      {summary !== null && (
        <MemberFriendsPanel
          locale={locale}
          eventId={eventId}
          registered={summary.registered}
          acceptRequests={summary.friendSettings?.acceptRequests ?? false}
          friendCode={summary.friendSettings?.friendCode ?? ''}
          friends={summary.friends ?? []}
          friendRequests={summary.friendRequests ?? []}
          outgoingFriendRequests={summary.outgoingFriendRequests ?? []}
          blockedMembers={summary.blockedMembers ?? []}
          busy={busy}
          onToggleAcceptRequests={toggleAcceptRequests}
          onRespondRequest={respondFriendRequest}
          onDeleteFriend={deleteFriend}
          onUnblockMember={unblockMember}
          onScanFriendCode={connectByQr}
        />
      )}

      {message && (
        <p
          role="status"
          style={{
            fontSize: 13.5,
            color:
              message === uiText(locale, 'friendActionFailed') ||
              message === uiText(locale, 'friendInvalidQr') ||
              message === uiText(locale, 'friendOwnQr')
                ? '#f87171'
                : '#7dd3c8',
            marginTop: 12,
          }}
        >
          {message}
        </p>
      )}
      {needsRegistration && (
        <a
          href={`/e/${eventId}`}
          style={{
            display: 'inline-block',
            marginTop: 10,
            padding: '11px 18px',
            borderRadius: 999,
            backgroundColor: '#19b8a6',
            color: '#ffffff',
            fontSize: 14,
            fontWeight: 800,
            textDecoration: 'none',
          }}
        >
          {uiText(locale, 'friendRegisterButton')}
        </a>
      )}
    </main>
  );
}
