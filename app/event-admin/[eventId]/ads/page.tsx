'use client';

// app/event-admin/[eventId]/ads/page.tsx
// Push-taro.スタンプラリー 主催者向けの広告管理画面。
// 参加店が出した広告は、申請版（pending）がここで承認されて初めて
// 掲載版（live）になり、特設サイトに出る。差し戻すと申請版は破棄され、
// 掲載版はそのまま残る。承認は料金が有料でも無料でも必要。
// 画面の固定文は4言語辞書（lib/ui-text.ts の ADMIN_TEXT）。
// ログイン後は共通シェル（components/AdminShell）を使う。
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
import { OptionApplyBlock } from '@/components/OptionApplyBlock';
import { AdminNav } from '../AdminNav';

interface AdContent {
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
}

interface AdminAdvertiserItem {
  exhibitorId: string;
  name: string;
  email: string | null;
  hasAccessCode: boolean;
  page: { description: string; imageUrl: string | null; linkUrl: string | null };
  pageStyle: 'basic' | 'lp';
  ad: {
    live: AdContent | null;
    pending: AdContent | null;
    pendingSubmittedAt: string | null;
    approvedAt: string | null;
    lastRejectedAt: string | null;
  };
  adStatus: 'none' | 'pending' | 'live';
  placementStatus: string | null;
  monthlyAmount: number | null;
  checkoutUrl: string | null;
  stripeSubscribed: boolean;
  createdAt: string | null;
}

interface AdminApplicationItem {
  applicationId: string;
  name: string;
  email: string;
  status: 'pending' | 'completed';
  amount: number;
  plannedExhibitorId: string;
  exhibitorId: string | null;
  checkoutUrl: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface AdminAdItem {
  exhibitorId: string;
  shopName: string;
  /** アカウントの種類（'shop' = 参加店 / 'advertiser' = 協賛） */
  kind: string;
  ad: {
    live: AdContent | null;
    pending: AdContent | null;
    pendingSubmittedAt: string | null;
    approvedAt: string | null;
    lastRejectedAt: string | null;
  };
}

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
  backgroundColor: '#8B5E34',
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: '0 4px 12px rgba(139, 94, 52, 0.25)',
};

const approveButtonStyle: React.CSSProperties = {
  padding: '8px 18px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 12,
  border: 'none',
  backgroundColor: '#16a34a',
  color: '#ffffff',
  cursor: 'pointer',
};

const rejectButtonStyle: React.CSSProperties = {
  padding: '8px 18px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 12,
  border: '1px solid #fca5a5',
  backgroundColor: '#ffffff',
  color: '#b91c1c',
  cursor: 'pointer',
};

const switchStyle = (on: boolean): React.CSSProperties => ({
  position: 'relative',
  width: 52,
  height: 30,
  borderRadius: 999,
  border: 'none',
  backgroundColor: on ? '#16a34a' : '#cbd5e1',
  cursor: 'pointer',
  flexShrink: 0,
  padding: 0,
});

const switchKnobStyle = (on: boolean): React.CSSProperties => ({
  position: 'absolute',
  top: 3,
  left: on ? 25 : 3,
  width: 24,
  height: 24,
  borderRadius: '50%',
  backgroundColor: '#ffffff',
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.35)',
  transition: 'left 0.15s ease',
});

const badgeStyle = (bg: string): React.CSSProperties => ({
  backgroundColor: bg,
  color: '#ffffff',
  borderRadius: 6,
  padding: '3px 10px',
  fontWeight: 700,
  fontSize: 12,
});

