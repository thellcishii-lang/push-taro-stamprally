'use client';

// app/event-admin/[eventId]/chat/page.tsx
// 主催者のチャット専用画面。左右同じ幅の2カラムで、高さは画面
// いっぱいに近く取る（レイアウトは app/globals.css の
// .admin-chat-columns）。
// - 左カラム = 連絡用: トーク相手の一覧（参加者・参加店とも個人別、
//   新しい発言順）が並び、人を選ぶと左カラムの中で会話画面に切り替
//   わり、戻ると一覧に戻る（参加者側アプリと同じ動き）。
//   スレッドは端末認証の memberId／参加店 ID で個人別に分かれて
//   おり、表示名が無い参加者は ID 末尾で区別する
//   （lib/organizer-inbox.ts）。
// - 右カラム = オープンチャットの管理（非表示／再表示）。
// 各カラムは高さ固定の縦並びで、発言一覧だけが内部でスクロールし、
// 入力欄は常にカラム下部に固定する（参加者側アプリの会話画面と
// 同じ作り。スクロール領域に minHeight: 0 を付けないと、発言が
// 増えたときに入力欄が下へ押し出されて沈む）。
// チャットの出し方の設定は特設サイト設定の「チャット」エリア。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
import {
  adminErrorTextStyle,
  adminFeedbackStyle,
  adminPageTitleStyle,
} from '@/components/AdminBrand';
import { adminText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import {
  ChatMessages,
  type ChatMessageItem,
} from '@/components/ChatMessages';
import { ChatComposer } from '@/components/ChatComposer';
import { OperatorChatPushButton } from '@/components/OperatorChatPushButton';
import { ChatIconPicker } from '@/components/ChatIconPicker';
import { isChatIconImageUrl } from '@/lib/chat-hub';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../AdminNav';
import {
  SiteLoginForm,
  siteCardStyle,
  useSiteCallApi,
} from '../site/site-admin-common';
import {
  buildOrganizerInboxRows,
  organizerThreadTitle,
} from '@/lib/organizer-inbox';
import { formatHubTime } from '@/lib/chat-hub';
import { syncAppBadge } from '@/lib/app-badge';

interface ThreadItem {
  id: string;
  pairType: string;
  memberId: string | null;
  memberName: string;
  memberIconUrl: string | null;
  exhibitorId: string | null;
  exhibitorName: string | null;
  exhibitorIconUrl: string | null;
  status: string;
  lastMessageText: string;
  lastSender: string;
  lastMessageAt: string;
  unread: number;
}

interface MessageItem {
  id: string;
  sender: string;
  senderName: string;
  text: string;
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
  createdAt: string;
}

interface OpenMessageItem {
  id: string;
  memberId: string;
  senderName: string;
  posterIconUrl: string | null;
  text: string;
  hidden: boolean;
  createdAt: string;
}

interface ExhibitorItem {
  id: string;
  name: string;
}

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

const columnHeaderStyle: React.CSSProperties = {
  padding: '12px 16px',
  borderBottom: '1px solid #eef2f7',
  fontSize: 15,
  fontWeight: 800,
  margin: 0,
  flexShrink: 0,
};

export default function EventChatAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [eventName, setEventName] = useState('');
  const [threads, setThreads] = useState<ThreadItem[]>([]);
  const [exhibitors, setExhibitors] = useState<ExhibitorItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [newShopId, setNewShopId] = useState('');
  // 自分のチャットアイコンはチャット設定（chat）に持つ。
  // 設定オブジェクト全体を保持し、アイコンだけ差し替えて保存する。
  const [chatSettings, setChatSettings] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [modRoom, setModRoom] = useState('site');
  const [modMessages, setModMessages] = useState<OpenMessageItem[]>([]);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);

  const callApi = useSiteCallApi(user, locale);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const loadThreads = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}/chat/inbox`);
      setThreads((data.threads as ThreadItem[]) ?? []);
    } catch {
      // 一覧の失敗は静かに（画面は止めない）
    }
  }, [user, eventId, callApi]);

  const loadMessages = useCallback(async () => {
    if (!user || !selectedId) return;
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/inbox/${selectedId}`,
      );
      setMessages((data.messages as MessageItem[]) ?? []);
    } catch {
      // 会話の失敗は静かに
    }
  }, [user, eventId, selectedId, callApi]);

  const loadChatSettings = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}/chat/settings`);
      if (data.chat && typeof data.chat === 'object') {
        setChatSettings(data.chat as Record<string, unknown>);
      }
    } catch {
      // 設定の取得失敗は静かに（アイコン欄が出ないだけ）
    }
  }, [user, eventId, callApi]);

  const saveOrganizerIcon = async (
    iconUrl: string | null,
  ): Promise<void> => {
    if (!chatSettings) throw new Error('settings not loaded');
    const data = await callApi(`/api/events/${eventId}/chat/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat: { ...chatSettings, organizerIconUrl: iconUrl },
      }),
    });
    if (data.error) throw new Error(String(data.error));
    if (data.chat && typeof data.chat === 'object') {
      setChatSettings(data.chat as Record<string, unknown>);
    } else {
      setChatSettings({ ...chatSettings, organizerIconUrl: iconUrl });
    }
  };

  const loadModeration = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/moderation?roomId=${encodeURIComponent(modRoom)}`,
      );
      setModMessages((data.messages as OpenMessageItem[]) ?? []);
    } catch {
      // モデレーションの失敗は静かに
    }
  }, [user, eventId, modRoom, callApi]);

  useEffect(() => {
    if (!user) return;
    void loadThreads();
    void loadChatSettings();
    (async () => {
      try {
        const [eventData, exhibitorData] = await Promise.all([
          callApi(`/api/events/${eventId}`).catch(() => null),
          callApi(`/api/events/${eventId}/exhibitors`).catch(() => null),
        ]);
        if (typeof eventData?.event?.name === 'string') {
          setEventName(eventData.event.name);
        }
        if (Array.isArray(exhibitorData?.exhibitors)) {
          setExhibitors(
            (exhibitorData.exhibitors as Array<{ id: string; name: string }>)
              .filter((e) => typeof e.id === 'string')
              .map((e) => ({ id: e.id, name: e.name })),
          );
        }
      } catch {
        // 失敗しても画面は止めない
      }
    })();
    const timer = setInterval(() => void loadThreads(), 15000);
    return () => clearInterval(timer);
  }, [user, eventId, callApi, loadThreads, loadChatSettings]);

  useEffect(() => {
    void loadMessages();
    if (!selectedId) return;
    const timer = setInterval(() => void loadMessages(), 5000);
    return () => clearInterval(timer);
  }, [loadMessages, selectedId]);

  useEffect(() => {
    void loadModeration();
  }, [loadModeration]);

  // 会話を開いたら最新発言が見えるよう末尾へ寄せる。以後の自動更新では
  // 末尾近くを見ているときだけ追従し、履歴を遡っている途中は邪魔しない。
  const lastThreadRef = useRef<string | null>(null);
  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el || !selectedId) return;
    const threadChanged = lastThreadRef.current !== selectedId;
    lastThreadRef.current = selectedId;
    const nearBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (threadChanged || nearBottom) el.scrollTop = el.scrollHeight;
  }, [messages, selectedId]);

  const selectedThread = threads.find((t) => t.id === selectedId) ?? null;

  const inboxLabels = {
    visitor: adminText(locale, 'chatThreadFromCustomer'),
    shop: adminText(locale, 'chatThreadFromShop'),
  };
  const inboxRows = buildOrganizerInboxRows(threads, inboxLabels);
  const totalUnread = inboxRows.reduce((sum, row) => sum + row.unread, 0);

  // ホーム画面アイコンのバッジを未読合計に合わせる（このチャット
  // 画面を開いている間。スレッド一覧は定期的に再取得される）
  useEffect(() => {
    syncAppBadge(totalUnread);
  }, [totalUnread]);

  const threadTitle = (thread: ThreadItem): string =>
    organizerThreadTitle(thread, inboxLabels);

  const sendReply = async (
    text: string,
    imageUrl: string | null,
  ): Promise<boolean> => {
    if (!selectedId || busy) return false;
    setBusy(true);
    setError('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/inbox/${selectedId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, imageUrl }),
        },
      );
      if (data.error) {
        setError(String(data.error));
        return false;
      }
      await Promise.all([loadMessages(), loadThreads()]);
      return true;
    } catch {
      setError(adminText(locale, 'saveFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const uploadImage = async (file: File): Promise<string> => {
    if (!user) throw new Error('login required');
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

  const translateMessage = async (
    item: ChatMessageItem,
  ): Promise<string | null> => {
    if (!selectedId) return null;
    try {
      const data = await callApi(`/api/events/${eventId}/chat/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'thread',
          threadId: selectedId,
          messageId: item.id,
          locale,
        }),
      });
      return typeof data.translated === 'string' ? data.translated : null;
    } catch {
      return null;
    }
  };

  const toggleStatus = async () => {
    if (!selectedThread || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/inbox/${selectedThread.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: selectedThread.status === 'open' ? 'closed' : 'open',
          }),
        },
      );
      if (data.error) {
        setError(String(data.error));
        return;
      }
      await loadThreads();
    } catch {
      setError(adminText(locale, 'saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const startShopThread = async () => {
    if (!newShopId || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await callApi(`/api/events/${eventId}/chat/inbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exhibitorId: newShopId }),
      });
      if (data.error) {
        setError(String(data.error));
        return;
      }
      await loadThreads();
      if (typeof data.thread?.id === 'string') {
        setSelectedId(data.thread.id);
      }
    } catch {
      setError(adminText(locale, 'saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const setHidden = async (message: OpenMessageItem, hidden: boolean) => {
    setError('');
    try {
      const data = await callApi(`/api/events/${eventId}/chat/moderation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId: modRoom,
          messageId: message.id,
          hidden,
        }),
      });
      if (data.error) {
        setError(String(data.error));
        return;
      }
      await loadModeration();
    } catch {
      setError(adminText(locale, 'saveFailed'));
    }
  };

  if (!authReady) {
    return (
      <main style={{ padding: '20px 16px 48px', maxWidth: 880, margin: '0 auto', fontFamily: 'sans-serif' }}>
        {adminText(locale, 'chatLoading')}
      </main>
    );
  }
  if (!user) {
    return <SiteLoginForm locale={locale} onLocaleChange={setLocale} />;
  }

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={
        <AdminNav
          eventId={eventId}
          eventName={eventName}
          current="⑫"
          locale={locale}
        />
      }
    >
        <CapWarningBanner locale={locale} />
        <h1 style={adminPageTitleStyle}>
          {adminText(locale, 'chatInboxTitle')}
          {eventName ? `（${eventName}）` : ''}
        </h1>
        {error && <p style={adminErrorTextStyle}>{error}</p>}
        <OperatorChatPushButton
          endpoint={`/api/events/${eventId}/chat/inbox/push-token`}
        />

        <div className="admin-chat-columns">
          {/* 左カラム = 連絡用（一覧 ⇄ 会話） */}
          <section
            className="admin-chat-column"
            style={{ ...siteCardStyle }}
          >
            {!selectedThread && (
              <>
                <h2 style={columnHeaderStyle}>
                  {adminText(locale, 'chatInboxTitle')}
                  {totalUnread > 0 && (
                    <span
                      style={{
                        marginLeft: 8,
                        backgroundColor: '#dc2626',
                        color: '#fff',
                        fontSize: 11.5,
                        fontWeight: 800,
                        borderRadius: 999,
                        padding: '1px 7px',
                        verticalAlign: 'middle',
                      }}
                    >
                      {totalUnread}
                    </span>
                  )}
                </h2>
                {chatSettings && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderBottom: '1px solid #eef2f7',
                      flexShrink: 0,
                    }}
                  >
                    <ChatIconPicker
                      locale={locale}
                      dict="admin"
                      tone="light"
                      iconUrl={
                        typeof chatSettings.organizerIconUrl === 'string'
                          ? chatSettings.organizerIconUrl
                          : null
                      }
                      fallbackEmoji="🏮"
                      uploadImage={uploadImage}
                      onSaveIcon={saveOrganizerIcon}
                    />
                  </div>
                )}
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                  {inboxRows.length === 0 && (
                    <p style={{ fontSize: 13.5, color: '#64748b', margin: 16 }}>
                      {adminText(locale, 'chatInboxEmpty')}
                    </p>
                  )}
                  {inboxRows.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => setSelectedId(row.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        width: '100%',
                        textAlign: 'left',
                        padding: '11px 14px',
                        border: 'none',
                        borderBottom: '1px solid #f1f5f9',
                        backgroundColor: 'transparent',
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        aria-hidden
                        style={{
                          flexShrink: 0,
                          width: 34,
                          height: 34,
                          borderRadius: '50%',
                          backgroundColor: '#e2e8f0',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 17,
                          overflow: 'hidden',
                        }}
                      >
                        {(() => {
                          const rowThread = threads.find(
                            (t) => t.id === row.id,
                          );
                          const rowIcon =
                            row.kind === 'shop'
                              ? (rowThread?.exhibitorIconUrl ?? '🏮')
                              : (rowThread?.memberIconUrl ?? '👤');
                          return isChatIconImageUrl(rowIcon) ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={rowIcon}
                              alt=""
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                display: 'block',
                              }}
                            />
                          ) : (
                            rowIcon
                          );
                        })()}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span
                          style={{
                            display: 'block',
                            fontSize: 14.5,
                            fontWeight: 700,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {row.title}
                          {row.closed && (
                            <span
                              style={{
                                marginLeft: 8,
                                fontSize: 11.5,
                                color: '#64748b',
                                fontWeight: 700,
                              }}
                            >
                              {adminText(locale, 'chatClosedLabel')}
                            </span>
                          )}
                        </span>
                        {row.preview && (
                          <span
                            style={{
                              display: 'block',
                              fontSize: 12.5,
                              color: '#64748b',
                              marginTop: 2,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {row.preview}
                          </span>
                        )}
                      </span>
                      <span
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-end',
                          gap: 4,
                          flexShrink: 0,
                        }}
                      >
                        <span style={{ fontSize: 11.5, color: '#94a3b8' }}>
                          {formatHubTime(
                            row.lastMessageAt,
                            new Date(),
                            adminText(locale, 'chatYesterdayLabel'),
                          )}
                        </span>
                        {row.unread > 0 && (
                          <span
                            style={{
                              backgroundColor: '#dc2626',
                              color: '#fff',
                              fontSize: 11.5,
                              fontWeight: 800,
                              borderRadius: 999,
                              padding: '1px 7px',
                            }}
                          >
                            {row.unread}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    borderTop: '1px solid #eef2f7',
                    padding: '12px 14px',
                    flexShrink: 0,
                  }}
                >
                  <label style={{ fontSize: 13, fontWeight: 700 }}>
                    {adminText(locale, 'chatNewShopThread')}
                    <select
                      value={newShopId}
                      onChange={(e) => setNewShopId(e.target.value)}
                      style={{
                        display: 'block',
                        width: '100%',
                        marginTop: 6,
                        padding: '8px 10px',
                        fontSize: 14,
                        borderRadius: 10,
                        border: '1px solid #cbd5e1',
                      }}
                    >
                      <option value="">—</option>
                      {exhibitors.map((exhibitor) => (
                        <option key={exhibitor.id} value={exhibitor.id}>
                          {exhibitor.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    style={{ ...smallButtonStyle, marginTop: 8 }}
                    disabled={!newShopId || busy}
                    onClick={() => void startShopThread()}
                  >
                    {adminText(locale, 'chatStartButton')}
                  </button>
                </div>
              </>
            )}

            {selectedThread && (
              <>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 14px',
                    borderBottom: '1px solid #eef2f7',
                    flexShrink: 0,
                  }}
                >
                  <button
                    type="button"
                    style={{ ...smallButtonStyle, flexShrink: 0 }}
                    onClick={() => setSelectedId(null)}
                  >
                    ← {adminText(locale, 'chatBackToList')}
                  </button>
                  <h2
                    style={{
                      fontSize: 15.5,
                      fontWeight: 800,
                      margin: 0,
                      flex: 1,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {threadTitle(selectedThread)}
                  </h2>
                  <button
                    type="button"
                    style={{ ...smallButtonStyle, flexShrink: 0 }}
                    disabled={busy}
                    onClick={() => void toggleStatus()}
                  >
                    {selectedThread.status === 'open'
                      ? adminText(locale, 'chatCloseThread')
                      : adminText(locale, 'chatReopenThread')}
                  </button>
                </div>
                <div
                  ref={messagesScrollRef}
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    padding: '14px 16px',
                  }}
                >
                  <ChatMessages
                    locale={locale}
                    dict="admin"
                    tone="light"
                    messages={messages.map((message) => {
                      const mine =
                        message.sender === 'organizer' ||
                        (selectedThread.pairType === 'member-exhibitor' &&
                          message.sender === 'exhibitor');
                      return {
                        id: message.id,
                        mine,
                        icon:
                          message.sender === 'ai'
                            ? '🤖'
                            : message.sender === 'exhibitor'
                              ? (selectedThread.exhibitorIconUrl ?? '🏮')
                              : (selectedThread.memberIconUrl ?? '👤'),
                        senderName:
                          message.sender === 'ai'
                            ? adminText(locale, 'chatSenderAiLabel')
                            : message.sender === 'exhibitor'
                              ? (selectedThread.exhibitorName ?? '')
                              : message.senderName ||
                                selectedThread.memberName,
                        text: message.text,
                        imageUrl: message.imageUrl,
                        translations: message.translations,
                      } satisfies ChatMessageItem;
                    })}
                    onTranslate={translateMessage}
                  />
                </div>
                {selectedThread.pairType !== 'member-exhibitor' && (
                  <div
                    style={{
                      borderTop: '1px solid #eef2f7',
                      padding: '12px 14px',
                      flexShrink: 0,
                    }}
                  >
                    <ChatComposer
                      locale={locale}
                      dict="admin"
                      tone="light"
                      placeholder={adminText(locale, 'chatReplyPlaceholder')}
                      sendLabel={adminText(locale, 'chatReplySend')}
                      disabled={busy}
                      onSend={sendReply}
                      uploadImage={uploadImage}
                    />
                  </div>
                )}
                {selectedThread.pairType === 'member-exhibitor' && (
                  <p
                    style={{
                      fontSize: 12.5,
                      color: '#64748b',
                      margin: 0,
                      borderTop: '1px solid #eef2f7',
                      padding: '12px 14px',
                      flexShrink: 0,
                    }}
                  >
                    {adminText(locale, 'chatModerationNote')}
                  </p>
                )}
              </>
            )}
          </section>

          {/* 右カラム = オープンチャットの管理 */}
          <section
            className="admin-chat-column"
            style={{ ...siteCardStyle }}
          >
            <h2 style={columnHeaderStyle}>
              {adminText(locale, 'chatModerationTitle')}
            </h2>
            <div style={{ padding: '12px 14px 0', flexShrink: 0 }}>
              <select
                value={modRoom}
                onChange={(e) => setModRoom(e.target.value)}
                style={{
                  padding: '8px 10px',
                  fontSize: 14,
                  borderRadius: 10,
                  border: '1px solid #cbd5e1',
                  minWidth: 220,
                  maxWidth: '100%',
                }}
              >
                <option value="site">{adminText(locale, 'chatOpenLabel')}</option>
                {exhibitors.map((exhibitor) => (
                  <option key={exhibitor.id} value={exhibitor.id}>
                    {exhibitor.name}
                  </option>
                ))}
              </select>
            </div>
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {modMessages.length === 0 && (
                <p style={{ fontSize: 13.5, color: '#64748b', margin: 0 }}>
                  {adminText(locale, 'chatInboxEmpty')}
                </p>
              )}
              {modMessages.map((message) => (
                <div
                  key={message.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 10,
                    backgroundColor: message.hidden ? '#f8fafc' : '#ffffff',
                    border: '1px solid #e2e8f0',
                    flexShrink: 0,
                  }}
                >
                  <span
                    aria-hidden
                    style={{
                      flexShrink: 0,
                      width: 30,
                      height: 30,
                      borderRadius: '50%',
                      backgroundColor: '#e2e8f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 15,
                      overflow: 'hidden',
                    }}
                  >
                    {message.posterIconUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={message.posterIconUrl}
                        alt=""
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    ) : (
                      '💬'
                    )}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: '#475569' }}>
                      {message.senderName}
                    </span>
                    {message.hidden && (
                      <span
                        style={{
                          marginLeft: 8,
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: '#b91c1c',
                        }}
                      >
                        {adminText(locale, 'chatHiddenLabel')}
                      </span>
                    )}
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: 11.5,
                        color: '#94a3b8',
                      }}
                    >
                      {formatHubTime(
                        message.createdAt,
                        new Date(),
                        adminText(locale, 'chatYesterdayLabel'),
                      )}
                    </span>
                    <span
                      style={{
                        display: 'block',
                        fontSize: 14,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                      }}
                    >
                      {message.text}
                    </span>
                  </div>
                  <button
                    type="button"
                    style={smallButtonStyle}
                    onClick={() => void setHidden(message, !message.hidden)}
                  >
                    {message.hidden
                      ? adminText(locale, 'chatShowAction')
                      : adminText(locale, 'chatHideAction')}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
    </AdminShell>
  );
}
