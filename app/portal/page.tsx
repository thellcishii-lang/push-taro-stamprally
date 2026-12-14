'use client';

// app/portal/page.tsx
// マルチテナント（参加者ポータル）: 参加中のラリーを、ホーム画面の
// アイコン1つに集約する画面。作り方は、どれか1つの参加者画面の右上に
// ある「連携」から。名前とアイコンは本人が自分で決める。
// タイルには未読のお知らせ（赤）と使えるクーポン（青）のバッジが付き、
// 参加先ごとに通知のオン・オフも選べる（オフ＝配信自体が止まる）。
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInAnonymously,
  type User,
} from 'firebase/auth';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, storage } from '@/lib/firebase-client';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';

// プロフィールとタイルの形は lib/portal.ts（サーバー側）と揃える。
// ここはクライアントのため、サーバー専用モジュールは読み込まない。
const PORTAL_DESIGNS = [
  'simple',
  'ocean',
  'forest',
  'sunset',
  'sakura',
  'night',
] as const;
type PortalDesign = (typeof PORTAL_DESIGNS)[number];

interface PortalProfile {
  memberId: string;
  name: string;
  iconUrl: string;
  designId: PortalDesign;
  themeColor: string | null;
  mutedEventIds: string[];
}

interface PortalTile {
  eventId: string;
  name: string;
  themeColor: string | null;
  url: string;
  unreadCount: number;
  couponCount: number;
  muted: boolean;
}

const DESIGN_THEMES: Record<
  PortalDesign,
  { bg: string; surface: string; ink: string; accent: string }
> = {
  simple: { bg: '#f7f3ec', surface: '#ffffff', ink: '#1c2430', accent: '#b45309' },
  ocean: { bg: '#eef5fb', surface: '#ffffff', ink: '#1c2430', accent: '#2456a6' },
  forest: { bg: '#eef6ee', surface: '#ffffff', ink: '#1c2430', accent: '#3d7a44' },
  sunset: { bg: '#fdf1e7', surface: '#ffffff', ink: '#1c2430', accent: '#e0651f' },
  sakura: { bg: '#fdf0f3', surface: '#ffffff', ink: '#1c2430', accent: '#d6336c' },
  night: { bg: '#171b26', surface: '#232838', ink: '#eef1f8', accent: '#7aa2ff' },
};

interface PortalChatThreadItem {
  id: string;
  kind: 'event' | 'member' | 'archived';
  eventId: string;
  eventName: string;
  title: string;
  lastMessageText: string;
  lastMessageAt: string;
  unread: number;
  href: string;
}

interface HomeData {
  profile: PortalProfile | null;
  tiles: PortalTile[];
  chat?: { totalUnread: number; threads: PortalChatThreadItem[] };
}

