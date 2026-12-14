'use client';

// app/portal/chat/[threadId]/page.tsx
// ラリー終了後もポータルに残る保持チャットの読み取り専用画面。
// 元のラリー画面が無くなっても、ポータルから会話を読める。
// 新しい発言は送れない（相手側の画面もラリーと一緒に終わる）。
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  onAuthStateChanged,
  signInAnonymously,
  type User,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import {
  ChatMessages,
  type ChatMessageItem,
} from '@/components/ChatMessages';

interface ArchivedThread {
  id: string;
  eventId: string;
  eventName: string;
  pairType: 'member-organizer' | 'member-exhibitor';
  exhibitorName: string | null;
  memberName: string;
  archivedAt: string;
}

interface ArchivedMessage {
  id: string;
  sender: 'member' | 'organizer' | 'exhibitor' | 'ai';
  text: string;
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
  createdAt: string;
}

const containerStyle: React.CSSProperties = {
  padding: '16px 16px 32px',
  maxWidth: 480,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: '#0a0a0a',
  color: '#f5f5f5',
  minHeight: '100dvh',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
};

export default function PortalArchivedChatPage() {
  const params = useParams<{ threadId: string }>();
  const { threadId } = params;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [thread, setThread] = useState<ArchivedThread | null>(null);
  const [messages, setMessages] = useState<ArchivedMessage[]>([]);
  const [message, setMessage] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem('portal-locale');
      if (stored && (SUPPORTED_LOCALES as readonly string[]).includes(stored)) {
        setLocale(stored as Locale);
      }
    } catch {
      // 読めなくても続行する
    }
    const unsub = onAuthStateChanged(auth, (u) => {
      if (u) {
        setUser(u);
      } else {
        signInAnonymously(auth).catch(() => {
          setMessage(uiText(locale, 'chatLoadFailed'));
        });
      }
    });
    return unsub;
  }, [locale]);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/portal/chat/${threadId}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(uiText(locale, 'chatLoadFailed'));
        return;
      }
      setThread(data.thread as ArchivedThread);
      setMessages(data.messages as ArchivedMessage[]);
      setMessage('');
    } catch {
      setMessage(uiText(locale, 'chatLoadFailed'));
    }
  }, [user, threadId, locale]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const counterpartName =
    thread?.pairType === 'member-exhibitor'
      ? (thread.exhibitorName ?? thread.eventName)
      : uiText(locale, 'chatSenderOrganizer');
  const counterpartIcon =
    thread?.pairType === 'member-exhibitor' ? '🏪' : '🏮';

  const items: ChatMessageItem[] = messages.map((m) => ({
    id: m.id,
    mine: m.sender === 'member',
    icon: m.sender === 'ai' ? '🤖' : counterpartIcon,
    senderName:
      m.sender === 'ai' ? uiText(locale, 'chatSenderAi') : counterpartName,
    text: m.text,
    imageUrl: m.imageUrl,
    translations: m.translations,
  }));

  return (
    <main style={containerStyle}>
      <div style={{ marginBottom: 12 }}>
        <Link
          href="/portal"
          style={{ color: '#f5f5f5', textDecoration: 'none', fontSize: 14 }}
        >
          ← {uiText(locale, 'chatBackToPortal')}
        </Link>
        <h1 style={{ fontSize: 18, margin: '10px 0 4px' }}>
          {thread
            ? `${counterpartName} · ${thread.eventName}`
            : uiText(locale, 'chatTitle')}
        </h1>
        <p style={{ color: '#a3a3a3', fontSize: 13, margin: 0 }}>
          {uiText(locale, 'chatArchivedNote')}
        </p>
      </div>

      {message && (
        <p style={{ color: '#fca5a5', fontSize: 14 }}>{message}</p>
      )}

      <div
        ref={listRef}
        style={{ flex: 1, overflowY: 'auto', paddingBottom: 16 }}
      >
        {items.length === 0 && !message ? (
          <p style={{ color: '#a3a3a3', fontSize: 14 }}>
            {uiText(locale, 'chatMemberEmpty')}
          </p>
        ) : (
          <ChatMessages
            locale={locale}
            dict="ui"
            tone="dark"
            messages={items}
            onTranslate={async (item) => item.translations[locale] ?? null}
          />
        )}
      </div>
    </main>
  );
}
