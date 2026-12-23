'use client';

// app/event-admin/[eventId]/site/pages/page.tsx
// Push-taro スタンプラリー 主催者向けの特設サイト「ページ管理」画面。
// ルールや参加方法などの固定情報をページとして作る。公開したページは
// 特設サイトのトップにタグが出て（ページごとに表示/非表示を選べる）、
// そこから開けるようになる。お知らせに固定情報を混ぜないための置き場所。
// ページはタイトル（h1）＋トップ画像＋ブロックの組み合わせで、
// ブロック編集は ../BlockEditor をトップの説明エリアと共用する。
// 保存先は events/{eventId}/sitePages（lib/event-site-pages.ts）。
// 画面の固定文は4言語辞書（lib/ui-text.ts の ADMIN_TEXT）。
// 作法は特設サイト編集画面（../page.tsx）と共通。
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
import { AdminPasswordReset } from '@/components/AdminPasswordReset';
import {
  ADMIN_CARD_BORDER,
  ADMIN_CARD_SHADOW,
  ADMIN_PAGE_BG,
  AdminBrandBar,
  ButtonSpinner,
  adminButtonContentStyle,
  adminErrorTextStyle,
  adminFeedbackStyle,
  adminPageTitleStyle,
} from '@/components/AdminBrand';
import { adminText, uiText } from '@/lib/ui-text';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../../AdminNav';
import { BlockEditor } from '../BlockEditor';
import type { SiteBlock } from '@/lib/event-site';

const VIOLET = '#8B5E34';

const containerStyle: React.CSSProperties = {
  padding: '20px 16px 48px',
  maxWidth: 880,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: ADMIN_PAGE_BG,
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: '1px solid #E8DCC4',
  borderRadius: 12,
  fontSize: 14,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 12,
};

const primaryButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: '0 4px 12px rgba(139, 94, 52, 0.25)',
};

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #E8DCC4',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

const badgeStyle = (color: string): React.CSSProperties => ({
  fontSize: 11,
  fontWeight: 700,
  color,
  border: `1px solid ${color}`,
  borderRadius: 999,
  padding: '2px 8px',
});

interface SitePageItem {
  id: string;
  title: string;
  topImageUrl: string | null;
  blocks: SiteBlock[];
  published: boolean;
  showTag: boolean;
  sortOrder: number;
}

interface PageDraft {
  title: string;
  topImageUrl: string;
  blocks: SiteBlock[];
  published: boolean;
  showTag: boolean;
  sortOrder: number;
}

const emptyDraft = (): PageDraft => ({
  title: '',
  topImageUrl: '',
  blocks: [],
  published: false,
  showTag: true,
  sortOrder: 0,
});

