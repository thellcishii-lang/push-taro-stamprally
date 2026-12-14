'use client';

// app/e/[eventId]/chat/page.tsx
// 参加者のチャット入口 = トーク一覧（ハブ）。LINE のトーク一覧と
// 同じ形で、主催者・各参加店・全体（オープンチャット）・を行に並べ、新着（最新の発言/投稿）が上に来る。
// 行は「アイコン＋名前＋ひとこと」、右端に最終活動時刻と未読数。
// 背景は黒（ダーク）で統一する。
// 上部には戻る導線と特設サイト入口（アプリ内ビューアで開く）。
// 身元は端末認証のみ。表示名は任意入力（端末にだけ保存する）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { useExternalReturnBack } from '@/lib/external-return';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import {
  chatIconOrDefault,
  formatHubTime,
  isChatIconImageUrl,
  sortHubRows,
  type HubRow,
} from '@/lib/chat-hub';
import { ChatIconPicker } from '@/components/ChatIconPicker';
import {
  MemberFriendsPanel,
  type MemberFriendViewItem,
} from '@/components/MemberFriendsPanel';
import { syncAppBadge } from '@/lib/app-badge';
import { SiteViewer } from '@/components/SiteViewer';
import {
  specialSiteUrl,
  useEmbeddedView,
  withEmbedMarker,
} from '@/lib/site-viewer';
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


interface ChatShop {
  exhibitorId: string;
  name: string;
  comment: string;
  iconUrl: string | null;
  inquiryAvailable: boolean;
  openAvailable: boolean;
  openLastMessageText: string;
  openLastMessageAt: string;
}

interface ChatThreadView {
  id: string;
  pairType: string;
  exhibitorId: string | null;
  exhibitorName: string | null;
  status: string;
  lastMessageText: string;
  lastSender: string;
  lastMessageAt: string;
  unread: number;
}

interface MemberThreadView {
  id: string;
  otherMemberId: string;
  otherName: string;
  otherIconUrl: string | null;
  lastMessageText: string;
  lastSenderMemberId: string;
  lastMessageAt: string;
  unread: number;
}

interface ChatSummary {
  visible: boolean;
  registered: boolean;
  chat: {
    inquiryEnabled: boolean;
    openEnabled: boolean;
    shopOpenEnabled: boolean;
  };
  threads: ChatThreadView[];
  memberThreads: MemberThreadView[];
  friendSettings: { acceptRequests: boolean; friendCode: string };
  friends: MemberFriendViewItem[];
  friendRequests: MemberFriendViewItem[];
  outgoingFriendRequests: MemberFriendViewItem[];
  friendRequestCount: number;
  totalUnread: number;
  shops: ChatShop[];
  siteRoom: {
    roomId: string;
    available: boolean;
    lastMessageText: string;
    lastMessageAt: string;
  };
  organizerComment: string;
  organizerIconUrl: string | null;
  myIconUrl: string | null;
  siteEnabled: boolean;
}

const hubContainerStyle: React.CSSProperties = {
  ...adContainerStyle,
  backgroundColor: '#0a0a0a',
  color: '#f5f5f5',
};

