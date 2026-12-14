'use client';

// app/e/[eventId]/chat/member/[threadId]/page.tsx
// 参加者同士の 1:1 会話画面。スレッド自体はラリーの外
// （トップレベル）にあるため、ラリーが終わってもこの会話は残る。
// 画面の置き場所はラリー配下だが、これは「どのラリーのハブから
// 入っても同じ会話に着く」ための入口で、データはラリーに紐づかない。
// 作りは問い合わせの会話画面（[threadId]）と同じ: LINE 形式、
// 発言一覧だけが内部スクロールし、入力欄は常に下部に固定、背景は黒。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { isChatIconImageUrl } from '@/lib/chat-hub';
import {
  ChatMessages,
  type ChatMessageItem,
} from '@/components/ChatMessages';
import { ChatComposer } from '@/components/ChatComposer';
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


interface MemberChatMessage {
  id: string;
  senderMemberId: string;
  text: string;
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
  createdAt: string;
}

interface MemberChatThreadView {
  id: string;
  otherMemberId: string;
  otherName: string;
  otherIconUrl: string | null;
}

const containerStyle: React.CSSProperties = {
  ...adContainerStyle,
  backgroundColor: '#0a0a0a',
  color: '#f5f5f5',
  display: 'flex',
  flexDirection: 'column',
  height: '100dvh',
  minHeight: 0,
  padding: '16px 16px 12px',
};

export default function MemberChatThreadPage() {
  const params = useParams<{ eventId: string; threadId: string }>();
  const { eventId, threadId } = params;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [thread, setThread] = useState<MemberChatThreadView | null>(null);
  const [messages, setMessages] = useState<MemberChatMessage[]>([]);
  const [message, setMessage] = useState('');

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(`event-locale:${eventId}`);
      if (stored) setLocale(normalizeLocale(stored));
    } catch {
      // 読めなくても続行する
    }
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, [eventId]);

  // 端末認証の用意（共通ヘルパー。既存セッションは上書きしない）
  useEffect(() => {
    void ensureVisitorUser(auth);
  }, []);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/member-chat/threads/${threadId}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(uiText(locale, 'chatLoadFailed'));
        return;
      }
      setThread(data.thread as MemberChatThreadView);
      setMessages(
        [...(data.messages as MemberChatMessage[])].sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      );
    } catch {
      setMessage(uiText(locale, 'chatLoadFailed'));
    }
  }, [user, threadId, locale]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [load]);

  const listRef = useRef<HTMLDivElement>(null);
  const lastMessageIdRef = useRef<string | null>(null);

  // 新しい発言が来たら一覧を一番下に合わせる（問い合わせ画面と同じ）
  useEffect(() => {
    const lastId =
      messages.length > 0 ? messages[messages.length - 1].id : null;
    if (lastId === lastMessageIdRef.current) return;
    lastMessageIdRef.current = lastId;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const uploadImage = async (file: File): Promise<string> => {
    if (!user) throw new Error('not signed in');
    const idToken = await user.getIdToken();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`/api/events/${eventId}/chat/images`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.url !== 'string') {
      throw new Error('upload failed');
    }
    return data.url as string;
  };

  const send = async (
    text: string,
    imageUrl: string | null,
  ): Promise<boolean> => {
    if (!user) return false;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/member-chat/threads/${threadId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ text, imageUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'chatSendFailed'),
        );
        return false;
      }
      setMessage('');
      setMessages((prev) => [...prev, data.message as MemberChatMessage]);
      return true;
    } catch {
      setMessage(uiText(locale, 'chatSendFailed'));
      return false;
    }
  };

  const translate = async (item: ChatMessageItem): Promise<string | null> => {
    if (!user) return null;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat/translate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          scope: 'member',
          threadId,
          messageId: item.id,
          locale,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.translated !== 'string') return null;
      return data.translated as string;
    } catch {
      return null;
    }
  };

  const counterpartName =
    thread?.otherName || uiText(locale, 'chatMemberNameFallback');
  const counterpartIcon = thread?.otherIconUrl ?? '👤';

  const items: ChatMessageItem[] = messages.map((m) => ({
    id: m.id,
    mine: thread ? m.senderMemberId !== thread.otherMemberId : false,
    icon: counterpartIcon,
    senderName: counterpartName,
    text: m.text,
    imageUrl: m.imageUrl,
    translations: m.translations,
  }));

  return (
    <main style={containerStyle}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <a
          href={`/e/${eventId}/chat`}
          style={{
            fontSize: 18,
            fontWeight: 700,
            color: '#f5f5f5',
            textDecoration: 'none',
            padding: '2px 4px 2px 0',
          }}
        >
          ←
        </a>
        <h1
          style={{
            fontSize: 17,
            fontWeight: 800,
            margin: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <span
            aria-hidden
            style={{
              flexShrink: 0,
              width: 28,
              height: 28,
              borderRadius: '50%',
              backgroundColor: '#262626',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 15,
              overflow: 'hidden',
            }}
          >
            {isChatIconImageUrl(counterpartIcon) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={counterpartIcon}
                alt=""
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  display: 'block',
                }}
              />
            ) : (
              counterpartIcon
            )}
          </span>
          {counterpartName}
        </h1>
      </div>

      <div
        ref={listRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          marginTop: 16,
        }}
      >
        <ChatMessages
          locale={locale}
          dict="ui"
          tone="dark"
          messages={items}
          onTranslate={translate}
        />
        {messages.length === 0 && (
          <p style={{ fontSize: 13.5, color: '#a3a3a3', marginTop: 12 }}>
            {uiText(locale, 'chatMemberEmpty')}
          </p>
        )}
      </div>

      <div
        style={{
          flexShrink: 0,
          backgroundColor: '#0a0a0a',
          paddingTop: 10,
        }}
      >
        <ChatComposer
          locale={locale}
          dict="ui"
          tone="dark"
          placeholder={uiText(locale, 'chatMessagePlaceholder')}
          sendLabel={uiText(locale, 'chatSend')}
          onSend={send}
          uploadImage={uploadImage}
        />
        {message && (
          <p style={{ fontSize: 13, color: '#f87171', margin: '8px 0 0' }}>
            {message}
          </p>
        )}
      </div>
    </main>
  );
}
