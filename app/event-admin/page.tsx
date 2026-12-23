'use client';

// app/event-admin/page.tsx
// Push-taro.スタンプラリー の主催者向けプロジェクト設定画面。
// プロジェクトの一覧・作成・編集（開催期間／リセット方式／リセット時刻／上限／バックアップ保持日数／状態）。
// 作成は「下書きで作成」と「登録（開催中として作成）」の2ボタンで状態を明示する。
// 一覧のカードのアクションは「ダッシュボードを開く」「プロジェクト編集」と
// 来場者用QRコードだけに絞る（プロジェクト名クリックもダッシュボードへ）。
// プロジェクトの中の操作（プッシュ・クーポン追加購入・特設サイト等）は
// ダッシュボードと左サイドバーのプロジェクトメニューから入る。
// 編集はカードの「プロジェクト編集」ボタンで選択してフォームへスクロール。
// 公開（開催中にする）は編集フォームの状態変更から、削除は編集フォームから
// できる（下書き・終了のみ。削除は DELETE /api/events/[eventId]）。
// 契約まわりの導線として、一覧の上にプラン変更を置く
// （本家のスタンプラリー専用契約ページへのリンク）。
// 将来の管理画面3分割（プッシュ＋消込／予約／クーポン管理）の土台として、
// まずはプロジェクト設定に絞った単独画面にしている。
// 同時に仕込めるプロジェクトは3つまで（下書き＋開催中。終了は数えない）で、
// 上限の判定は lib/event.ts の canCreateAnotherEvent、強制は POST /api/events 側。
// 初回ログイン時（プロビジョニング直後）はパスワード変更が必須で、
// 変更が終わるまでこの画面自体をパスワード変更フォームに差し替える
// （判定は GET /api/organizers/me、変更系API側にも同じゲートがある）。
// 画面の固定文は4言語辞書（lib/ui-text.ts）。主催者の表示言語は
// この端末に保存される個人の選択（components/AdminLocale.tsx）。
// 見た目は承認済みモック準拠。ログイン後は共通シェル（components/AdminShell）
// を使い、PC は左サイドバー固定の2カラム、スマホはブランドバー＋
// メニュー開閉ボタンのアコーディオンになる。
// フィードバック文は、それを起こした操作のすぐ近くに出す
// （読込エラーは一覧の上、保存結果はフォーム内）。
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import PasswordInput from '@/components/PasswordInput';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
import { AdminPasswordReset } from '@/components/AdminPasswordReset';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminShell } from '@/components/AdminShell';
import { VisitorQr } from '@/components/VisitorQr';
import { AdminNav } from './[eventId]/AdminNav';
import { useAdminRefresh } from '@/components/useAdminRefresh';
import { openHonkeLink } from '@/lib/honke-handoff-client';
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
import {
  EventConfig,
  EventResetMode,
  MAX_CONCURRENT_EVENTS,
  canCreateAnotherEvent,
  countConcurrentEvents,
  subscriberUsage,
} from '@/lib/event';
import { LOCALE_LABELS, SUPPORTED_LOCALES, Locale } from '@/lib/i18n';
import { adminText, uiText } from '@/lib/ui-text';

interface EventForm {
  name: string;
  defaultLocale: Locale;
  admissionQrEnabled: boolean;
  subscriberCap: string;
  backupRetentionDays: string;
  status: 'draft' | 'live';
}

const emptyForm: EventForm = {
  name: '',
  defaultLocale: 'ja',
  admissionQrEnabled: false,
  subscriberCap: '50000',
  backupRetentionDays: '30',
  status: 'draft',
};

function toForm(event: EventConfig): EventForm {
  return {
    name: event.name,
    defaultLocale: event.defaultLocale,
    admissionQrEnabled: event.admissionQrEnabled,
    subscriberCap: String(event.subscriberCap),
    backupRetentionDays: String(event.backupRetentionDays),
    status: event.status === 'live' ? 'live' : 'draft',
  };
}

const VIOLET = '#8B5E34';

// 契約まわりの手続きは本家のスタンプラリー専用契約ページ（push-taro.com/stamprally-account）。
const HONKE_SHOP_URL = 'https://push-taro.com/stamprally-account';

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

const logoutButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 13,
  fontWeight: 600,
  borderRadius: 999,
  border: '1px solid #E8DCC4',
  backgroundColor: '#ffffff',
  color: '#4A3E30',
  cursor: 'pointer',
};