export default function ChatHomePage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [summary, setSummary] = useState<ChatSummary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [friendMessage, setFriendMessage] = useState('');
  const [friendBusy, setFriendBusy] = useState(false);
  const [siteOpen, setSiteOpen] = useState(false);
  // 自分のチャットアイコン（サーバーのプロフィールが正。保存したら
  // ここも差し替えて、定期再取得までは新しいアイコンを見せる）
  const [myIconUrl, setMyIconUrl] = useState<string | null>(null);
  // iframe の中で開かれた場合は、特設サイト入口を通常遷移にして
  // iframe の入れ子を作らない（lib/site-viewer.ts 参照）
  const embedded = useEmbeddedView();
  const nameRef = useRef<HTMLInputElement>(null);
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

  // 端末認証の用意は共通ヘルパーに任せる。保存済みセッションの復元を
  // 待ち、既存セッション（参加店・主催者）があれば絶対に上書きしない
  // （復元前の user=null を見て匿名サインインすると、参加店セッションを
  // 別タブごと壊してしまうため、この画面からは直接呼ばない）。
  useEffect(() => {
    void ensureVisitorUser(auth);
  }, []);

  // 特設サイトから入ってきた場合は、戻るリンクをサイトへ戻す
  const back = useExternalReturnBack(`/e/${eventId}`);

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
      setSummary(data as ChatSummary);
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 20000);
    return () => clearInterval(timer);
  }, [load]);

  // ホーム画面アイコンのバッジを未読合計に合わせる。ハブは定期的に
  // 再取得するので、トークを読んで戻ってきた時も自然に追いつく。
  useEffect(() => {
    if (summary) syncAppBadge(summary.totalUnread);
  }, [summary]);

  useEffect(() => {
    if (summary) setMyIconUrl(summary.myIconUrl ?? null);
  }, [summary]);

  const uploadIconImage = async (file: File): Promise<string> => {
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

  const saveMyIcon = async (iconUrl: string | null): Promise<void> => {
    if (!user) throw new Error('not signed in');
    const idToken = await user.getIdToken();
    const res = await fetch(`/api/events/${eventId}/chat/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ iconUrl }),
    });
    if (!res.ok) throw new Error('save failed');
    setMyIconUrl(iconUrl);
  };

  const friendApi = async (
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
      ) as Error & { code?: string };
      if (typeof data.code === 'string') error.code = data.code;
      throw error;
    }
    return data;
  };

  const runFriendAction = async (action: () => Promise<void>) => {
    if (friendBusy) return;
    setFriendBusy(true);
    setFriendMessage('');
    try {
      await action();
      await load();
    } catch {
      setFriendMessage(uiText(locale, 'friendActionFailed'));
    } finally {
      setFriendBusy(false);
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
    void runFriendAction(async () => {
      await friendApi('/api/member-friends/settings', {
        method: 'PATCH',
        body: JSON.stringify({ acceptRequests }),
      });
    });
  };

  const respondFriendRequest = (otherMemberId: string, accept: boolean) => {
    void runFriendAction(async () => {
      await friendApi(`/api/member-friends/requests/${otherMemberId}`, {
        method: 'POST',
        body: JSON.stringify({
          action: accept ? 'accept' : 'decline',
          eventId,
          name: nameRef.current?.value ?? '',
        }),
      });
      if (accept) setFriendMessage(uiText(locale, 'friendConnected'));
    });
  };

  const deleteFriend = (otherMemberId: string) => {
    void runFriendAction(async () => {
      await friendApi(`/api/member-friends/${otherMemberId}`, {
        method: 'DELETE',
      });
    });
  };

  // QR を読み取った時点で未登録だった場合、登録後にチャットへ来たら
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
    void (async () => {
      try {
        let name = '';
        try {
          name =
            window.localStorage.getItem(`event-chat-name:${eventId}`) ?? '';
        } catch {
          // 読めなくても続行する
        }
        await friendApi('/api/member-friends/qr', {
          method: 'POST',
          body: JSON.stringify({ eventId, code, name }),
        });
        setFriendMessage(uiText(locale, 'friendConnected'));
        await load();
      } catch {
        setFriendMessage(uiText(locale, 'friendActionFailed'));
      } finally {
        try {
          window.localStorage.removeItem(
            `member-friend-pending:${eventId}`,
          );
        } catch {
          // 消せなくても続行する
        }
      }
    })();
    // friendApi / load は user・eventId に追随する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, summary?.registered, eventId]);

  const startThread = async (input: {
    pairType: 'member-organizer' | 'member-exhibitor';
    exhibitorId?: string;
  }) => {
    if (!user || busy) return;
    setBusy(true);
    setActionMessage('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat/threads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          pairType: input.pairType,
          exhibitorId: input.exhibitorId,
          name: nameRef.current?.value ?? '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.thread?.id) {
        setActionMessage(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'chatSendFailed'),
        );
        return;
      }
      window.location.href = `/e/${eventId}/chat/${data.thread.id}`;
    } catch {
      setActionMessage(uiText(locale, 'chatSendFailed'));
    } finally {
      setBusy(false);
    }
  };

  // トーク一覧の行を組み立てる（並びは sortHubRows が新着順に揃える）
  const buildRows = (data: ChatSummary): HubRow[] => {
    const rows: HubRow[] = [];
    const organizerThread = data.threads.find(
      (t) => t.pairType === 'member-organizer',
    );
    if (data.chat.inquiryEnabled) {
      rows.push({
        key: 'organizer',
        kind: 'organizer',
        name: uiText(locale, 'chatSenderOrganizer'),
        comment: data.organizerComment,
        icon: chatIconOrDefault(data.organizerIconUrl, '🏮'),
        preview: organizerThread?.lastMessageText ?? '',
        lastActivityAt: organizerThread?.lastMessageAt || null,
        unread: organizerThread?.unread ?? 0,
        defaultOrder: 0,
      });
    }
    data.shops.forEach((shop, index) => {
      const thread = data.threads.find(
        (t) =>
          t.pairType === 'member-exhibitor' &&
          t.exhibitorId === shop.exhibitorId,
      );
      if (shop.inquiryAvailable) {
        rows.push({
          key: `shop-inquiry:${shop.exhibitorId}`,
          kind: 'shop-inquiry',
          name: shop.name,
          comment: shop.comment,
          icon: chatIconOrDefault(shop.iconUrl, '🏮'),
          preview: thread?.lastMessageText ?? '',
          lastActivityAt: thread?.lastMessageAt || null,
          unread: thread?.unread ?? 0,
          defaultOrder: 10 + index,
        });
      }
      if (shop.openAvailable) {
        rows.push({
          key: `shop-open:${shop.exhibitorId}`,
          kind: 'shop-open',
          name: `${shop.name}｜${uiText(locale, 'chatOpenShopTitle')}`,
          comment: shop.comment,
          icon: chatIconOrDefault(shop.iconUrl, '🏮'),
          preview: shop.openLastMessageText,
          lastActivityAt: shop.openLastMessageAt || null,
          unread: 0,
          defaultOrder: 20 + index,
        });
      }
    });
    if (data.siteRoom.available) {
      rows.push({
        key: 'open',
        kind: 'open',
        name: uiText(locale, 'hubOpenRow'),
        comment: '',
        icon: '💬',
        preview: data.siteRoom.lastMessageText,
        lastActivityAt: data.siteRoom.lastMessageAt || null,
        unread: 0,
        defaultOrder: 30,
      });
    }
    // 参加者同士のチャット（ラリーの外のスレッド。ラリーが
    // 終わっても残り、どのラリーのハブからでも同じ会話に入れる）
    const friendIds = new Set(
      (data.friends ?? []).map((friend) => friend.otherMemberId),
    );
    (data.memberThreads ?? [])
      .filter((thread) => !friendIds.has(thread.otherMemberId))
      .forEach((thread, index) => {
      rows.push({
        key: `member:${thread.id}`,
        kind: 'customer',
        name: thread.otherName || uiText(locale, 'chatMemberNameFallback'),
        comment: '',
        icon: chatIconOrDefault(thread.otherIconUrl, '👤'),
        preview: thread.lastMessageText,
        lastActivityAt: thread.lastMessageAt || null,
        unread: thread.unread,
        defaultOrder: 60 + index,
      });
    });
    return sortHubRows(rows);
  };

  const rowHref = (row: HubRow, data: ChatSummary): string | null => {
    if (row.kind === 'organizer') {
      const thread = data.threads.find(
        (t) => t.pairType === 'member-organizer',
      );
      return thread ? `/e/${eventId}/chat/${thread.id}` : null;
    }
    if (row.kind === 'shop-inquiry') {
      const exhibitorId = row.key.split(':')[1];
      const thread = data.threads.find(
        (t) =>
          t.pairType === 'member-exhibitor' && t.exhibitorId === exhibitorId,
      );
      return thread ? `/e/${eventId}/chat/${thread.id}` : null;
    }
    if (row.kind === 'shop-open') {
      return `/e/${eventId}/chat/open/${row.key.split(':')[1]}`;
    }
    if (row.kind === 'open') return `/e/${eventId}/chat/open/${data.siteRoom.roomId}`;
    if (row.kind === 'customer') {
      return `/e/${eventId}/chat/member/${row.key.split(':')[1]}`;
    }
    return null;
  };

  const handleRowStart = (row: HubRow) => {
    if (row.kind === 'organizer') {
      void startThread({ pairType: 'member-organizer' });
    } else if (row.kind === 'shop-inquiry') {
      void startThread({
        pairType: 'member-exhibitor',
        exhibitorId: row.key.split(':')[1],
      });
    }
  };

  const rows = summary ? buildRows(summary) : [];
  const nothingAvailable =
    summary !== null && rows.length === 0;

  return (
    <main style={hubContainerStyle}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <a
          href={back.href}
          aria-label={uiText(locale, 'chatBackToEvent')}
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
          {uiText(locale, 'chatTitle')}
          {summary && summary.totalUnread > 0 && (
            <span
              style={{
                marginLeft: 8,
                backgroundColor: '#dc2626',
                color: '#fff',
                fontSize: 12,
                fontWeight: 800,
                borderRadius: 999,
                padding: '2px 8px',
                verticalAlign: 'middle',
                boxShadow: '0 2px 6px rgba(220, 38, 38, 0.45)',
              }}
            >
              {summary.totalUnread}
            </span>
          )}
        </h1>
        {summary?.siteEnabled &&
          (embedded ? (
            <a
              href={withEmbedMarker(specialSiteUrl(eventId))}
              style={{
                padding: '7px 12px',
                fontSize: 12.5,
                fontWeight: 700,
                borderRadius: 999,
                border: '1px solid #404040',
                backgroundColor: '#171717',
                color: '#f5f5f5',
                cursor: 'pointer',
                flexShrink: 0,
                textDecoration: 'none',
                boxShadow: '0 3px 10px rgba(0, 0, 0, 0.40)',
              }}
            >
              🌐 {uiText(locale, 'siteViewButton')}
            </a>
          ) : (
            <button
              type="button"
              onClick={() => setSiteOpen(true)}
              style={{
                padding: '7px 12px',
                fontSize: 12.5,
                fontWeight: 700,
                borderRadius: 999,
                border: '1px solid #404040',
                backgroundColor: '#171717',
                color: '#f5f5f5',
                cursor: 'pointer',
                flexShrink: 0,
                boxShadow: '0 3px 10px rgba(0, 0, 0, 0.40)',
              }}
            >
              🌐 {uiText(locale, 'siteViewButton')}
            </button>
          ))}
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
      {nothingAvailable && (
        <p style={{ fontSize: 14, color: '#a3a3a3', marginTop: 16 }}>
          {uiText(locale, 'chatUnavailable')}
        </p>
      )}

      {summary !== null && (
        <>
          <MemberFriendsPanel
            locale={locale}
            eventId={eventId}
            registered={summary.registered}
            acceptRequests={summary.friendSettings?.acceptRequests ?? false}
            friendCode={summary.friendSettings?.friendCode ?? ''}
            friends={summary.friends ?? []}
            friendRequests={summary.friendRequests ?? []}
            outgoingFriendRequests={summary.outgoingFriendRequests ?? []}
            threadPreviews={Object.fromEntries(
              (summary.memberThreads ?? []).map((thread) => [
                thread.otherMemberId,
                { preview: thread.lastMessageText, unread: thread.unread },
              ]),
            )}
            busy={friendBusy}
            onToggleAcceptRequests={toggleAcceptRequests}
            onRespondRequest={respondFriendRequest}
            onDeleteFriend={deleteFriend}
          />
          {friendMessage && (
            <p style={{ fontSize: 13.5, color: '#7dd3c8', marginTop: 10 }}>
              {friendMessage}
            </p>
          )}
        </>
      )}

      {summary !== null && rows.length > 0 && (
        <>
          <label
            style={{
              display: 'block',
              fontSize: 12.5,
              color: '#a3a3a3',
              marginTop: 14,
            }}
          >
            {uiText(locale, 'chatNamePlaceholder')}
            <input
              ref={nameRef}
              type="text"
              maxLength={20}
              style={{
                display: 'block',
                width: '100%',
                marginTop: 6,
                padding: '9px 10px',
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

          {summary.registered && (
            <div style={{ marginTop: 12 }}>
              <ChatIconPicker
                locale={locale}
                dict="ui"
                tone="dark"
                iconUrl={myIconUrl}
                fallbackEmoji="👤"
                uploadImage={uploadIconImage}
                onSaveIcon={saveMyIcon}
              />
            </div>
          )}

          <div style={{ marginTop: 10 }}>
            {rows.map((row) => {
              const href = rowHref(row, summary);
              const time = formatHubTime(
                row.lastActivityAt,
                new Date(),
                uiText(locale, 'hubYesterday'),
              );
              const content = (
                <>
                  <span
                    aria-hidden
                    style={{
                      flexShrink: 0,
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      backgroundColor: '#262626',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 23,
                      overflow: 'hidden',
                    }}
                  >
                    {isChatIconImageUrl(row.icon) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={row.icon}
                        alt=""
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    ) : (
                      row.icon
                    )}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span
                      style={{
                        display: 'block',
                        fontSize: 15,
                        fontWeight: 700,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {row.name}
                    </span>
                    {row.comment && (
                      <span
                        style={{
                          display: 'block',
                          fontSize: 12.5,
                          color: '#7dd3c8',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          marginTop: 1,
                        }}
                      >
                        {row.comment}
                      </span>
                    )}
                    {row.preview && (
                      <span
                        style={{
                          display: 'block',
                          fontSize: 12.5,
                          color: '#a3a3a3',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          marginTop: 1,
                        }}
                      >
                        {row.preview}
                      </span>
                    )}
                  </span>
                  <span
                    style={{
                      flexShrink: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-end',
                      gap: 4,
                    }}
                  >
                    {time && (
                      <span style={{ fontSize: 11.5, color: '#a3a3a3' }}>
                        {time}
                      </span>
                    )}
                    {row.unread > 0 && (
                      <span
                        style={{
                          backgroundColor: '#dc2626',
                          color: '#fff',
                          fontSize: 11.5,
                          fontWeight: 800,
                          borderRadius: 999,
                          padding: '1px 7px',
                          boxShadow: '0 2px 6px rgba(220, 38, 38, 0.45)',
                        }}
                      >
                        {row.unread}
                      </span>
                    )}
                  </span>
                </>
              );
              const rowStyle: React.CSSProperties = {
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                width: '100%',
                padding: '10px 4px',
                borderBottom: '1px solid #262626',
                textDecoration: 'none',
                color: '#f5f5f5',
                background: 'none',
                borderTop: 'none',
                borderLeft: 'none',
                borderRight: 'none',
                textAlign: 'left',
                cursor: 'pointer',
                boxSizing: 'border-box',
              };
              return href ? (
                <a key={row.key} href={href} style={rowStyle}>
                  {content}
                </a>
              ) : (
                <button
                  key={row.key}
                  type="button"
                  disabled={busy}
                  onClick={() => handleRowStart(row)}
                  style={rowStyle}
                >
                  {content}
                </button>
              );
            })}
          </div>

          {actionMessage && (
            <p style={{ fontSize: 13.5, color: '#f87171', marginTop: 12 }}>
              {actionMessage}
            </p>
          )}
        </>
      )}

      {siteOpen && (
        <SiteViewer
          eventId={eventId}
          locale={locale}
          onClose={() => setSiteOpen(false)}
        />
      )}
    </main>
  );
}
