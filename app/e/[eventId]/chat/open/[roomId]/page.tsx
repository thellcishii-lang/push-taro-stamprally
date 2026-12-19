'use client';

// app/e/[eventId]/chat/open/[roomId]/page.tsx
// オープンチャット（公開ルーム）。サイト全体ルーム（roomId = 'site'）と
// 参加店ルーム（roomId = 参加店ID）。誰でも読める。投稿には端末認証と
// ラリー登録が必要。表示名は任意入力で端末にだけ保存する。
// 並びは LINE と同じ: 自分の投稿は右、他の人の投稿は左に
// アイコン＋名前付き。ヘッダーはルーム名（全体／店舗名）。
// 下部は LINE 式の入力欄で、画像メッセージも送れる。
// 発言は投稿時に翻訳済みで、自分の言語の文がそのまま出る。
// その言語の翻訳が無い発言だけ「翻訳」タップで翻訳が出る。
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


interface OpenMessage {
  id: string;
  name: string;
  senderName: string;
  posterIconUrl: string | null;
  text: string;
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
  mine: boolean;
  friendState:
    | 'self'
    | 'none'
    | 'requests-off'
    | 'pending-outgoing'
    | 'pending-incoming'
    | 'accepted'
    | null;
  friendThreadId: string | null;
  createdAt: string;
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

export default function OpenChatRoomPage() {
  const params = useParams<{ eventId: string; roomId: string }>();
  const { eventId, roomId } = params;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<OpenMessage[]>([]);
  const [exhibitorName, setExhibitorName] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(
    null,
  );
  const [friendBusy, setFriendBusy] = useState(false);
  const [friendMessage, setFriendMessage] = useState('');

  useEffect(() => {
    try {
      const storedLocale = window.localStorage.getItem(`event-locale:${eventId}`);
      if (storedLocale) setLocale(normalizeLocale(storedLocale));
      const storedName = window.localStorage.getItem(`event-chat-name:${eventId}`);
      if (storedName) setName(storedName);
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
    try {
      const headers: Record<string, string> = {};
      if (user) {
        const idToken = await user.getIdToken();
        headers.Authorization = `Bearer ${idToken}`;
      }
      const res = await fetch(`/api/events/${eventId}/chat/open/${roomId}`, {
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      setExhibitorName(
        typeof data.exhibitorName === 'string' ? data.exhibitorName : null,
      );
      setMessages(
        [...(data.messages as OpenMessage[])].sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      );
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId, roomId]);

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
      const res = await fetch(`/api/events/${eventId}/chat/open/${roomId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ text, imageUrl, name }),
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
      try {
        window.localStorage.setItem(`event-chat-name:${eventId}`, name);
      } catch {
        // 保存できなくても続行する
      }
      setMessages((prev) => [
        ...prev,
        { ...(data.message as OpenMessage), mine: true },
      ]);
      return true;
    } catch {
      setMessage(uiText(locale, 'chatSendFailed'));
      return false;
    }
  };

  const selectedMessage =
    messages.find((message) => message.id === selectedMessageId) ?? null;

  const sendFriendRequest = async () => {
    if (!user || !selectedMessage || friendBusy) return;
    setFriendBusy(true);
    setFriendMessage('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/member-friends/requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          eventId,
          roomId,
          messageId: selectedMessage.id,
          name,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFriendMessage(
          data.code === 'requests-off'
            ? uiText(locale, 'friendRequestsOff')
            : uiText(locale, 'friendActionFailed'),
        );
        return;
      }
      setFriendMessage(
        data.accepted
          ? uiText(locale, 'friendConnected')
          : uiText(locale, 'friendRequestSent'),
      );
      await load();
    } catch {
      setFriendMessage(uiText(locale, 'friendActionFailed'));
    } finally {
      setFriendBusy(false);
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
          scope: 'open',
          roomId,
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

  const isSiteRoom = roomId === 'site';
  const roomTitle = isSiteRoom
    ? uiText(locale, 'chatOpenSiteTitle')
    : exhibitorName
      ? `${exhibitorName}｜${uiText(locale, 'chatOpenShopTitle')}`
      : uiText(locale, 'chatOpenShopTitle');

  const items: ChatMessageItem[] = messages.map((m) => ({
    id: m.id,
    mine: m.mine,
    icon: m.posterIconUrl ?? '💬',
    senderName: m.senderName || m.name,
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
          {roomTitle}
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
          onSenderClick={
            isSiteRoom
              ? (item) => {
                  setSelectedMessageId(item.id);
                  setFriendMessage('');
                }
              : undefined
          }
        />
        {messages.length === 0 && !loadFailed && (
          <p style={{ fontSize: 13.5, color: '#a3a3a3', marginTop: 12 }}>
            {uiText(locale, 'chatOpenEmpty')}
          </p>
        )}
        {loadFailed && (
          <p style={{ fontSize: 13.5, color: '#f87171', marginTop: 12 }}>
            {uiText(locale, 'chatLoadFailed')}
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
        {isSiteRoom && selectedMessage && !selectedMessage.mine && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginBottom: 10,
              padding: '10px 12px',
              border: '1px solid #262626',
              borderRadius: 14,
              backgroundColor: '#111111',
            }}
          >
            <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>
              <strong>
                {selectedMessage.senderName ||
                  selectedMessage.name ||
                  uiText(locale, 'chatMemberNameFallback')}
              </strong>
              {selectedMessage.friendState === 'requests-off' && (
                <span style={{ display: 'block', color: '#a3a3a3', fontSize: 12.5, marginTop: 2 }}>
                  {uiText(locale, 'friendRequestsOff')}
                </span>
              )}
              {selectedMessage.friendState === 'pending-outgoing' && (
                <span style={{ display: 'block', color: '#a3a3a3', fontSize: 12.5, marginTop: 2 }}>
                  {uiText(locale, 'friendPendingOutgoing')}
                </span>
              )}
              {selectedMessage.friendState === 'pending-incoming' && (
                <span style={{ display: 'block', color: '#a3a3a3', fontSize: 12.5, marginTop: 2 }}>
                  {uiText(locale, 'friendPendingIncoming')}
                </span>
              )}
              {selectedMessage.friendState === 'accepted' && (
                <span style={{ display: 'block', color: '#a3a3a3', fontSize: 12.5, marginTop: 2 }}>
                  {uiText(locale, 'friendAlready')}
                </span>
              )}
            </span>
            {selectedMessage.friendState === 'none' && (
              <button
                type="button"
                disabled={friendBusy}
                onClick={() => void sendFriendRequest()}
                style={{
                  padding: '9px 14px',
                  borderRadius: 999,
                  border: 'none',
                  backgroundColor: '#19b8a6',
                  color: '#ffffff',
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                {uiText(locale, 'friendRequestAction')}
              </button>
            )}
            {selectedMessage.friendState === 'pending-incoming' && (
              <a
                href={`/e/${eventId}/chat/friend-add`}
                style={{ color: '#7dd3c8', fontSize: 13, fontWeight: 800, flexShrink: 0 }}
              >
                {uiText(locale, 'friendRequests')}
              </a>
            )}
            {selectedMessage.friendState === 'accepted' &&
              selectedMessage.friendThreadId && (
                <a
                  href={`/e/${eventId}/chat/member/${selectedMessage.friendThreadId}`}
                  style={{ color: '#7dd3c8', fontSize: 13, fontWeight: 800, flexShrink: 0 }}
                >
                  {uiText(locale, 'friendOpenChat')}
                </a>
              )}
            <button
              type="button"
              aria-label="close"
              onClick={() => setSelectedMessageId(null)}
              style={{
                border: 'none',
                background: 'none',
                color: '#a3a3a3',
                fontSize: 18,
                cursor: 'pointer',
                padding: 2,
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </div>
        )}
        {friendMessage && (
          <p style={{ fontSize: 13, color: '#7dd3c8', margin: '0 0 8px' }}>
            {friendMessage}
          </p>
        )}
        <label
          style={{
            display: 'block',
            fontSize: 12.5,
            color: '#a3a3a3',
            marginBottom: 8,
          }}
        >
          {uiText(locale, 'chatNamePlaceholder')}
          <input
            type="text"
            value={name}
            maxLength={20}
            onChange={(e) => setName(e.target.value)}
            style={{
              display: 'block',
              width: '100%',
              marginTop: 4,
              padding: '8px 10px',
              fontSize: 14,
              borderRadius: 12,
              border: '1px solid #404040',
              backgroundColor: '#171717',
              color: '#f5f5f5',
              boxSizing: 'border-box',
              boxShadow: '0 3px 10px rgba(0, 0, 0, 0.35)',
            }}
          />
        </label>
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