const userEmailStyle: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: '#64748b',
};

const cardActionBaseStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '9px 16px',
  fontSize: 13,
  fontWeight: 700,
  borderRadius: 12,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
};

const cardActionSolidStyle: React.CSSProperties = {
  ...cardActionBaseStyle,
  backgroundColor: VIOLET,
  color: '#ffffff',
  boxShadow: '0 3px 10px rgba(139, 94, 52, 0.25)',
};

const cardActionOutlineStyle: React.CSSProperties = {
  ...cardActionBaseStyle,
  backgroundColor: '#ffffff',
  border: '1.5px solid #D9BE8C',
  color: VIOLET,
};

const cardActionButtonStyle: React.CSSProperties = {
  ...cardActionOutlineStyle,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const secondaryButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: '#ffffff',
  color: VIOLET,
  border: '1.5px solid #D9BE8C',
  borderRadius: 12,
  cursor: 'pointer',
};

const qrButtonStyle: React.CSSProperties = {
  ...cardActionOutlineStyle,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const noticeStyle: React.CSSProperties = {
  border: '1px solid #fcd34d',
  backgroundColor: '#fffbeb',
  color: '#92400e',
  borderRadius: 12,
  padding: '10px 14px',
  fontSize: 13,
};

function statusBadgeColors(status: EventConfig['status']): {
  bg: string;
  color: string;
  dot: string;
} {
  if (status === 'live') return { bg: '#D9F5E3', color: '#15803d', dot: '#22C55E' };
  if (status === 'ended') return { bg: '#E8EAF1', color: '#5B6472', dot: '#94A3B8' };
  return { bg: '#ECECF1', color: '#55565F', dot: '#9CA3AF' };
}

export default function EventAdminPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [events, setEvents] = useState<(EventConfig & { subscriberCount?: number })[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<EventForm>(emptyForm);
  const [message, setMessage] = useState('');
  const [loadMessage, setLoadMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // プロジェクトフォームの送信中状態（保存／下書きで作成／登録で作成を区別する）。
  const [formBusy, setFormBusy] = useState<null | 'save' | 'draft' | 'live'>(null);
  // 編集フォームの削除ボタンの処理中状態。
  const [cardBusy, setCardBusy] = useState<{ id: string; action: 'delete' } | null>(null);
  // 初回パスワード変更ゲートの状態（unknown の間は管理画面を出さない）。
  const [passwordGate, setPasswordGate] = useState<'unknown' | 'required' | 'clear'>('unknown');
  // 世界観の名前（申込時の希望名）。新規作成フォームのプロジェクト名の初期値に使う。
  const [worldNameDefault, setWorldNameDefault] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [gateMessage, setGateMessage] = useState('');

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
      if (!res.ok)
        throw new Error(data.error ?? adminText(locale, 'apiError', { status: String(res.status) }));
      return data;
    },
    [user, locale],
  );

  const loadEvents = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi('/api/events');
      setEvents(data.events ?? []);
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(e instanceof Error ? e.message : adminText(locale, 'loadFailed'));
    }
  }, [user, callApi, locale]);

  // ログインしたら初回パスワード変更が必要かどうかを確認する。
  useEffect(() => {
    if (!user) {
      setPasswordGate('unknown');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await callApi('/api/organizers/me');
        if (!cancelled) {
          setPasswordGate(data.mustChangePassword ? 'required' : 'clear');
          // 世界観の名前があれば、新規作成フォームのプロジェクト名の
          // 初期値にする（既に入力済みの名前は上書きしない）。
          if (typeof data.worldName === 'string' && data.worldName) {
            setWorldNameDefault(data.worldName);
            setForm((prev) =>
              prev.name === '' ? { ...prev, name: data.worldName as string } : prev,
            );
          }
        }
      } catch {
        // 判定に失敗しても管理画面は開けるようにする
        // （変更系API側のゲートが担保になっている）。
        if (!cancelled) setPasswordGate('clear');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, callApi]);

  useEffect(() => {
    if (user && passwordGate === 'clear') void loadEvents();
  }, [user, passwordGate, loadEvents]);

  // 開いたまま端末で登録テストをしても、戻った時点で購読者数を最新にする。
  useAdminRefresh(() => {
    if (user && passwordGate === 'clear') void loadEvents();
  });

  // 編集フォーム（#event-form）までスクロールする。カードの
  // 「プロジェクト編集」ボタンと ?edit= ディープリンクで共用する。
  const scrollToEventForm = useCallback(() => {
    requestAnimationFrame(() => {
      document
        .getElementById('event-form')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  // ?edit=<eventId> 付きで開かれたら、そのプロジェクトを選択して
  // 編集フォームを開く（初回のみ）。
  const editParamApplied = useRef(false);
  useEffect(() => {
    if (editParamApplied.current || events.length === 0) return;
    editParamApplied.current = true;
    const editId = new URLSearchParams(window.location.search).get('edit');
    if (!editId) return;
    const target = events.find((e) => e.id === editId);
    if (!target) return;
    setSelectedId(target.id);
    setForm(toForm(target));
    setMessage('');
    scrollToEventForm();
  }, [events, scrollToEventForm]);

  const handlePasswordChange = async () => {
    if (!user) return;
    setGateMessage('');
    if (newPassword.length < 6) {
      setGateMessage(adminText(locale, 'passwordTooShort'));
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setGateMessage(adminText(locale, 'passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await updatePassword(user, newPassword);
      await callApi('/api/organizers/me/password-changed', { method: 'POST' });
      window.location.reload();
    } catch (e) {
      const code =
        e && typeof e === 'object' && 'code' in e
          ? String((e as { code?: unknown }).code ?? '')
          : '';
      if (code === 'auth/requires-recent-login') {
        setGateMessage(adminText(locale, 'passwordChangeRelogin'));
      } else if (code.startsWith('auth/')) {
        setGateMessage(adminText(locale, 'passwordChangeFailed'));
      } else if (e instanceof Error && e.message) {
        setGateMessage(e.message);
      } else {
        setGateMessage(adminText(locale, 'passwordChangeFailed'));
      }
      setBusy(false);
    }
  };

  const handleLogin = async () => {
    setBusy(true);
    setMessage('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setMessage(adminText(locale, 'loginFailed'));
    } finally {
      setBusy(false);
    }
  };

  const buildPayload = () => ({
    name: form.name,
    defaultLocale: form.defaultLocale,
    admissionQrEnabled: form.admissionQrEnabled,
    // 購読者上限は契約枠（料金の軸）なので主催者からは送信しない。運営側のみ変更可。
    backupRetentionDays: Number(form.backupRetentionDays),
  });

  const handleSave = async () => {
    if (!selectedId) return;
    setFormBusy('save');
    setMessage('');
    try {
      await callApi(`/api/events/${selectedId}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...buildPayload(), status: form.status }),
      });
      setMessage(adminText(locale, 'savedMessage'));
      await loadEvents();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : adminText(locale, 'saveFailed'));
    } finally {
      setFormBusy(null);
    }
  };

  // 新規作成は「下書き」と「登録（開催中として作成）」の2ボタンから、
  // 作りたい状態を明示して作る（以前は常に下書きで作られていた）。
  const handleCreate = async (status: 'draft' | 'live') => {
    setFormBusy(status);
    setMessage('');
    try {
      const data = await callApi('/api/events', {
        method: 'POST',
        body: JSON.stringify({ ...buildPayload(), status }),
      });
      setSelectedId(data.event.id);
      setMessage(
        adminText(locale, status === 'live' ? 'createdLiveMessage' : 'createdMessage'),
      );
      await loadEvents();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : adminText(locale, 'saveFailed'));
    } finally {
      setFormBusy(null);
    }
  };

  // 下書き・終了プロジェクトの削除（編集フォームのボタンから）。
  // 確認ダイアログ（プロジェクト名＋復元不可の明示）を挟み、成功したら
  // 一覧から取り除いてフォームを新規作成の状態に戻す。
  const handleDelete = async (event: EventConfig) => {
    if (!window.confirm(adminText(locale, 'deleteConfirm', { name: event.name }))) return;
    setCardBusy({ id: event.id, action: 'delete' });
    setMessage('');
    try {
      await callApi(`/api/events/${event.id}`, { method: 'DELETE' });
      setEvents((prev) => prev.filter((e) => e.id !== event.id));
      if (selectedId === event.id) {
        setSelectedId(null);
        setForm({ ...emptyForm, name: worldNameDefault });
        setMessage(adminText(locale, 'deletedMessage'));
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : adminText(locale, 'deleteFailed'));
    } finally {
      setCardBusy(null);
    }
  };

  if (!authReady) return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;

  if (!user) {
    return (
      <main style={{ ...containerStyle, maxWidth: 480 }}>
        <AdminBrandBar right={<AdminLanguageSelect locale={locale} onChange={setLocale} />} />
        <section style={{ ...cardStyle, padding: 24, marginTop: 16 }}>
          <h1 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 16px' }}>{adminText(locale, 'adminLoginTitle')}</h1>
          <label style={labelStyle}>
            {adminText(locale, 'emailLabel')}
            <input style={inputStyle} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'passwordLabel')}
            <PasswordInput style={inputStyle} value={password} onChange={setPassword} autoComplete="current-password" />
          </label>
          <button onClick={handleLogin} disabled={busy} style={{ ...primaryButtonStyle, width: '100%' }}>
            <span style={adminButtonContentStyle}>
              {busy && <ButtonSpinner />}
              {adminText(locale, 'loginButton')}
            </span>
          </button>
          {message && <p style={{ color: '#b91c1c', marginTop: 12, fontSize: 14 }}>{message}</p>}
          <AdminPasswordReset locale={locale} email={email} />
        </section>
      </main>
    );
  }

  if (passwordGate === 'unknown') {
    return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;
  }

  if (passwordGate === 'required') {
    return (
      <main style={{ ...containerStyle, maxWidth: 480 }}>
        <AdminBrandBar
          right={
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={userEmailStyle}>{user.email}</span>
              <AdminLanguageSelect locale={locale} onChange={setLocale} />
              <button onClick={() => void signOut(auth)} style={logoutButtonStyle}>
                {adminText(locale, 'logoutButton')}
              </button>
            </div>
          }
        />
        <section style={{ ...cardStyle, padding: 24, marginTop: 16 }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 8px' }}>
            {adminText(locale, 'passwordChangeTitle')}
          </h2>
          <p style={{ fontSize: 14, color: '#475569', margin: '0 0 16px' }}>
            {adminText(locale, 'passwordChangeBody')}
          </p>
          <label style={labelStyle}>
            {adminText(locale, 'newPasswordLabel')}
            <PasswordInput style={inputStyle} value={newPassword} onChange={setNewPassword} autoComplete="new-password" />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'newPasswordConfirmLabel')}
            <PasswordInput style={inputStyle} value={newPasswordConfirm} onChange={setNewPasswordConfirm} autoComplete="new-password" />
          </label>
          <button onClick={handlePasswordChange} disabled={busy} style={{ ...primaryButtonStyle, width: '100%' }}>
            <span style={adminButtonContentStyle}>
              {busy && <ButtonSpinner />}
              {adminText(locale, 'passwordChangeButton')}
            </span>
          </button>
          {gateMessage && <p style={{ color: '#b91c1c', marginTop: 12, fontSize: 14 }}>{gateMessage}</p>}
        </section>
      </main>
    );
  }

  const selected = events.find((e) => e.id === selectedId) ?? null;
  const activeCount = countConcurrentEvents(events);
  const capReached = !canCreateAnotherEvent(events);

  const statusText = (status: EventConfig['status']) =>
    adminText(
      locale,
      status === 'live' ? 'statusLive' : status === 'ended' ? 'statusEnded' : 'statusDraft',
    );

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={<AdminNav current="設定" locale={locale} />}
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'adminTitle')}</h1>

      <CapWarningBanner locale={locale} />

      {/* 契約まわりの導線: プラン変更は本家の契約管理へリンクする */}
      <section
        style={{
          ...cardStyle,
          marginTop: 16,
          padding: '16px 20px',
          backgroundColor: '#FBF6EA',
          border: '1px solid #E7D3AC',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <p style={{ fontSize: 13, color: '#475569', margin: 0 }}>
          {adminText(locale, 'contractActionsNote')}
        </p>
        <button
          type="button"
          onClick={() =>
            void openHonkeLink({ purpose: 'account', fallbackUrl: HONKE_SHOP_URL })
          }
          style={{
            ...primaryButtonStyle,
            whiteSpace: 'nowrap',
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          {adminText(locale, 'planChangeButton')}
        </button>
      </section>

      <section style={{ marginTop: 22 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>{adminText(locale, 'eventsListTitle')}</h2>
            <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
              ⓘ{' '}
              {adminText(locale, 'concurrentCapNote', {
                cap: String(MAX_CONCURRENT_EVENTS),
                active: String(activeCount),
              })}
            </p>
          </div>
          {capReached && (
            <p style={{ ...noticeStyle, margin: 0 }}>
              {adminText(locale, 'concurrentCapReached', { cap: String(MAX_CONCURRENT_EVENTS) })}
            </p>
          )}
        </div>
        {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
        {events.length === 0 && <p style={{ fontSize: 13, color: '#64748b' }}>{adminText(locale, 'noEvents')}</p>}
        <ul
          style={{
            listStyle: 'none',
            padding: 0,
            margin: '14px 0 0',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
            gap: '22px 14px',
          }}
        >
          {events.map((event) => {
            const badge = statusBadgeColors(event.status);
            return (
              <li
                key={event.id}
                style={{
                  ...cardStyle,
                  position: 'relative',
                  padding: '22px 20px 18px',
                  ...(event.id === selectedId
                    ? { border: '2px solid #8B5E34' }
                    : null),
                }}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: -11,
                    right: 16,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 999,
                    backgroundColor: badge.bg,
                    color: badge.color,
                    boxShadow: '0 1px 4px rgba(15, 23, 42, 0.12)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      backgroundColor: badge.dot,
                    }}
                  />
                  {statusText(event.status)}
                </span>
                <a
                  href={`/event-admin/${event.id}`}
                  style={{
                    fontWeight: 800,
                    fontSize: 19,
                    color: '#0f172a',
                    textDecoration: 'none',
                    letterSpacing: -0.3,
                  }}
                >
                  {event.name}
                </a>
                <div
                  style={{
                    border: '1px solid #E7E3F4',
                    borderRadius: 12,
                    padding: '12px 14px',
                    marginTop: 12,
                  }}
                >
                  <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>
                    {adminText(locale, 'eventMeta', {
                      status: statusText(event.status),
                    })}
                  </div>
                  <div style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
                    <span style={{ fontWeight: 600 }}>{adminText(locale, 'subscriberCapLabel')}</span>{' '}
                    {Number(event.subscriberCap).toLocaleString('ja-JP')}
                    {adminText(locale, 'peopleSuffix')}
                  </div>
                  {typeof event.subscriberCount === 'number' &&
                    (() => {
                      const usage = subscriberUsage(event.subscriberCount, event.subscriberCap);
                      const barColor =
                        usage.level === 'full'
                          ? '#DC2626'
                          : usage.level === 'warning'
                            ? '#F59E0B'
                            : '#B07B45';
                      return (
                        <div style={{ marginTop: 10 }}>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'baseline',
                              gap: 8,
                              fontSize: 13,
                              color: '#475569',
                            }}
                          >
                            <span style={{ fontWeight: 600 }}>
                              {adminText(locale, 'currentSubscribersLabel')}
                            </span>
                            <span>
                              {event.subscriberCount.toLocaleString('ja-JP')}
                              {adminText(locale, 'peopleSuffix')}（{usage.percent}%）
                            </span>
                          </div>
                          <div
                            style={{
                              height: 8,
                              borderRadius: 999,
                              backgroundColor: '#F3E8D2',
                              overflow: 'hidden',
                              marginTop: 6,
                            }}
                          >
                            <div
                              style={{
                                height: '100%',
                                width: `${usage.percent}%`,
                                backgroundColor: barColor,
                                borderRadius: 999,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                </div>
                <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <a href={`/event-admin/${event.id}`} style={cardActionSolidStyle}>
                    {adminText(locale, 'openDashboardButton')}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(event.id);
                      setForm(toForm(event));
                      setMessage('');
                      scrollToEventForm();
                    }}
                    style={cardActionButtonStyle}
                  >
                    {adminText(locale, 'editButton')}
                  </button>
                </div>
                <div
                  style={{
                    marginTop: 16,
                    paddingTop: 14,
                    borderTop: '1px solid #E7E3F4',
                  }}
                >
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: '#475569',
                      textAlign: 'center',
                    }}
                  >
                    {adminText(locale, 'visitorQrTitle')}
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <VisitorQr
                      eventId={event.id}
                      locale={locale}
                      size={112}
                      buttonStyle={qrButtonStyle}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section id="event-form" style={{ ...cardStyle, marginTop: 28, padding: 24 }}>
        <h2 style={{ fontSize: 17, fontWeight: 800, margin: '0 0 14px' }}>
          {selected
            ? adminText(locale, 'editEventTitle', { name: selected.name })
            : adminText(locale, 'newEventTitle')}
        </h2>
        {!selected && capReached && (
          <p style={{ ...noticeStyle, marginBottom: 14 }}>
            {adminText(locale, 'concurrentCapReached', { cap: String(MAX_CONCURRENT_EVENTS) })}
          </p>
        )}
        <label style={labelStyle}>
          {adminText(locale, 'eventNameLabel')}
          <input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label style={labelStyle}>
          {adminText(locale, 'defaultLocaleLabel')}
          <select
            style={inputStyle}
            value={form.defaultLocale}
            onChange={(e) => setForm({ ...form, defaultLocale: e.target.value as Locale })}
          >
            {SUPPORTED_LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_LABELS[l]}
              </option>
            ))}
          </select>
          <span style={{ fontSize: 12, color: '#64748b' }}>
            {adminText(locale, 'defaultLocaleNote')}
          </span>
        </label>
        <div style={{ marginBottom: 12 }}>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={form.admissionQrEnabled}
              onChange={(e) => setForm({ ...form, admissionQrEnabled: e.target.checked })}
            />{' '}
            {adminText(locale, 'admissionQrLabel')}
          </label>
          <span style={{ fontSize: 12, color: '#64748b' }}>
            {adminText(locale, 'admissionQrNote')}
          </span>
        </div>
        <div style={{ marginBottom: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{adminText(locale, 'subscriberCapLabel')}</span>
          <div style={{ fontSize: 14, marginTop: 4 }}>
            {selected ? Number(form.subscriberCap).toLocaleString('ja-JP') : '50,000'}
            {!selected && adminText(locale, 'capDefaultNote')}
            {adminText(locale, 'peopleSuffix')}
            <span style={{ fontSize: 12, color: '#64748b', marginLeft: 8 }}>
              {adminText(locale, 'subscriberCapNote')}
            </span>
          </div>
        </div>
        <label style={labelStyle}>
          {adminText(locale, 'backupDaysLabel')}
          <input style={inputStyle} type="number" min={1} value={form.backupRetentionDays} onChange={(e) => setForm({ ...form, backupRetentionDays: e.target.value })} />
        </label>
        {selected && (
          <label style={labelStyle}>
            {adminText(locale, 'statusFieldLabel')}
            <select
              style={inputStyle}
              value={form.status}
              disabled={selected.status === 'ended'}
              onChange={(e) => setForm({ ...form, status: e.target.value as 'draft' | 'live' })}
            >
              <option value="draft">{adminText(locale, 'statusDraft')}</option>
              <option value="live">{adminText(locale, 'statusOptionLive')}</option>
            </select>
          </label>
        )}
        {selected ? (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              onClick={handleSave}
              disabled={formBusy !== null}
              style={primaryButtonStyle}
            >
              <span style={adminButtonContentStyle}>
                {formBusy === 'save' && <ButtonSpinner />}
                {adminText(locale, 'saveButton')}
              </span>
            </button>
            {(selected.status === 'draft' || selected.status === 'ended') && (
              <button
                type="button"
                onClick={() => void handleDelete(selected)}
                disabled={cardBusy?.id === selected.id}
                style={{
                  ...secondaryButtonStyle,
                  border: '1.5px solid #F3B4B4',
                  color: '#B91C1C',
                }}
              >
                <span style={adminButtonContentStyle}>
                  {cardBusy?.id === selected.id && cardBusy.action === 'delete' && (
                    <ButtonSpinner />
                  )}
                  {adminText(locale, 'deleteEventButton')}
                </span>
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={() => void handleCreate('draft')}
              disabled={formBusy !== null || capReached}
              style={secondaryButtonStyle}
            >
              <span style={adminButtonContentStyle}>
                {formBusy === 'draft' && <ButtonSpinner />}
                {adminText(locale, 'createDraftButton')}
              </span>
            </button>
            <button
              onClick={() => void handleCreate('live')}
              disabled={formBusy !== null || capReached}
              style={primaryButtonStyle}
            >
              <span style={adminButtonContentStyle}>
                {formBusy === 'live' && <ButtonSpinner />}
                {adminText(locale, 'createLiveButton')}
              </span>
            </button>
          </div>
        )}
        {message && <p style={adminFeedbackStyle}>{message}</p>}
      </section>
    </AdminShell>
  );
}