export default function PortalPage() {
  const [user, setUser] = useState<User | null>(null);
  const [locale, setLocale] = useState<Locale>('ja');
  const [data, setData] = useState<HomeData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [designId, setDesignId] = useState<PortalDesign>('simple');
  const [themeColor, setThemeColor] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  // ポータル専用の manifest（本人が決めた名前とアイコン）を差し込む
  useEffect(() => {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/api/manifest/portal';
    document.head.appendChild(link);
    return () => {
      link.remove();
    };
  }, []);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem('portal-locale');
      if (stored && (SUPPORTED_LOCALES as readonly string[]).includes(stored)) {
        setLocale(stored as Locale);
      }
    } catch {
      // 言語の復元に失敗しても既定（日本語）で続ける
    }
    const unsub = onAuthStateChanged(auth, (u) => {
      if (u) {
        setUser(u);
      } else {
        signInAnonymously(auth).catch(() => {
          setLoadError(true);
        });
      }
    });
    return unsub;
  }, []);

  const loadHome = useCallback(async (u: User) => {
    try {
      const idToken = await u.getIdToken();
      const res = await fetch('/api/portal/home', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) throw new Error('load failed');
      const json = (await res.json()) as HomeData;
      setData(json);
      if (json.profile) {
        setName(json.profile.name);
        setIconUrl(json.profile.iconUrl);
        setDesignId(json.profile.designId);
        setThemeColor(json.profile.themeColor ?? '');
      }
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (user) void loadHome(user);
  }, [user, loadHome]);

  const handleIconFile = async (file: File) => {
    if (!user) return;
    setFormError('');
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? 'jpg';
      const path = `portalIcons/${user.uid}/icon-${Date.now()}.${ext}`;
      const snap = await uploadBytes(ref(storage, path), file, {
        contentType: file.type || 'image/jpeg',
      });
      setIconUrl(await getDownloadURL(snap.ref));
    } catch {
      setFormError(uiText(locale, 'portalLoadError'));
    }
  };

  const handleSave = async () => {
    if (!user || saving) return;
    setSaving(true);
    setFormError('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/portal/create', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name,
          iconUrl,
          designId,
          themeColor: themeColor || null,
        }),
      });
      const json = (await res.json()) as {
        profile?: PortalProfile;
        error?: string;
      };
      if (!res.ok || !json.profile) {
        throw new Error(json.error ?? 'save failed');
      }
      setEditing(false);
      await loadHome(user);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMute = async (tile: PortalTile) => {
    if (!user) return;
    const next = !tile.muted;
    setData((prev) =>
      prev
        ? {
            ...prev,
            tiles: prev.tiles.map((t) =>
              t.eventId === tile.eventId ? { ...t, muted: next } : t,
            ),
          }
        : prev,
    );
    try {
      const idToken = await user.getIdToken();
      await fetch('/api/portal/mute', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ eventId: tile.eventId, muted: next }),
      });
    } catch {
      // 切り替えに失敗したら読み直して表示を実態に戻す
      await loadHome(user);
    }
  };

  const profile = data?.profile ?? null;
  const design = DESIGN_THEMES[profile?.designId ?? designId];
  const accent = profile?.themeColor ?? design.accent;
  const showForm = data !== null && (profile === null || editing);

  return (
    <main
      style={{
        minHeight: '100dvh',
        background: design.bg,
        color: design.ink,
        fontFamily:
          '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", sans-serif',
        padding: '20px 16px 40px',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ maxWidth: 520, margin: '0 auto' }}>
        <div
          style={{
            display: 'flex',
            gap: 6,
            justifyContent: 'flex-end',
            marginBottom: 10,
          }}
        >
          {SUPPORTED_LOCALES.map((l) => (
            <button
              key={l}
              onClick={() => {
                setLocale(l);
                try {
                  window.localStorage.setItem('portal-locale', l);
                } catch {
                  // 保存できなくても表示は切り替える
                }
              }}
              style={{
                padding: '5px 10px',
                borderRadius: 999,
                border: '1px solid rgba(0,0,0,0.15)',
                background: l === locale ? accent : design.surface,
                color: l === locale ? '#fff' : design.ink,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {l === 'ja' ? '日本語' : l === 'en' ? 'EN' : l === 'zh' ? '中文' : '한국어'}
            </button>
          ))}
        </div>

        {loadError && (
          <p style={{ fontSize: 14 }}>{uiText(locale, 'portalLoadError')}</p>
        )}
        {!data && !loadError && (
          <p style={{ fontSize: 14 }}>{uiText(locale, 'portalLoading')}</p>
        )}

        {data && profile && !editing && (
          <>
            <header
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                background: design.surface,
                borderRadius: 16,
                padding: '14px 16px',
                boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
              }}
            >
              {profile.iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profile.iconUrl}
                  alt=""
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 14,
                    objectFit: 'cover',
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 14,
                    background: accent,
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 24,
                    fontWeight: 900,
                  }}
                >
                  {profile.name.slice(0, 1) || 'P'}
                </div>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <p
                  style={{
                    margin: 0,
                    fontSize: 18,
                    fontWeight: 900,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {profile.name}
                </p>
                <p style={{ margin: '2px 0 0', fontSize: 12, opacity: 0.7 }}>
                  {uiText(locale, 'portalTitle')}
                </p>
              </div>
              <button
                onClick={() => setEditing(true)}
                style={{
                  padding: '7px 14px',
                  borderRadius: 999,
                  border: '1px solid rgba(0,0,0,0.15)',
                  background: design.surface,
                  color: design.ink,
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {uiText(locale, 'portalEditButton')}
              </button>
            </header>

            {data.tiles.length === 0 ? (
              <p style={{ fontSize: 14, marginTop: 24, lineHeight: 1.7 }}>
                {uiText(locale, 'portalEmpty')}
              </p>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 18,
                  marginTop: 22,
                }}
              >
                {data.tiles.map((tile) => (
                  <div key={tile.eventId}>
                    <a
                      href={tile.url}
                      style={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        aspectRatio: '1 / 1',
                        borderRadius: 24,
                        background: tile.themeColor ?? accent,
                        color: '#fff',
                        textDecoration: 'none',
                        fontSize: 40,
                        fontWeight: 900,
                        boxShadow: '0 4px 14px rgba(0,0,0,0.15)',
                      }}
                    >
                      {tile.name.slice(0, 1)}
                      {tile.couponCount > 0 && (
                        <span
                          style={{
                            position: 'absolute',
                            top: -8,
                            left: -8,
                            minWidth: 26,
                            height: 26,
                            borderRadius: 999,
                            background: '#2563eb',
                            color: '#fff',
                            fontSize: 13,
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '0 7px',
                            boxSizing: 'border-box',
                          }}
                        >
                          {tile.couponCount}
                        </span>
                      )}
                      {tile.unreadCount > 0 && (
                        <span
                          style={{
                            position: 'absolute',
                            top: -8,
                            right: -8,
                            minWidth: 26,
                            height: 26,
                            borderRadius: 999,
                            background: '#dc2626',
                            color: '#fff',
                            fontSize: 13,
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '0 7px',
                            boxSizing: 'border-box',
                          }}
                        >
                          {tile.unreadCount}
                        </span>
                      )}
                    </a>
                    <p
                      style={{
                        margin: '8px 0 4px',
                        fontSize: 13.5,
                        fontWeight: 700,
                        lineHeight: 1.35,
                      }}
                    >
                      {tile.name}
                    </p>
                    <button
                      onClick={() => void handleMute(tile)}
                      aria-pressed={!tile.muted}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '4px 10px',
                        borderRadius: 999,
                        border: '1px solid rgba(0,0,0,0.15)',
                        background: tile.muted ? 'transparent' : accent,
                        color: tile.muted ? design.ink : '#fff',
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                        opacity: tile.muted ? 0.65 : 1,
                      }}
                    >
                      {uiText(locale, 'portalNotificationLabel')}{' '}
                      {tile.muted ? 'OFF' : 'ON'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {data.chat && data.chat.threads.length > 0 && (
              <section style={{ marginTop: 28 }}>
                <h2
                  style={{
                    fontSize: 16,
                    fontWeight: 900,
                    margin: '0 0 10px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  💬 {uiText(locale, 'chatTitle')}
                  {data.chat.totalUnread > 0 && (
                    <span
                      style={{
                        minWidth: 22,
                        height: 22,
                        borderRadius: 999,
                        background: '#dc2626',
                        color: '#fff',
                        fontSize: 12,
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '0 7px',
                        boxSizing: 'border-box',
                      }}
                    >
                      {data.chat.totalUnread > 99
                        ? '99+'
                        : data.chat.totalUnread}
                    </span>
                  )}
                </h2>
                <div
                  style={{
                    background: design.surface,
                    borderRadius: 16,
                    boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
                    overflow: 'hidden',
                  }}
                >
                  {data.chat.threads.map((thread) => (
                    <a
                      key={`${thread.kind}:${thread.id}`}
                      href={thread.href}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '12px 14px',
                        borderBottom: '1px solid rgba(0,0,0,0.06)',
                        color: design.ink,
                        textDecoration: 'none',
                      }}
                    >
                      <span aria-hidden="true" style={{ fontSize: 20 }}>
                        {thread.kind === 'member' ? '👤' : '🏮'}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span
                          style={{
                            display: 'block',
                            fontSize: 14,
                            fontWeight: 800,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {thread.title || thread.eventName}
                        </span>
                        <span
                          style={{
                            display: 'block',
                            fontSize: 12,
                            opacity: 0.7,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            marginTop: 2,
                          }}
                        >
                          {thread.eventName
                            ? `${thread.eventName} · `
                            : ''}
                          {thread.lastMessageText}
                        </span>
                      </span>
                      {thread.unread > 0 && (
                        <span
                          style={{
                            minWidth: 22,
                            height: 22,
                            borderRadius: 999,
                            background: '#dc2626',
                            color: '#fff',
                            fontSize: 12,
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '0 7px',
                            boxSizing: 'border-box',
                            flexShrink: 0,
                          }}
                        >
                          {thread.unread > 99 ? '99+' : thread.unread}
                        </span>
                      )}
                    </a>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {showForm && (
          <section
            style={{
              background: design.surface,
              borderRadius: 16,
              padding: '18px 16px',
              boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
            }}
          >
            <h1 style={{ fontSize: 18, fontWeight: 900, margin: '0 0 8px' }}>
              {uiText(locale, 'portalCreateHeading')}
            </h1>
            <p style={{ fontSize: 13, lineHeight: 1.7, margin: '0 0 16px', opacity: 0.85 }}>
              {uiText(locale, 'portalCreateLead')}
            </p>

            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
              {uiText(locale, 'portalNameLabel')}
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={uiText(locale, 'portalNamePlaceholder')}
              maxLength={30}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid rgba(0,0,0,0.2)',
                fontSize: 15,
                boxSizing: 'border-box',
                marginBottom: 14,
              }}
            />

            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
              {uiText(locale, 'portalIconLabel')}
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              {iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={iconUrl}
                  alt=""
                  style={{ width: 52, height: 52, borderRadius: 14, objectFit: 'cover' }}
                />
              ) : (
                <div
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 14,
                    background: accent,
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 24,
                    fontWeight: 900,
                  }}
                >
                  {name.slice(0, 1) || 'P'}
                </div>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleIconFile(f);
                }}
              />
            </div>

            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
              {uiText(locale, 'portalDesignLabel')}
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              {PORTAL_DESIGNS.map((d) => (
                <button
                  key={d}
                  onClick={() => setDesignId(d)}
                  aria-pressed={d === designId}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    background: DESIGN_THEMES[d].accent,
                    border:
                      d === designId
                        ? '3px solid #1c2430'
                        : '3px solid transparent',
                    cursor: 'pointer',
                  }}
                />
              ))}
            </div>

            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
              {uiText(locale, 'portalColorLabel')}
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
              <input
                type="color"
                value={themeColor || accent}
                onChange={(e) => setThemeColor(e.target.value)}
                style={{ width: 52, height: 36, padding: 0, border: 'none', background: 'none' }}
              />
              {themeColor && (
                <button
                  onClick={() => setThemeColor('')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 999,
                    border: '1px solid rgba(0,0,0,0.15)',
                    background: design.surface,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  ✕
                </button>
              )}
            </div>

            {formError && (
              <p style={{ fontSize: 13, color: '#dc2626', margin: '0 0 12px' }}>
                {formError}
              </p>
            )}
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                onClick={() => void handleSave()}
                disabled={saving || !name.trim()}
                style={{
                  flex: 1,
                  padding: '12px',
                  borderRadius: 12,
                  border: 'none',
                  background: accent,
                  color: '#fff',
                  fontSize: 15,
                  fontWeight: 800,
                  cursor: 'pointer',
                  opacity: saving || !name.trim() ? 0.5 : 1,
                }}
              >
                {profile
                  ? uiText(locale, 'portalSaveButton')
                  : uiText(locale, 'portalCreateButton')}
              </button>
              {editing && (
                <button
                  onClick={() => setEditing(false)}
                  style={{
                    padding: '12px 16px',
                    borderRadius: 12,
                    border: '1px solid rgba(0,0,0,0.15)',
                    background: design.surface,
                    color: design.ink,
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  ✕
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
