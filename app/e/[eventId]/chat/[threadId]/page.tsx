'use client';

// app/e/[eventId]/chat/[threadId]/page.tsx
// 参加者の 1:1 会話画面。LINE と同じ並びで、相手の発言は左
// （アイコン＋名前付き）、自分の発言は右（吹き出しのみ）。
// ヘッダーには相手の名前を出す。下部は LINE 式の入力欄:
// 「＋」でカメラ/写真を添付でき、画像メッセージも送れる。
// 発言は投稿時に翻訳済みで、自分の言語の文がそのまま出る。
// その言語の翻訳が無い発言だけ「翻訳」タップで訳して原文の下に
// 表示する（結果は発言にキャッシュされる）。
// 画面は高さ固定の縦並びで、発言一覧だけが内部でスクロールし、
// 入力欄は常に画面下部に固定する（LINE と同じ作り）。
// 背景はトーク一覧（ハブ）と同じ黒で統一する。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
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


interface ChatMessage {
  id: string;
  sender: string;
  text: string;
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
  createdAt: string;
}

interface ChatThread {
  id: string;
  pairType: string;
  exhibitorId: string | null;
  exhibitorName: string | null;
  exhibitorIconUrl: string | null;
  organizerIconUrl: string | null;
  memberName: string;
  status: string;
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

export default function ChatThreadPage() {
  const params = useParams<{ eventId: string; threadId: string }>();
  const { eventId, threadId } = params;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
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
      const res = await fetch(
        `/api/events/${eventId}/chat/threads/${threadId}`,
        { headers: { Authorization: `Bearer ${idToken}` } },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(uiText(locale, 'chatLoadFailed'));
        return;
      }
      setThread(data.thread as ChatThread);
      setMessages(
        [...(data.messages as ChatMessage[])].sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      );
    } catch {
      setMessage(uiText(locale, 'chatLoadFailed'));
    }
  }, [user, eventId, threadId, locale]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [load]);

  const listRef = useRef<HTMLDivElement>(null);
  const lastMessageIdRef = useRef<string | null>(null);

  // 新しい発言が来たら一覧を一番下に合わせる（LINE と同じ挙動）。
  // 一覧の末尾が変わったときだけ動かすので、定期読み込みで
  // 同じ内容が来てもスクロール位置は動かない。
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
      const res = await fetch(
        `/api/events/${eventId}/chat/threads/${threadId}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ text, imageUrl }),
        },
      );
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
      setMessages((prev) => [...prev, data.message as ChatMessage]);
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
          scope: 'thread',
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

  // ヘッダー・相手名: 主催者スレッドなら主催者、店舗スレッドなら店舗名
  const counterpartName =
    thread?.pairType === 'member-organizer'
      ? uiText(locale, 'chatSenderOrganizer')
      : (thread?.exhibitorName ?? uiText(locale, 'chatTitle'));
  const counterpartIcon =
    thread?.pairType === 'member-organizer'
      ? (thread?.organizerIconUrl ?? '🏮')
      : (thread?.exhibitorIconUrl ?? '🏮');

  const items: ChatMessageItem[] = messages.map((m) => ({
    id: m.id,
    mine: m.sender === 'member',
    icon: m.sender === 'ai' ? '🤖' : counterpartIcon,
    senderName:
      m.sender === 'organizer'
        ? uiText(locale, 'chatSenderOrganizer')
        : m.sender === 'ai'
          ? 'AI'
          : m.sender === 'exhibitor'
            ? (thread?.exhibitorName ?? '')
            : '',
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
          }}
        >
          <span aria-hidden style={{ marginRight: 6 }}>
            {counterpartIcon}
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
            {uiText(locale, 'chatNoThreads')}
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
          disabled={thread?.status !== 'open'}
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