export default function SitePagesAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginMessage, setLoginMessage] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [eventName, setEventName] = useState('');
  const [pages, setPages] = useState<SitePageItem[]>([]);
  /** 編集中のページID。新規作成中は 'new'、未選択は null */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PageDraft>(emptyDraft());
  const [loadMessage, setLoadMessage] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const callApi = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error(adminText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const res = await fetch(path, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...(init?.headers ?? {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ?? adminText(locale, 'apiError', { status: String(res.status) }),
        );
      }
      return data;
    },
    [user, locale],
  );

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const [pagesData, eventData] = await Promise.all([
        callApi(`/api/events/${eventId}/site-pages`),
        callApi(`/api/events/${eventId}`).catch(() => null),
      ]);
      setPages((pagesData.pages as SitePageItem[]) ?? []);
      if (typeof eventData?.event?.name === 'string') {
        setEventName(eventData.event.name);
      }
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    }
  }, [user, eventId, callApi, locale]);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

  const handleLogin = async () => {
    setLoginBusy(true);
    setLoginMessage('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setLoginMessage(adminText(locale, 'loginFailed'));
    } finally {
      setLoginBusy(false);
    }
  };

  const startEdit = (page: SitePageItem) => {
    setEditingId(page.id);
    setDraft({
      title: page.title,
      topImageUrl: page.topImageUrl ?? '',
      blocks: page.blocks,
      published: page.published,
      showTag: page.showTag !== false,
      sortOrder: page.sortOrder,
    });
    setMessage('');
  };

  const startNew = () => {
    setEditingId('new');
    setDraft({ ...emptyDraft(), sortOrder: pages.length });
    setMessage('');
  };

  const handleSave = async () => {
    if (!editingId) return;
    setBusy(true);
    setMessage('');
    try {
      const body = JSON.stringify({
        title: draft.title,
        topImageUrl: draft.topImageUrl.trim() ? draft.topImageUrl : null,
        blocks: draft.blocks,
        published: draft.published,
        showTag: draft.showTag,
        sortOrder: draft.sortOrder,
      });
      if (editingId === 'new') {
        const data = await callApi(`/api/events/${eventId}/site-pages`, {
          method: 'POST',
          body,
        });
        setMessage(adminText(locale, 'sitePageCreated'));
        setEditingId((data.page as SitePageItem).id);
      } else {
        await callApi(`/api/events/${eventId}/site-pages/${editingId}`, {
          method: 'PUT',
          body,
        });
        setMessage(adminText(locale, 'sitePageSaved'));
      }
      await loadAll();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (page: SitePageItem) => {
    if (!window.confirm(adminText(locale, 'sitePageDeleteConfirm'))) return;
    setBusy(true);
    setMessage('');
    try {
      await callApi(`/api/events/${eventId}/site-pages/${page.id}`, {
        method: 'DELETE',
      });
      if (editingId === page.id) setEditingId(null);
      setMessage(adminText(locale, 'sitePageDeleted'));
      await loadAll();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!authReady) {
    return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;
  }

  if (!user) {
    return (
      <main style={{ ...containerStyle, maxWidth: 480 }}>
        <AdminBrandBar
          right={
            <AdminLanguageSelect locale={locale} onChange={setLocale} />
          }
        />
        <section style={{ ...cardStyle, padding: 24, marginTop: 16 }}>
          <h1 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 16px' }}>
            {adminText(locale, 'adminLoginTitle')}
          </h1>
          <label style={labelStyle}>
            {adminText(locale, 'emailLabel')}
            <input
              style={inputStyle}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'passwordLabel')}
            <input
              style={inputStyle}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button
            onClick={handleLogin}
            disabled={loginBusy}
            style={{ ...primaryButtonStyle, width: '100%' }}
          >
            <span style={adminButtonContentStyle}>
              {loginBusy && <ButtonSpinner />}
              {adminText(locale, 'loginButton')}
            </span>
          </button>
          {loginMessage && (
            <p style={{ color: '#b91c1c', marginTop: 12, fontSize: 14 }}>
              {loginMessage}
            </p>
          )}
          <AdminPasswordReset locale={locale} email={email} />
        </section>
      </main>
    );
  }

  const patchDraft = (partial: Partial<PageDraft>) =>
    setDraft((prev) => ({ ...prev, ...partial }));

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={
        <AdminLanguageSelect locale={locale} onChange={setLocale} />
      }
      nav={
        <AdminNav
          eventId={eventId}
          eventName={eventName}
          current="site"
          locale={locale}
        />
      }
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'sitePagesTitle')}</h1>
      <CapWarningBanner locale={locale} />
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
        {adminText(locale, 'sitePagesIntro')}
      </p>
      <p style={{ marginTop: 10 }}>
        <a
          href={`/event-admin/${eventId}/site`}
          style={{ fontSize: 13.5, fontWeight: 700, color: VIOLET }}
        >
          {adminText(locale, 'siteBackToSite')}
        </a>
      </p>
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
      {message && <p style={adminFeedbackStyle}>{message}</p>}

      <div style={{ marginTop: 16 }}>
        <button
          type="button"
          style={primaryButtonStyle}
          onClick={startNew}
        >
          {adminText(locale, 'sitePageNew')}
        </button>
      </div>

      {pages.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {adminText(locale, 'sitePagesEmpty')}
        </p>
      ) : (
        pages.map((page) => (
          <article
            key={page.id}
            style={{ ...cardStyle, padding: '12px 16px', marginTop: 10 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontWeight: 800, fontSize: 15 }}>
                {page.title}
              </span>
              {!page.published && (
                <span style={badgeStyle('#64748b')}>
                  {adminText(locale, 'siteDraftBadge')}
                </span>
              )}
              {page.published && page.showTag === false && (
                <span style={badgeStyle('#64748b')}>
                  {adminText(locale, 'siteTagHiddenBadge')}
                </span>
              )}
              <span style={{ flex: 1 }} />
              <button
                type="button"
                style={smallButtonStyle}
                onClick={() => startEdit(page)}
              >
                {adminText(locale, 'sitePageEdit')}
              </button>
              <button
                type="button"
                style={{
                  ...smallButtonStyle,
                  border: '1px solid #fca5a5',
                  color: '#b91c1c',
                }}
                disabled={busy}
                onClick={() => void handleDelete(page)}
              >
                {adminText(locale, 'sitePageDelete')}
              </button>
            </div>
          </article>
        ))
      )}

      {editingId && (
        <section
          style={{ ...cardStyle, padding: '16px 20px', marginTop: 24 }}
        >
          <label style={{ ...labelStyle, marginBottom: 0 }}>
            {adminText(locale, 'sitePageTitleLabel')}
            <input
              style={inputStyle}
              value={draft.title}
              onChange={(e) => patchDraft({ title: e.target.value })}
            />
          </label>
          <label style={{ ...labelStyle, marginTop: 14, marginBottom: 0 }}>
            {adminText(locale, 'sitePageTopImageLabel')}
            <input
              style={inputStyle}
              value={draft.topImageUrl}
              placeholder="https://"
              onChange={(e) => patchDraft({ topImageUrl: e.target.value })}
            />
          </label>
          <div
            style={{
              display: 'flex',
              gap: 20,
              alignItems: 'center',
              flexWrap: 'wrap',
              marginTop: 14,
            }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={draft.published}
                onChange={(e) => patchDraft({ published: e.target.checked })}
              />
              {adminText(locale, 'sitePagePublishedLabel')}
            </label>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={draft.showTag}
                onChange={(e) => patchDraft({ showTag: e.target.checked })}
              />
              {adminText(locale, 'sitePageShowTagLabel')}
            </label>
            <label style={{ fontSize: 13, fontWeight: 600 }}>
              {adminText(locale, 'sitePageSortOrderLabel')}
              <input
                style={{
                  ...inputStyle,
                  width: 90,
                  display: 'inline-block',
                  marginLeft: 8,
                }}
                type="number"
                min={0}
                value={draft.sortOrder}
                onChange={(e) =>
                  patchDraft({ sortOrder: Number(e.target.value) || 0 })
                }
              />
            </label>
          </div>

          <div style={{ marginTop: 8 }}>
            <BlockEditor
              blocks={draft.blocks}
              locale={locale}
              pages={pages.map((page) => ({
                id: page.id,
                title: page.title,
              }))}
              onChange={(blocks: SiteBlock[]) => patchDraft({ blocks })}
            />
          </div>

          <div style={{ marginTop: 20 }}>
            <button
              onClick={() => void handleSave()}
              disabled={busy}
              style={{ ...primaryButtonStyle, opacity: busy ? 0.6 : 1 }}
            >
              {adminText(locale, 'saveButton')}
            </button>
          </div>
        </section>
      )}
    </AdminShell>
  );
}