function dateLabel(iso: string | null, locale: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function AdPreview({ content }: { content: AdContent }) {
  return (
    <div style={{ marginTop: 10 }}>
      {content.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={content.imageUrl}
          alt={content.title}
          style={{
            width: 240,
            maxWidth: '100%',
            height: 150,
            objectFit: 'cover',
            borderRadius: 10,
            border: '1px solid #e2e8f0',
            display: 'block',
          }}
        />
      )}
      <p style={{ fontSize: 15, fontWeight: 800, margin: '10px 0 0' }}>
        {content.title}
      </p>
      {content.text && (
        <p style={{ fontSize: 14, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
          {content.text}
        </p>
      )}
      {content.linkUrl && (
        <p style={{ fontSize: 13, margin: '6px 0 0', wordBreak: 'break-all' }}>
          <a href={content.linkUrl} target="_blank" rel="noreferrer">
            {content.linkUrl}
          </a>
        </p>
      )}
    </div>
  );
}

export default function EventAdsAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [eventName, setEventName] = useState('');
  const [ads, setAds] = useState<AdminAdItem[]>([]);
  const [adsEnabled, setAdsEnabled] = useState(false);
  // 広告オプション（本家との別料金契約）。無効な間は承認・却下できない。
  const [adsOptionEnabled, setAdsOptionEnabled] = useState(true);
  // 広告設定（特設サイト編集から移動）。保存は PATCH で部分更新する。
  const [settingsEnabled, setSettingsEnabled] = useState(false);
  const [settingsSlots, setSettingsSlots] = useState('5');
  const [settingsPrice, setSettingsPrice] = useState('');
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [message, setMessage] = useState('');
  const [loadMessage, setLoadMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState('');
  // 広告申込フォームの出し分け（広告設定とは別に保存する）
  const [applicationEnabled, setApplicationEnabled] = useState(true);
  const [applicationSaving, setApplicationSaving] = useState(false);
  const [applicationMessage, setApplicationMessage] = useState('');
  // 広告主（協賛）の一覧・追加・編集
  const [advertisers, setAdvertisers] = useState<AdminAdvertiserItem[]>([]);
  const [applications, setApplications] = useState<AdminApplicationItem[]>([]);
  const [advertisersExpanded, setAdvertisersExpanded] = useState(false);
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [billingAddressRequired, setBillingAddressRequired] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [advertiserBusy, setAdvertiserBusy] = useState(false);
  const [advertiserMessage, setAdvertiserMessage] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editImageUrl, setEditImageUrl] = useState('');
  const [editLinkUrl, setEditLinkUrl] = useState('');
  const [editPageStyle, setEditPageStyle] = useState<'basic' | 'lp'>('basic');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [paymentLinks, setPaymentLinks] = useState<Record<string, string>>({});
  const [manualId, setManualId] = useState<string | null>(null);
  const [manualAmount, setManualAmount] = useState('');
  const [manualPaidDate, setManualPaidDate] = useState('');
  const [manualNote, setManualNote] = useState('');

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

  const loadAds = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}/ads`);
      setAds((data.ads as AdminAdItem[]) ?? []);
      setAdsEnabled(data.adsEnabled === true);
      setAdsOptionEnabled(data.adsOptionEnabled === true);
      setSettingsEnabled(data.adsEnabled === true);
      setSettingsSlots(
        typeof data.adsSlots === 'number' ? String(data.adsSlots) : '5',
      );
      setSettingsPrice(
        typeof data.adsPrice === 'number' ? String(data.adsPrice) : '',
      );
      setApplicationEnabled(data.adsApplicationEnabled !== false);
      setAdvertisers((data.advertisers as AdminAdvertiserItem[]) ?? []);
      setApplications((data.applications as AdminApplicationItem[]) ?? []);
      setStripeConfigured(data.stripeConfigured === true);
      setBillingAddressRequired(data.billingAddressRequired === true);
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(e instanceof Error ? e.message : adminText(locale, 'loadFailed'));
    }
  }, [user, eventId, callApi, locale]);

  const loadEventName = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}`);
      if (typeof data.event?.name === 'string') setEventName(data.event.name);
    } catch {
      // 名前が読み込めなくても広告管理は止めない
    }
  }, [user, eventId, callApi]);

  useEffect(() => {
    if (user) {
      void loadAds();
      void loadEventName();
    }
  }, [user, loadAds, loadEventName]);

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

  const handleSaveAdsSettings = async () => {
    const slots = Number(settingsSlots);
    const price = settingsPrice.trim() === '' ? null : Number(settingsPrice);
    setSettingsSaving(true);
    setSettingsMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          adsEnabled: settingsEnabled,
          adsSlots: slots,
          adsPrice: price,
        }),
      });
      setAdsEnabled(settingsEnabled);
      setSettingsMessage(
        adminText(
          locale,
          settingsEnabled ? 'adsSettingsSavedOn' : 'adsSettingsSavedOff',
        ),
      );
    } catch (e) {
      setSettingsMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsSettingsSaveFailed'),
      );
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleAction = async (item: AdminAdItem, action: 'approve' | 'reject') => {
    setActingId(item.exhibitorId);
    setActionMessage('');
    try {
      await callApi(`/api/events/${eventId}/ads/${item.exhibitorId}/${action}`, {
        method: 'POST',
      });
      await loadAds();
      setActionMessage(
        adminText(locale, action === 'approve' ? 'adsApprovedMessage' : 'adsRejectedMessage'),
      );
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setActingId(null);
    }
  };

  const handleSaveApplicationSettings = async () => {
    setApplicationSaving(true);
    setApplicationMessage('');
    try {
      await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ adsApplicationEnabled: applicationEnabled }),
      });
      setApplicationMessage(
        adminText(
          locale,
          applicationEnabled
            ? 'adsApplicationSavedOn'
            : 'adsApplicationSavedOff',
        ),
      );
    } catch (e) {
      setApplicationMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsApplicationSaveFailed'),
      );
    } finally {
      setApplicationSaving(false);
    }
  };

  const handleAddAdvertiser = async () => {
    setAdvertiserBusy(true);
    setAdvertiserMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          email: newEmail,
          kind: 'advertiser',
          ...(billingAddressRequired ? { address: newAddress } : {}),
        }),
      });
      setNewName('');
      setNewEmail('');
      setNewAddress('');
      await loadAds();
      setAdvertiserMessage(adminText(locale, 'advertiserAdded'));
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setAdvertiserBusy(false);
    }
  };

  const handleStartEditAdvertiser = (item: AdminAdvertiserItem) => {
    setEditingId(item.exhibitorId);
    setEditName(item.name);
    setEditEmail(item.email ?? '');
    setEditDescription(item.page.description);
    setEditImageUrl(item.page.imageUrl ?? '');
    setEditLinkUrl(item.page.linkUrl ?? '');
    setEditPageStyle(item.pageStyle);
    setAdvertiserMessage('');
  };

  const handleSaveAdvertiser = async () => {
    if (!editingId) return;
    setAdvertiserBusy(true);
    setAdvertiserMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors/${editingId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName, email: editEmail }),
      });
      await callApi(
        `/api/events/${eventId}/ads/${editingId}/advertiser-page`,
        {
          method: 'PUT',
          body: JSON.stringify({
            description: editDescription,
            imageUrl: editImageUrl.trim() ? editImageUrl.trim() : null,
            linkUrl: editLinkUrl.trim() ? editLinkUrl.trim() : null,
            pageStyle: editPageStyle,
          }),
        },
      );
      setEditingId(null);
      await loadAds();
      setAdvertiserMessage(adminText(locale, 'advertiserSaved'));
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setAdvertiserBusy(false);
    }
  };

  const handleReissueAdvertiser = async (item: AdminAdvertiserItem) => {
    setAdvertiserBusy(true);
    setAdvertiserMessage('');
    try {
      await callApi(
        `/api/events/${eventId}/exhibitors/${item.exhibitorId}/password`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      await loadAds();
      setAdvertiserMessage(adminText(locale, 'advertiserReissued'));
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setAdvertiserBusy(false);
    }
  };

  const handleDeleteAdvertiser = async (item: AdminAdvertiserItem) => {
    if (!window.confirm(adminText(locale, 'advertiserDeleteConfirm'))) return;
    setAdvertiserBusy(true);
    setAdvertiserMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors/${item.exhibitorId}`, {
        method: 'DELETE',
      });
      await loadAds();
      setAdvertiserMessage(adminText(locale, 'advertiserDeleted'));
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setAdvertiserBusy(false);
    }
  };

  const handleIssuePaymentLink = async (item: AdminAdvertiserItem) => {
    setAdvertiserBusy(true);
    setAdvertiserMessage('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/ads/${item.exhibitorId}/payment-link`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      if (typeof data.checkoutUrl === 'string') {
        setPaymentLinks((current) => ({
          ...current,
          [item.exhibitorId]: data.checkoutUrl,
        }));
      }
      await loadAds();
      setAdvertiserMessage(adminText(locale, 'advertiserPaymentLinkIssued'));
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setAdvertiserBusy(false);
    }
  };

  const handleStartManualPayment = (item: AdminAdvertiserItem) => {
    setManualId(item.exhibitorId);
    setManualAmount(
      item.monthlyAmount !== null
        ? String(item.monthlyAmount)
        : settingsPrice.trim(),
    );
    setManualPaidDate(new Date().toISOString().slice(0, 10));
    setManualNote('');
    setAdvertiserMessage('');
  };

  const handleSaveManualPayment = async () => {
    if (!manualId) return;
    setAdvertiserBusy(true);
    setAdvertiserMessage('');
    try {
      await callApi(`/api/events/${eventId}/ads/${manualId}/manual-payment`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(manualAmount),
          paidDate: manualPaidDate,
          note: manualNote.trim() ? manualNote.trim() : null,
        }),
      });
      setManualId(null);
      await loadAds();
      setAdvertiserMessage(adminText(locale, 'manualPaymentSaved'));
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error ? e.message : adminText(locale, 'adsActionFailed'),
      );
    } finally {
      setAdvertiserBusy(false);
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
            <input style={inputStyle} type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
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

  const pendingItems = ads.filter((item) => item.ad.pending);
  const liveItems = ads.filter((item) => item.ad.live);
  const visibleAdvertisers = advertisersExpanded
    ? advertisers
    : advertisers.slice(0, 2);
  const placementLabel = (item: AdminAdvertiserItem): string => {
    if (item.stripeSubscribed)
      return adminText(locale, 'advertiserStripeSubscribedNote');
    switch (item.placementStatus) {
      case 'active':
        return adminText(locale, 'advertiserPlacementActive');
      case 'past_due':
        return adminText(locale, 'advertiserPlacementPastDue');
      case 'canceled':
        return adminText(locale, 'advertiserPlacementCanceled');
      case 'unpaid':
        return adminText(locale, 'advertiserPlacementUnpaid');
      default:
        return adminText(locale, 'advertiserPlacementNone');
    }
  };

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={<AdminNav eventId={eventId} eventName={eventName} current="ads" locale={locale} />}
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'adsPageTitle')}</h1>
      <CapWarningBanner locale={locale} />
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
        {adminText(locale, 'adsPageNote')}
      </p>
      {!adsEnabled && (
        <p style={adminFeedbackStyle}>{adminText(locale, 'adsSettingsOffNote')}</p>
      )}
      {!adsOptionEnabled && (
        <OptionApplyBlock eventId={eventId} kind="ads" locale={locale} />
      )}
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
      {actionMessage && <p style={adminFeedbackStyle}>{actionMessage}</p>}

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 28 }}>
        {adminText(locale, 'siteAdsTitle')}
      </h2>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6, lineHeight: 1.7 }}>
        {adminText(locale, 'siteAdsNote')}
      </p>
      <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            role="switch"
            aria-checked={settingsEnabled}
            aria-label={adminText(locale, 'siteAdsEnabledLabel')}
            disabled={!adsOptionEnabled && !settingsEnabled}
            onClick={() => setSettingsEnabled((current) => !current)}
            style={{
              ...switchStyle(settingsEnabled),
              opacity: !adsOptionEnabled && !settingsEnabled ? 0.5 : 1,
              cursor:
                !adsOptionEnabled && !settingsEnabled ? 'not-allowed' : 'pointer',
            }}
          >
            <span style={switchKnobStyle(settingsEnabled)} />
          </button>
          <span style={{ fontSize: 14, fontWeight: 700 }}>
            {adminText(locale, 'siteAdsEnabledLabel')}
          </span>
          <span style={badgeStyle(settingsEnabled ? '#16a34a' : '#64748b')}>
            {adminText(locale, settingsEnabled ? 'adsOnBadge' : 'adsOffBadge')}
          </span>
        </div>
        <fieldset
          disabled={!settingsEnabled}
          style={{ border: 'none', margin: 0, padding: 0, opacity: settingsEnabled ? 1 : 0.55 }}
        >
          <label style={{ ...labelStyle, marginTop: 16, marginBottom: 0 }}>
            {adminText(locale, 'siteAdsSlotsLabel')}
            <input
              style={inputStyle}
              type="number"
              min={1}
              max={50}
              step={1}
              inputMode="numeric"
              placeholder="5"
              value={settingsSlots}
              onChange={(e) => setSettingsSlots(e.target.value)}
            />
          </label>
          <label style={{ ...labelStyle, marginTop: 16, marginBottom: 0 }}>
            {adminText(locale, 'siteAdsPriceLabel')}
            <input
              style={inputStyle}
              type="number"
              min={0}
              max={1000000}
              step={100}
              inputMode="numeric"
              placeholder="3000"
              value={settingsPrice}
              onChange={(e) => setSettingsPrice(e.target.value)}
            />
          </label>
          {settingsPrice.trim() === '0' && (
            <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 8 }}>
              {adminText(locale, 'siteFreePriceNote')}
            </p>
          )}
        </fieldset>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 12, lineHeight: 1.7 }}>
          {adminText(locale, 'siteAdsCancelNote')}
        </p>
        <button
          onClick={() => void handleSaveAdsSettings()}
          disabled={settingsSaving}
          style={{ ...primaryButtonStyle, marginTop: 14 }}
        >
          <span style={adminButtonContentStyle}>
            {settingsSaving && <ButtonSpinner />}
            {adminText(locale, 'adsSettingsSaveButton')}
          </span>
        </button>
        {settingsMessage && <p style={adminFeedbackStyle}>{settingsMessage}</p>}
      </div>

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 28 }}>
        {adminText(locale, 'adsApplicationTitle')}
      </h2>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6, lineHeight: 1.7 }}>
        {adminText(locale, 'adsApplicationNote')}
      </p>
      <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            role="switch"
            aria-checked={applicationEnabled}
            aria-label={adminText(locale, 'adsApplicationEnabledLabel')}
            onClick={() => setApplicationEnabled((current) => !current)}
            style={switchStyle(applicationEnabled)}
          >
            <span style={switchKnobStyle(applicationEnabled)} />
          </button>
          <span style={{ fontSize: 14, fontWeight: 700 }}>
            {adminText(locale, 'adsApplicationEnabledLabel')}
          </span>
          <span style={badgeStyle(applicationEnabled ? '#16a34a' : '#64748b')}>
            {adminText(locale, applicationEnabled ? 'adsOnBadge' : 'adsOffBadge')}
          </span>
        </div>
        <button
          onClick={() => void handleSaveApplicationSettings()}
          disabled={applicationSaving}
          style={{ ...primaryButtonStyle, marginTop: 14 }}
        >
          <span style={adminButtonContentStyle}>
            {applicationSaving && <ButtonSpinner />}
            {adminText(locale, 'adsApplicationSaveButton')}
          </span>
        </button>
        {applicationMessage && (
          <p style={adminFeedbackStyle}>{applicationMessage}</p>
        )}
      </div>

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 28 }}>
        {adminText(locale, 'advertisersTitle', {
          count: String(advertisers.length),
        })}
      </h2>
      {advertiserMessage && (
        <p style={adminFeedbackStyle}>{advertiserMessage}</p>
      )}
      {advertisers.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'advertiserNoEntries')}
        </p>
      ) : (
        <div style={{ ...cardStyle, padding: '4px 20px', marginTop: 12 }}>
          {visibleAdvertisers.map((item, i) => {
            const paymentLink = paymentLinks[item.exhibitorId] ?? item.checkoutUrl;
            const canIssueLink =
              stripeConfigured &&
              adsEnabled &&
              settingsPrice.trim() !== '' &&
              Number(settingsPrice) > 0 &&
              !item.stripeSubscribed &&
              item.placementStatus !== 'canceled';
            return (
              <div
                key={item.exhibitorId}
                style={{
                  padding: '14px 0',
                  borderBottom:
                    i < visibleAdvertisers.length - 1
                      ? '1px solid #EFE6D0'
                      : 'none',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontWeight: 800, fontSize: 15 }}>{item.name}</span>
                  <span style={badgeStyle('#7c3aed')}>
                    {adminText(locale, 'adsKindSponsor')}
                  </span>
                  <span
                    style={badgeStyle(
                      item.adStatus === 'live'
                        ? '#16a34a'
                        : item.adStatus === 'pending'
                          ? '#d97706'
                          : '#64748b',
                    )}
                  >
                    {item.adStatus === 'live'
                      ? adminText(locale, 'adsLiveBadge')
                      : item.adStatus === 'pending'
                        ? adminText(locale, 'adsPendingBadge')
                        : adminText(locale, 'advertiserAdStatusNone')}
                  </span>
                  <span
                    style={badgeStyle(
                      item.placementStatus === 'active' || item.stripeSubscribed
                        ? '#16a34a'
                        : '#64748b',
                    )}
                  >
                    {placementLabel(item)}
                  </span>
                  <span style={{ fontSize: 12.5, color: '#64748b' }}>
                    {item.email ?? ''}
                  </span>
                </div>
                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginTop: 10,
                  }}
                >
                  <a
                    href={`/e/${eventId}/advertiser/${item.exhibitorId}`}
                    style={{ fontSize: 13, fontWeight: 700, color: '#6d28d9' }}
                  >
                    {adminText(locale, 'viewAdvertiserPageButton')}
                  </a>
                  <a
                    href={`/e/${eventId}/ads/${item.exhibitorId}`}
                    style={{ fontSize: 13, fontWeight: 700, color: '#6d28d9' }}
                  >
                    {adminText(locale, 'viewAdPageButton')}
                  </a>
                  <button
                    onClick={() =>
                      setPreviewId(
                        previewId === item.exhibitorId ? null : item.exhibitorId,
                      )
                    }
                    style={{
                      padding: '5px 12px',
                      fontSize: 12.5,
                      fontWeight: 600,
                      borderRadius: 999,
                      border: '1px solid #E8DCC4',
                      backgroundColor: '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    {adminText(locale, 'adPreviewTitle')}
                  </button>
                  <button
                    onClick={() => handleStartEditAdvertiser(item)}
                    disabled={advertiserBusy}
                    style={{
                      padding: '5px 12px',
                      fontSize: 12.5,
                      fontWeight: 600,
                      borderRadius: 999,
                      border: '1px solid #E8DCC4',
                      backgroundColor: '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    {adminText(locale, 'exhibitorEditButton')}
                  </button>
                  <button
                    onClick={() => void handleReissueAdvertiser(item)}
                    disabled={advertiserBusy}
                    style={{
                      padding: '5px 12px',
                      fontSize: 12.5,
                      fontWeight: 600,
                      borderRadius: 999,
                      border: '1px solid #E8DCC4',
                      backgroundColor: '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    {adminText(locale, 'exhibitorReissueButton')}
                  </button>
                  {canIssueLink && (
                    <button
                      onClick={() => void handleIssuePaymentLink(item)}
                      disabled={advertiserBusy}
                      style={{
                        padding: '5px 12px',
                        fontSize: 12.5,
                        fontWeight: 600,
                        borderRadius: 999,
                        border: '1px solid #E8DCC4',
                        backgroundColor: '#ffffff',
                        cursor: 'pointer',
                      }}
                    >
                      {adminText(locale, 'advertiserPaymentLinkButton')}
                    </button>
                  )}
                  {!item.stripeSubscribed && item.placementStatus !== 'canceled' && (
                    <button
                      onClick={() => handleStartManualPayment(item)}
                      disabled={advertiserBusy}
                      style={{
                        padding: '5px 12px',
                        fontSize: 12.5,
                        fontWeight: 600,
                        borderRadius: 999,
                        border: '1px solid #E8DCC4',
                        backgroundColor: '#ffffff',
                        cursor: 'pointer',
                      }}
                    >
                      {adminText(locale, 'advertiserManualPaymentButton')}
                    </button>
                  )}
                  <button
                    onClick={() => void handleDeleteAdvertiser(item)}
                    disabled={advertiserBusy}
                    style={{
                      padding: '5px 12px',
                      fontSize: 12.5,
                      fontWeight: 600,
                      borderRadius: 999,
                      border: '1px solid #F3C2C2',
                      backgroundColor: '#ffffff',
                      color: '#b91c1c',
                      cursor: 'pointer',
                    }}
                  >
                    {adminText(locale, 'deleteButton')}
                  </button>
                </div>
                {paymentLink && !item.stripeSubscribed && (
                  <p style={{ fontSize: 12.5, margin: '8px 0 0', wordBreak: 'break-all' }}>
                    {adminText(locale, 'advertiserPaymentLinkLabel')}:{' '}
                    <a href={paymentLink} target="_blank" rel="noreferrer">
                      {paymentLink}
                    </a>
                  </p>
                )}
                {previewId === item.exhibitorId && (
                  <div style={{ marginTop: 12, display: 'grid', gap: 12 }}>
                    <div
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        padding: '12px 14px',
                      }}
                    >
                      <p style={{ fontSize: 13, fontWeight: 700, margin: 0 }}>
                        {adminText(locale, 'adPreviewTitle')}
                      </p>
                      {(item.ad.pending ?? item.ad.live) ? (
                        <AdPreview content={(item.ad.pending ?? item.ad.live)!} />
                      ) : (
                        <p style={{ fontSize: 13, color: '#64748b', marginTop: 8 }}>
                          {adminText(locale, 'advertiserAdStatusNone')}
                        </p>
                      )}
                    </div>
                    <div
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        padding: '12px 14px',
                      }}
                    >
                      <p style={{ fontSize: 13, fontWeight: 700, margin: 0 }}>
                        {adminText(locale, 'advertiserPreviewTitle')}
                      </p>
                      {item.page.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.page.imageUrl}
                          alt={item.name}
                          style={{
                            width: 240,
                            maxWidth: '100%',
                            height: 150,
                            objectFit: 'cover',
                            borderRadius: 10,
                            border: '1px solid #e2e8f0',
                            display: 'block',
                            marginTop: 10,
                          }}
                        />
                      )}
                      <p style={{ fontSize: 15, fontWeight: 800, margin: '10px 0 0' }}>
                        {item.name}
                      </p>
                      {item.page.description && (
                        <p
                          style={{
                            fontSize: 14,
                            margin: '6px 0 0',
                            whiteSpace: 'pre-wrap',
                            lineHeight: 1.7,
                          }}
                        >
                          {item.page.description}
                        </p>
                      )}
                      <p style={{ fontSize: 12.5, color: '#64748b', margin: '8px 0 0' }}>
                        {adminText(locale, 'pageStyleLabel')}:{' '}
                        {adminText(
                          locale,
                          item.pageStyle === 'lp' ? 'pageStyleLp' : 'pageStyleBasic',
                        )}
                      </p>
                    </div>
                  </div>
                )}
                {manualId === item.exhibitorId && (
                  <div
                    style={{
                      border: '1px solid #e2e8f0',
                      borderRadius: 12,
                      padding: '12px 14px',
                      marginTop: 12,
                    }}
                  >
                    <p style={{ fontSize: 14, fontWeight: 800, margin: 0 }}>
                      {adminText(locale, 'advertiserManualPaymentTitle', {
                        name: item.name,
                      })}
                    </p>
                    <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 6, lineHeight: 1.7 }}>
                      {adminText(locale, 'advertiserManualPaymentNote')}
                    </p>
                    <label style={labelStyle}>
                      {adminText(locale, 'manualAmountLabel')}
                      <input
                        style={inputStyle}
                        type="number"
                        min={1}
                        step={1}
                        value={manualAmount}
                        onChange={(e) => setManualAmount(e.target.value)}
                      />
                    </label>
                    <label style={labelStyle}>
                      {adminText(locale, 'manualPaidDateLabel')}
                      <input
                        style={inputStyle}
                        type="date"
                        value={manualPaidDate}
                        onChange={(e) => setManualPaidDate(e.target.value)}
                      />
                    </label>
                    <label style={labelStyle}>
                      {adminText(locale, 'manualNoteLabel')}
                      <input
                        style={inputStyle}
                        value={manualNote}
                        onChange={(e) => setManualNote(e.target.value)}
                      />
                    </label>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      <button
                        onClick={() => void handleSaveManualPayment()}
                        disabled={advertiserBusy || !manualAmount || !manualPaidDate}
                        style={primaryButtonStyle}
                      >
                        <span style={adminButtonContentStyle}>
                          {advertiserBusy && <ButtonSpinner />}
                          {adminText(locale, 'manualPaymentSaveButton')}
                        </span>
                      </button>
                      <button
                        onClick={() => setManualId(null)}
                        disabled={advertiserBusy}
                        style={{
                          padding: '12px 22px',
                          fontWeight: 700,
                          fontSize: 15,
                          backgroundColor: '#ffffff',
                          border: '1px solid #E8DCC4',
                          borderRadius: 12,
                          cursor: 'pointer',
                        }}
                      >
                        {adminText(locale, 'cancelButton')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {advertisers.length > 2 && (
            <button
              type="button"
              onClick={() => setAdvertisersExpanded((v) => !v)}
              style={{
                display: 'block',
                width: '100%',
                padding: '11px 0',
                background: 'none',
                border: 'none',
                borderTop: '1px solid #EFE6D0',
                color: '#6d28d9',
                fontSize: 13.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {advertisersExpanded
                ? adminText(locale, 'exhibitorShowLess')
                : adminText(locale, 'exhibitorShowMore', {
                    count: String(advertisers.length - 2),
                  })}
            </button>
          )}
        </div>
      )}

      {editingId && (
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <h3 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 14px' }}>
            {adminText(locale, 'advertiserEditingTitle', { name: editName })}
          </h3>
          <label style={labelStyle}>
            {adminText(locale, 'advertiserNameLabel')}
            <input
              style={inputStyle}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'advertiserEmailLabel')}
            <input
              style={inputStyle}
              type="email"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
            />
          </label>
          <h4 style={{ fontSize: 14, fontWeight: 800, margin: '18px 0 4px' }}>
            {adminText(locale, 'advertiserPageEditTitle')}
          </h4>
          <label style={labelStyle}>
            {adminText(locale, 'advertiserDescriptionLabel')}
            <textarea
              style={{ ...inputStyle, minHeight: 84 }}
              maxLength={1000}
              value={editDescription}
              onChange={(e) => setEditDescription(e.target.value)}
            />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'advertiserImageUrlLabel')}
            <input
              style={inputStyle}
              type="url"
              placeholder="https://"
              value={editImageUrl}
              onChange={(e) => setEditImageUrl(e.target.value)}
            />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'advertiserLinkLabel')}
            <input
              style={inputStyle}
              type="url"
              placeholder="https://"
              value={editLinkUrl}
              onChange={(e) => setEditLinkUrl(e.target.value)}
            />
          </label>
          <div style={{ marginBottom: 12 }}>
            <p style={{ fontSize: 13, fontWeight: 600, margin: '0 0 8px' }}>
              {adminText(locale, 'pageStyleLabel')}
            </p>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
                marginBottom: 8,
              }}
            >
              <input
                type="radio"
                name="advertiser-edit-page-style"
                checked={editPageStyle === 'basic'}
                onChange={() => setEditPageStyle('basic')}
                style={{ width: 17, height: 17 }}
              />
              {adminText(locale, 'pageStyleBasic')}
            </label>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <input
                type="radio"
                name="advertiser-edit-page-style"
                checked={editPageStyle === 'lp'}
                onChange={() => setEditPageStyle('lp')}
                style={{ width: 17, height: 17 }}
              />
              {adminText(locale, 'pageStyleLp')}
            </label>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={() => void handleSaveAdvertiser()}
              disabled={advertiserBusy || !editName.trim() || !editEmail.trim()}
              style={primaryButtonStyle}
            >
              <span style={adminButtonContentStyle}>
                {advertiserBusy && <ButtonSpinner />}
                {adminText(locale, 'advertiserSaveButton')}
              </span>
            </button>
            <button
              onClick={() => setEditingId(null)}
              disabled={advertiserBusy}
              style={{
                padding: '12px 22px',
                fontWeight: 700,
                fontSize: 15,
                backgroundColor: '#ffffff',
                border: '1px solid #E8DCC4',
                borderRadius: 12,
                cursor: 'pointer',
              }}
            >
              {adminText(locale, 'cancelButton')}
            </button>
          </div>
        </div>
      )}

      <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
        <h3 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 8px' }}>
          {adminText(locale, 'advertiserAddTitle')}
        </h3>
        <p style={{ fontSize: 12.5, color: '#64748b', margin: '0 0 6px', lineHeight: 1.7 }}>
          {adminText(locale, 'advertiserAddNote')}
        </p>
        <label style={labelStyle}>
          {adminText(locale, 'advertiserNameLabel')}
          <input
            style={inputStyle}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </label>
        <label style={labelStyle}>
          {adminText(locale, 'advertiserEmailLabel')}
          <input
            style={inputStyle}
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
          />
        </label>
        {billingAddressRequired && (
          <>
            <label style={labelStyle}>
              {adminText(locale, 'exhibitorAddressLabel')}
              <input
                style={inputStyle}
                value={newAddress}
                onChange={(e) => setNewAddress(e.target.value)}
              />
            </label>
            <p style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
              {adminText(locale, 'exhibitorAddressNote')}
            </p>
          </>
        )}
        <button
          onClick={() => void handleAddAdvertiser()}
          disabled={
            advertiserBusy ||
            !newName.trim() ||
            !newEmail.trim() ||
            (billingAddressRequired && !newAddress.trim())
          }
          style={primaryButtonStyle}
        >
          <span style={adminButtonContentStyle}>
            {advertiserBusy && <ButtonSpinner />}
            {adminText(locale, 'advertiserAddButton')}
          </span>
        </button>
      </div>

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 28 }}>
        {adminText(locale, 'applicationsTitle')}
      </h2>
      {applications.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'applicationsNoEntries')}
        </p>
      ) : (
        applications.map((app) => (
          <article
            key={app.applicationId}
            style={{ ...cardStyle, padding: '14px 20px', marginTop: 12 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontWeight: 800, fontSize: 15 }}>{app.name}</span>
              <span
                style={badgeStyle(
                  app.status === 'completed' ? '#16a34a' : '#d97706',
                )}
              >
                {adminText(
                  locale,
                  app.status === 'completed'
                    ? 'applicationCompletedBadge'
                    : 'applicationPendingBadge',
                )}
              </span>
              <span style={{ fontSize: 12.5, color: '#64748b' }}>{app.email}</span>
              <span style={{ fontSize: 12.5, color: '#64748b' }}>
                {app.amount > 0
                  ? adminText(locale, 'applicationAmountLabel', {
                      amount: app.amount.toLocaleString('ja-JP'),
                    })
                  : adminText(locale, 'applicationFreeLabel')}
              </span>
              <span style={{ fontSize: 12.5, color: '#64748b' }}>
                {adminText(locale, 'applicationCreatedAtLabel', {
                  date: dateLabel(app.createdAt, locale),
                })}
              </span>
            </div>
            {app.checkoutUrl && (
              <p style={{ fontSize: 12.5, margin: '8px 0 0', wordBreak: 'break-all' }}>
                {adminText(locale, 'advertiserPaymentLinkLabel')}:{' '}
                <a href={app.checkoutUrl} target="_blank" rel="noreferrer">
                  {app.checkoutUrl}
                </a>
              </p>
            )}
          </article>
        ))
      )}

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 28 }}>
        {adminText(locale, 'adsPendingSectionTitle')}
      </h2>
      {pendingItems.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'adsNoPending')}
        </p>
      ) : (
        pendingItems.map((item) => (
          <article
            key={item.exhibitorId}
            style={{ ...cardStyle, padding: '16px 20px', marginTop: 12 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: 15 }}>{item.shopName}</span>
              <span style={badgeStyle(item.kind === 'advertiser' ? '#7c3aed' : '#0e7490')}>
                {adminText(
                  locale,
                  item.kind === 'advertiser' ? 'adsKindSponsor' : 'adsKindShop',
                )}
              </span>
              <span style={badgeStyle('#d97706')}>
                {adminText(locale, 'adsPendingBadge')}
              </span>
              <span style={{ fontSize: 12.5, color: '#64748b' }}>
                {adminText(locale, 'adsSubmittedAtLabel', {
                  date: dateLabel(item.ad.pendingSubmittedAt, locale),
                })}
              </span>
              <span style={{ flex: 1 }} />
              <button
                onClick={() => void handleAction(item, 'approve')}
                disabled={actingId === item.exhibitorId || !adsOptionEnabled}
                style={{ ...approveButtonStyle, opacity: actingId === item.exhibitorId || !adsOptionEnabled ? 0.6 : 1 }}
              >
                <span style={adminButtonContentStyle}>
                  {actingId === item.exhibitorId && <ButtonSpinner />}
                  {adminText(locale, 'adsApproveButton')}
                </span>
              </button>
              <button
                onClick={() => void handleAction(item, 'reject')}
                disabled={actingId === item.exhibitorId || !adsOptionEnabled}
                style={{ ...rejectButtonStyle, opacity: actingId === item.exhibitorId || !adsOptionEnabled ? 0.6 : 1 }}
              >
                {adminText(locale, 'adsRejectButton')}
              </button>
            </div>
            {item.ad.pending && <AdPreview content={item.ad.pending} />}
          </article>
        ))
      )}

      <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 32 }}>
        {adminText(locale, 'adsLiveSectionTitle')}
      </h2>
      {liveItems.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
          {adminText(locale, 'adsNoEntries')}
        </p>
      ) : (
        liveItems.map((item) => (
          <article
            key={item.exhibitorId}
            style={{ ...cardStyle, padding: '16px 20px', marginTop: 12 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: 15 }}>{item.shopName}</span>
              <span style={badgeStyle(item.kind === 'advertiser' ? '#7c3aed' : '#0e7490')}>
                {adminText(
                  locale,
                  item.kind === 'advertiser' ? 'adsKindSponsor' : 'adsKindShop',
                )}
              </span>
              <span style={badgeStyle('#16a34a')}>
                {adminText(locale, 'adsLiveBadge')}
              </span>
              <span style={{ fontSize: 12.5, color: '#64748b' }}>
                {adminText(locale, 'adsApprovedAtLabel', {
                  date: dateLabel(item.ad.approvedAt, locale),
                })}
              </span>
              {item.ad.pending && (
                <span style={badgeStyle('#d97706')}>
                  {adminText(locale, 'adsPendingBadge')}
                </span>
              )}
            </div>
            {item.ad.live && <AdPreview content={item.ad.live} />}
          </article>
        ))
      )}
    </AdminShell>
  );
}
