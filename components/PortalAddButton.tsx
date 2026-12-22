'use client';

// components/PortalAddButton.tsx
// マイポータルへの1タップ追加ボタン（SMS 認証プロジェクト用）。
//
// SMS 認証（電話番号キー）では Authenticator 連携カード自体を出さない
// ため、ポータルへの入口だけをここに出す。動きは連携カード内の大きな
// ボタンと同じ:
//   - 登録済みで未追加 … 「マイポータルに追加」。押すとサーバーが
//     参加先タイルを本家へ送り（POST /api/portal/add）、返ってきた
//     入口 URL（追加完了の確認つき）へ遷移する。失敗したら遷移せず
//     失敗を出す。
//   - 追加済み … 「✓ マイポータルに追加済み」。押すとポータルが開く。
//   - 未登録 … 従来どおり「ポータルを開く」。
// 追加済みかどうかはサーバーの控え（GET /api/portal/add）で判定し、
// 端末側の保存では判定しない。本人キーはサーバー側でタイル同期と
// 同じキー（SMS は電話番号ハッシュ）に解決される。
// ここではサインインを一切行わない（電話認証セッションを匿名
// サインインで上書きしないため）。既存のサインイン状態だけを使う。
import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { uiText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';

type Props = {
  locale: Locale;
  /** registered: 登録済みビュー用 / unregistered: 登録前用 */
  mode: 'registered' | 'unregistered';
  /** この参加先のプロジェクトID（マイポータルへの追加対象） */
  eventId: string;
  /** 主色（プロジェクトのテーマ色。CSS 変数文字列も可） */
  accent: string;
  /** 本人キー付き共通ポータル入口URL（呼び出し側が受け取った分） */
  portalSessionUrl?: string | null;
};

export function PortalAddButton({
  locale,
  mode,
  eventId,
  accent,
  portalSessionUrl,
}: Props) {
  const t = (key: Parameters<typeof uiText>[1]) => uiText(locale, key);
  const [user, setUser] = useState<User | null>(null);
  const [portalAdded, setPortalAdded] = useState<boolean | null>(null);
  const [portalAddBusy, setPortalAddBusy] = useState(false);
  const [portalError, setPortalError] = useState('');
  const [portalAboutOpen, setPortalAboutOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (!currentUser || mode !== 'registered') return;
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch(
          `/api/portal/add?eventId=${encodeURIComponent(eventId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && typeof data.added === 'boolean') {
          setPortalAdded(data.added);
        }
      } catch {
        // 状態が取れなくてもボタン自体は使える（押した時点で
        // サーバーが判定する。追加は冪等）
      }
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const callApi = async (
    path: string,
    body: Record<string, unknown>,
  ): Promise<any> => {
    if (!user) throw new Error(t('authGenericError'));
    const token = await user.getIdToken();
    const res = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        typeof data.error === 'string' && data.error
          ? data.error
          : t('authGenericError'),
      );
    }
    return data;
  };

  const handlePortalOpen = (
    clickEvent: React.MouseEvent<HTMLAnchorElement>,
  ) => {
    if (mode === 'registered' && portalAdded !== true) {
      clickEvent.preventDefault();
      if (portalAddBusy) return;
      setPortalError('');
      setPortalAddBusy(true);
      void (async () => {
        try {
          const data = await callApi('/api/portal/add', { eventId });
          const nextUrl =
            typeof data.portalUrl === 'string' && data.portalUrl
              ? data.portalUrl
              : null;
          if (!nextUrl) throw new Error(t('portalAddFailed'));
          setPortalAdded(true);
          window.location.href = nextUrl;
        } catch {
          setPortalError(t('portalAddFailed'));
          setPortalAddBusy(false);
        }
      })();
      return;
    }
    if (portalSessionUrl) return; // キー付き入口への通常の遷移
    clickEvent.preventDefault();
    void (async () => {
      try {
        const data = await callApi('/api/portal/link-url', { eventId });
        const url =
          typeof data.url === 'string' && data.url ? data.url : null;
        if (!url) throw new Error(t('authGenericError'));
        window.location.href = url;
      } catch (err: any) {
        setPortalError(err?.message || t('authGenericError'));
      }
    })();
  };

  const portalButtonLabel =
    mode !== 'registered'
      ? t('authPortalOpenButton')
      : portalAddBusy
        ? t('portalAddBusy')
        : portalAdded === true
          ? t('portalAddedButton')
          : portalAdded === false
            ? t('portalAddButton')
            : t('authStatusLoading');
  const portalButtonNote =
    mode !== 'registered'
      ? null
      : portalAdded === true
        ? t('portalAddedNote')
        : t('portalAddNote');

  return (
    <div style={{ marginTop: 12 }}>
      <a
        href={portalSessionUrl ?? '#'}
        onClick={handlePortalOpen}
        aria-disabled={portalAddBusy || undefined}
        style={{
          display: 'block',
          padding: '12px 0',
          textAlign: 'center',
          borderRadius: 12,
          backgroundColor:
            mode === 'registered' && portalAdded === true
              ? '#ffffff'
              : accent,
          color:
            mode === 'registered' && portalAdded === true
              ? '#15803d'
              : '#ffffff',
          border:
            mode === 'registered' && portalAdded === true
              ? '2px solid #16a34a'
              : 'none',
          fontSize: 14,
          fontWeight: 700,
          textDecoration: 'none',
          boxSizing: 'border-box',
          opacity: portalAddBusy ? 0.6 : 1,
        }}
      >
        {mode === 'registered' && portalAdded === true ? '✓ ' : ''}
        {portalButtonLabel}
      </a>
      {portalButtonNote && (
        <p
          style={{
            fontSize: 11.5,
            color: '#64748b',
            lineHeight: 1.7,
            margin: '8px 0 0',
            textAlign: 'center',
          }}
        >
          {portalButtonNote}
        </p>
      )}
      {portalError && (
        <p
          style={{
            fontSize: 12,
            color: '#dc2626',
            fontWeight: 700,
            margin: '8px 0 0',
            textAlign: 'center',
          }}
        >
          {portalError}
        </p>
      )}
      <button
        type="button"
        onClick={() => setPortalAboutOpen((open) => !open)}
        aria-expanded={portalAboutOpen}
        style={{
          display: 'block',
          margin: '8px auto 0',
          padding: '6px 12px',
          fontSize: 12.5,
          fontWeight: 700,
          color: accent,
          backgroundColor: '#ffffff',
          border: `1px solid ${accent}`,
          borderRadius: 999,
          cursor: 'pointer',
        }}
      >
        {t('portalAboutButton')} {portalAboutOpen ? '▲' : '▼'}
      </button>
      {portalAboutOpen && (
        <p
          style={{
            fontSize: 12.5,
            color: '#334155',
            lineHeight: 1.8,
            margin: '10px 0 0',
            whiteSpace: 'pre-line',
          }}
        >
          {t('portalAboutBody')}
        </p>
      )}
    </div>
  );
}
