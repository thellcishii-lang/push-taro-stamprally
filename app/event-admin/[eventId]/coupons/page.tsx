'use client';

// app/event-admin/[eventId]/coupons/page.tsx
// Push-taro.スタンプラリー 主催者向けのクーポン管理画面。
// 出店者（会社）の登録と、クーポンの登録・一覧を行う。クーポンはプロジェクト全体で上限あり。
// 案内PDFの管理は設定画面に移した（2026-11-11）。
// 画面の固定文は4言語辞書（lib/ui-text.ts の ADMIN_TEXT）。
// 見た目は承認済みモック準拠。ログイン後は共通シェル（components/AdminShell）
// を使い、PC は左サイドバー固定の2カラム、スマホはアコーディオンになる。
// フィードバック文は、出店者／クーポンそれぞれのフォームの直下に出す
// （以前は画面最下部にしか出ず、実利用で「何も起きない」ように見えた）。
// 登録成功時は追加された行までスクロールして一時的にハイライトし、
// 送信中はボタンの文言も「登録中…」に変えて手応えを出す。
// 出店者一覧は100社規模でも使えるよう、検索＋先頭2社＋アコーディオンにし、
// 行タップで下のクーポン一覧をその出店者だけに絞り込めるようにした。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { QRCodeCanvas } from 'qrcode.react';
import { eventStampQrUrl } from '@/lib/app-origin';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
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
import { openHonkeLink } from '@/lib/honke-handoff-client';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../AdminNav';

interface Exhibitor {
  id: string;
  name: string;
  email: string | null;
  hasAccessCode: boolean;
  /** アカウントの種類（'shop' = 参加店 / 'advertiser' = 協賛 / 'spot' = スポット）。旧データは未設定 */
  kind?: string;
  /** 場所QR用スタンプコード（主催者コンソール表示時に遅延発行される） */
  stampCode?: string | null;
  /** チェックポイント番号（未設定は null） */
  checkpointNumber?: number | null;
  /** 有効なスタンプ認証方法 */
  stampMethods?: string[];
  /** GPSエリアチェック（追加チェック） */
  gpsCheck?: boolean;
  /** 移動速度チェック（追加チェック） */
  velocityCheck?: boolean;
  /** クーポン可（入金確認済み）。旧データは未設定 */
  couponPaid?: boolean;
}

interface Coupon {
  id: string;
  exhibitorId: string;
  exhibitorName: string;
  title: string;
  description: string;
  keywords: string[];
  active: boolean;
  issuedBy?: 'admin' | 'shop';
  paymentPending?: boolean;
  feeAmount?: number | null;
  approvalStatus?: 'approved' | 'pending' | 'rejected';
}

type CouponPostingMode = 'immediate' | 'approval' | 'paid';

interface CouponSettingsState {
  enabled: boolean;
  mode: CouponPostingMode;
}

const VIOLET = '#8B5E34';

/** クーポンオプションで増やせるプロジェクト単位の上限（LP 記載）。 */
const COUPON_OPTION_MAX_CAP = 500;
/** 出店者一覧で既定表示する件数（残りはアコーディオンに畳む）。 */
const EXHIBITOR_PREVIEW_COUNT = 2;
/** クーポンオプションの購入先（本家のスタンプラリー用決済ページ）。 */
const HONKE_COUPON_OPTION_URL = 'https://push-taro.com/stamprally-option';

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

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 800,
  margin: 0,
};

function linkBadgeStyle(linked: boolean): React.CSSProperties {
  return {
    display: 'inline-block',
    padding: '3px 12px',
    fontSize: 12,
    fontWeight: 700,
    borderRadius: 999,
    whiteSpace: 'nowrap',
    ...(linked
      ? { backgroundColor: '#D9F5E3', color: '#15803d' }
      : { backgroundColor: '#E8EAF1', color: '#5B6472' }),
  };
}

export default function EventCouponAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [exhibitors, setExhibitors] = useState<Exhibitor[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  // クーポン投稿設定（全体オンオフ・投稿方式）と、その保存・手動入金確認の状態。
  const [couponSettings, setCouponSettings] = useState<CouponSettingsState>({
    enabled: true,
    mode: 'approval',
  });
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [manualBusyId, setManualBusyId] = useState<string | null>(null);
  const [queueMessage, setQueueMessage] = useState('');
  const [couponCap, setCouponCap] = useState(100);
  const [eventName, setEventName] = useState('');
  // ポータル（特設サイト本契約）が有効なら管理場所はポータル側。
  // ナビの現在地（ポータル側 / アプリ側）の切り替えに使う。
  const [portalEnabled, setPortalEnabled] = useState(false);
  const [exhibitorName, setExhibitorName] = useState('');
  const [exhibitorEmail, setExhibitorEmail] = useState('');
  const [exhibitorAddress, setExhibitorAddress] = useState('');
  // 課金オプションが有効な契約では登録時に住所が必須になる
  // （GET /exhibitors の billingAddressRequired で出し分ける）。
  const [billingAddressRequired, setBillingAddressRequired] = useState(false);
  const [exhibitorKind, setExhibitorKind] = useState<'shop' | 'advertiser' | 'spot'>('shop');
  const [exhibitorDescription, setExhibitorDescription] = useState('');
  const [couponForm, setCouponForm] = useState({
    exhibitorId: '',
    title: '',
    description: '',
    keywords: '',
    // 取得・使用期間（'YYYY-MM-DD'、空欄は制限なし）
    claimFrom: '',
    claimUntil: '',
    useFrom: '',
    useUntil: '',
  });
  const [message, setMessage] = useState('');
  const [loadMessage, setLoadMessage] = useState('');
  const [exhibitorMessage, setExhibitorMessage] = useState('');
  // パスワードメールの送信失敗だけを伝える警告（成功文とは別に出す）。
  const [exhibitorMailWarning, setExhibitorMailWarning] = useState('');
  const [couponMessage, setCouponMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // 送信中フォーム（ボタンの文言を「登録中…」に切り替えるため）。
  const [pendingForm, setPendingForm] = useState<'exhibitor' | 'coupon' | null>(null);
  // 登録直後にスクロール＋ハイライトする行。
  const [highlight, setHighlight] = useState<{ kind: 'exhibitor' | 'coupon'; id: string } | null>(null);
  // 出店者一覧の検索文字列、アコーディオンの開閉、クーポン一覧の出店者絞り込み。
  const [exhibitorSearch, setExhibitorSearch] = useState('');
  const [exhibitorsExpanded, setExhibitorsExpanded] = useState(false);
  const [couponExhibitorFilter, setCouponExhibitorFilter] = useState<string | null>(null);

  // 追加された行が見える位置までスクロールし、しばらくハイライトする。
  useEffect(() => {
    if (!highlight) return;
    const el = document.getElementById(`admin-row-${highlight.kind}-${highlight.id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const timer = setTimeout(() => setHighlight(null), 2600);
    return () => clearTimeout(timer);
  }, [highlight]);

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

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const [exData, cpData, evData] = await Promise.all([
        callApi(`/api/events/${eventId}/exhibitors`),
        callApi(`/api/events/${eventId}/coupons`),
        callApi(`/api/events/${eventId}`),
      ]);
      setExhibitors(exData.exhibitors ?? []);
      setBillingAddressRequired(exData.billingAddressRequired === true);
      setCoupons(cpData.coupons ?? []);
      if (typeof evData.event?.couponCap === 'number') setCouponCap(evData.event.couponCap);
      if (typeof evData.event?.name === 'string') setEventName(evData.event.name);
      const settings = evData.event?.couponSettings;
      if (settings && typeof settings === 'object') {
        setCouponSettings({
          enabled: settings.enabled !== false,
          mode:
            settings.mode === 'immediate' || settings.mode === 'paid'
              ? settings.mode
              : 'approval',
        });
      }
      setPortalEnabled(evData.event?.portalEnabled === true);
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(e instanceof Error ? e.message : adminText(locale, 'loadFailed'));
    }
  }, [user, eventId, callApi, locale]);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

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

  const handleAddExhibitor = async () => {
    setBusy(true);
    setPendingForm('exhibitor');
    setExhibitorMessage('');
    setExhibitorMailWarning('');
    try {
      const isSpot = exhibitorKind === 'spot';
      const result = await callApi(`/api/events/${eventId}/exhibitors`, {
        method: 'POST',
        body: JSON.stringify(
          isSpot
            ? {
                // スポットはメール・パスワードを持たない。住所と説明は
                // 公開プロフィール（地図・特設サイト表示用）として渡す。
                name: exhibitorName,
                kind: 'spot',
                address: exhibitorAddress.trim(),
                description: exhibitorDescription.trim(),
              }
            : {
                name: exhibitorName,
                email: exhibitorEmail,
                ...(billingAddressRequired
                  ? { address: exhibitorAddress.trim() }
                  : {}),
                kind: exhibitorKind,
              },
        ),
      });
      setExhibitorName('');
      setExhibitorEmail('');
      setExhibitorAddress('');
      setExhibitorDescription('');
      setExhibitorKind('shop');
      if (isSpot) {
        setExhibitorMessage(adminText(locale, 'exhibitorAddedSpot'));
      } else if (result?.mailSent === false) {
        // 登録は成立しているがパスワードメールが送れていない。「送信しました」
        // という成功文は出さず、警告だけを出す（警告文自体が登録の成立も伝える）。
        setExhibitorMailWarning(adminText(locale, 'exhibitorAddedMailFailed'));
      } else {
        setExhibitorMessage(adminText(locale, 'exhibitorAdded'));
      }
      await loadAll();
      const newId = typeof result?.exhibitor?.id === 'string' ? result.exhibitor.id : null;
      if (newId) {
        // 新規行が検索やアコーディオンの外に隠れないよう、検索を解除して
        // 一覧を展開してからハイライトする（スクロール＆ハイライトの担保）。
        setExhibitorSearch('');
        setExhibitorsExpanded(true);
        setHighlight({ kind: 'exhibitor', id: newId });
      }
    } catch (e) {
      setExhibitorMessage(e instanceof Error ? e.message : adminText(locale, 'exhibitorAddFailed'));
    } finally {
      setBusy(false);
      setPendingForm(null);
    }
  };

  // パスワード再発行。再発行すると旧パスワードは即失効し、新パスワードが
  // 登録メールへ送られる。メール未登録の旧出店者は、その場でメールを
  // 入力してもらってから発行する（移行手段）。
  const [reissuingId, setReissuingId] = useState<string | null>(null);
  const handleReissueExhibitor = async (exhibitor: Exhibitor) => {
    if (!window.confirm(adminText(locale, 'exhibitorReissueConfirm'))) return;
    let email = exhibitor.email;
    if (!email) {
      const entered = window.prompt(adminText(locale, 'exhibitorEmailPrompt'));
      if (!entered || !entered.trim()) return;
      email = entered.trim();
    }
    setBusy(true);
    setReissuingId(exhibitor.id);
    setExhibitorMessage('');
    setExhibitorMailWarning('');
    try {
      const result = await callApi(`/api/events/${eventId}/exhibitors/${exhibitor.id}/password`, {
        method: 'POST',
        body: JSON.stringify(email !== exhibitor.email ? { email } : {}),
      });
      if (result?.mailSent === false) {
        // パスワード自体は差し替わっているが、メールが届いていない状態。
        // 送信済みの成功文は出さず、失敗が分かる警告を出す。
        setExhibitorMailWarning(adminText(locale, 'exhibitorReissueMailFailed'));
      } else {
        setExhibitorMessage(adminText(locale, 'exhibitorReissued'));
      }
      await loadAll();
    } catch (e) {
      setExhibitorMessage(
        e instanceof Error ? e.message : adminText(locale, 'exhibitorReissueFailed'),
      );
    } finally {
      setBusy(false);
      setReissuingId(null);
    }
  };

  // ─── 参加店の編集・削除 ───
  // 編集は名前・メールアドレス・種類（参加店／協賛）のみ。パスワードは
  // 変えない（メールを変えるとログイン用メールも変わる）。
  // 削除は履歴のある参加店はサーバー側で 409 になり、理由をそのまま
  // 一覧の下に赤字で出す。スポットはチェックポイント管理の対象なので
  // この画面では編集・削除のボタンを出さない。
  const [editingExhibitor, setEditingExhibitor] = useState<Exhibitor | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editKind, setEditKind] = useState<'shop' | 'advertiser'>('shop');
  const [editMessage, setEditMessage] = useState('');
  const [exhibitorListError, setExhibitorListError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleStartEditExhibitor = (exhibitor: Exhibitor) => {
    setEditingExhibitor(exhibitor);
    setEditName(exhibitor.name);
    setEditEmail(exhibitor.email ?? '');
    setEditKind(exhibitor.kind === 'advertiser' ? 'advertiser' : 'shop');
    setEditMessage('');
    setExhibitorListError('');
  };

  const handleSaveExhibitor = async () => {
    if (!editingExhibitor) return;
    setBusy(true);
    setEditMessage('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors/${editingExhibitor.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editName,
          email: editEmail,
          kind: editKind,
        }),
      });
      setEditingExhibitor(null);
      setExhibitorMessage(adminText(locale, 'exhibitorUpdated'));
      setExhibitorMailWarning('');
      await loadAll();
    } catch (e) {
      setEditMessage(
        e instanceof Error ? e.message : adminText(locale, 'exhibitorUpdateFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteExhibitor = async (exhibitor: Exhibitor) => {
    if (
      !window.confirm(
        adminText(locale, 'exhibitorDeleteConfirm', { name: exhibitor.name }),
      )
    )
      return;
    setBusy(true);
    setDeletingId(exhibitor.id);
    setExhibitorMessage('');
    setExhibitorMailWarning('');
    setExhibitorListError('');
    try {
      await callApi(`/api/events/${eventId}/exhibitors/${exhibitor.id}`, {
        method: 'DELETE',
      });
      if (editingExhibitor?.id === exhibitor.id) setEditingExhibitor(null);
      setExhibitorMessage(adminText(locale, 'exhibitorDeleted'));
      await loadAll();
    } catch (e) {
      // 409（履歴があるため削除できない等）の理由はサーバーの文言をそのまま出す。
      setExhibitorListError(
        e instanceof Error ? e.message : adminText(locale, 'exhibitorDeleteFailed'),
      );
    } finally {
      setBusy(false);
      setDeletingId(null);
    }
  };

  // ─── スタンプ認証（場所QR） ───
  // 参加店を1つ選び、その店の場所QR（表示・ダウンロード・再発行）を管理する。
  const [stampShopId, setStampShopId] = useState('');
  const [stampMessage, setStampMessage] = useState('');
  const [stampBusy, setStampBusy] = useState(false);
  const stampQrWrapRef = useRef<HTMLDivElement | null>(null);
  const shopExhibitors = exhibitors.filter((e) => e.kind !== 'advertiser');
  const stampShop =
    shopExhibitors.find((e) => e.id === stampShopId) ?? shopExhibitors[0] ?? null;

  const handleDownloadStampQr = () => {
    const canvas = stampQrWrapRef.current?.querySelector('canvas');
    if (!canvas || !stampShop) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `stamp-qr-${stampShop.id}.png`;
    a.click();
  };

  const handleReissueStampCode = async () => {
    if (!stampShop) return;
    if (!window.confirm(adminText(locale, 'stampCodeReissueConfirm'))) return;
    setStampBusy(true);
    setStampMessage('');
    try {
      const result = await callApi(
        `/api/events/${eventId}/exhibitors/${stampShop.id}/stamp-code`,
        { method: 'POST' },
      );
      if (typeof result?.stampCode === 'string') {
        setExhibitors((prev) =>
          prev.map((e) =>
            e.id === stampShop.id ? { ...e, stampCode: result.stampCode } : e,
          ),
        );
      }
      setStampMessage(adminText(locale, 'stampCodeReissued'));
    } catch (e) {
      setStampMessage(
        e instanceof Error ? e.message : adminText(locale, 'stampCodeReissueFailed'),
      );
    } finally {
      setStampBusy(false);
    }
  };

  // ─── チェックポイント設定（番号・認証方法・追加チェック） ───
  // 参加店・スポットを1つ選び、そのチェックポイント設定を編集する。
  const [cpTargetId, setCpTargetId] = useState('');
  const [cpNumber, setCpNumber] = useState('');
  const [cpMethods, setCpMethods] = useState<string[]>(['staff']);
  const [cpGpsCheck, setCpGpsCheck] = useState(false);
  const [cpVelocityCheck, setCpVelocityCheck] = useState(false);
  const [cpMessage, setCpMessage] = useState('');
  const [cpBusy, setCpBusy] = useState(false);
  // 回転QR表示リンク（対象チェックポイントごと。平文URLは発行時だけ見える）
  const [cpDisplayUrl, setCpDisplayUrl] = useState('');
  const [cpHasDisplayLink, setCpHasDisplayLink] = useState(false);
  const [cpDisplayBusy, setCpDisplayBusy] = useState(false);
  const [cpDisplayMessage, setCpDisplayMessage] = useState('');
  const cpTarget =
    shopExhibitors.find((e) => e.id === cpTargetId) ?? shopExhibitors[0] ?? null;

  // 対象が変わったら、そのチェックポイントの保存済み設定をフォームに写す。
  const cpLoadedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cpTarget) return;
    if (cpLoadedForRef.current === cpTarget.id) return;
    cpLoadedForRef.current = cpTarget.id;
    setCpNumber(
      typeof cpTarget.checkpointNumber === 'number'
        ? String(cpTarget.checkpointNumber)
        : '',
    );
    setCpMethods(
      Array.isArray(cpTarget.stampMethods) && cpTarget.stampMethods.length > 0
        ? cpTarget.stampMethods
        : cpTarget.kind === 'spot'
          ? ['placed']
          : ['staff'],
    );
    setCpGpsCheck(cpTarget.gpsCheck === true);
    setCpVelocityCheck(cpTarget.velocityCheck === true);
    setCpMessage('');
  }, [cpTarget]);

  const toggleCpMethod = (method: string) => {
    setCpMethods((prev) =>
      prev.includes(method)
        ? prev.filter((m) => m !== method)
        : [...prev, method],
    );
  };

  const handleSaveCheckpointSettings = async () => {
    if (!cpTarget) return;
    const numberText = cpNumber.trim();
    const checkpointNumber = numberText === '' ? null : Number(numberText);
    if (
      checkpointNumber !== null &&
      (!Number.isInteger(checkpointNumber) || checkpointNumber < 1)
    ) {
      setCpMessage(adminText(locale, 'checkpointNumberInvalid'));
      return;
    }
    setCpBusy(true);
    setCpMessage('');
    try {
      const result = await callApi(
        `/api/events/${eventId}/exhibitors/${cpTarget.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            checkpointNumber,
            stampMethods: cpMethods,
            gpsCheck: cpGpsCheck,
            velocityCheck: cpVelocityCheck,
          }),
        },
      );
      if (result?.exhibitor) {
        setExhibitors((prev) =>
          prev.map((e) => (e.id === cpTarget.id ? result.exhibitor : e)),
        );
        cpLoadedForRef.current = null;
      }
      setCpMessage(adminText(locale, 'checkpointSettingsSaved'));
    } catch (e) {
      setCpMessage(
        e instanceof Error
          ? e.message
          : adminText(locale, 'checkpointSettingsSaveFailed'),
      );
    } finally {
      setCpBusy(false);
    }
  };

  // 対象が変わったら、表示リンクの発行状態を取り直す。
  const cpDisplayLoadedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cpTarget || !user) return;
    if (cpDisplayLoadedForRef.current === cpTarget.id) return;
    cpDisplayLoadedForRef.current = cpTarget.id;
    setCpDisplayUrl('');
    setCpDisplayMessage('');
    setCpHasDisplayLink(false);
    void (async () => {
      try {
        const result = await callApi(
          `/api/events/${eventId}/exhibitors/${cpTarget.id}/display-token`,
        );
        setCpHasDisplayLink(result?.hasLink === true);
      } catch {
        // 状態が取れなくても、チェックポイント設定の保存は妨げない
      }
    })();
  }, [cpTarget, user, callApi, eventId]);

  const handleIssueDisplayLink = async () => {
    if (!cpTarget) return;
    setCpDisplayBusy(true);
    setCpDisplayMessage('');
    try {
      const result = await callApi(
        `/api/events/${eventId}/exhibitors/${cpTarget.id}/display-token`,
        { method: 'POST' },
      );
      if (typeof result?.url === 'string') {
        setCpDisplayUrl(result.url);
        setCpHasDisplayLink(true);
      }
      setCpDisplayMessage(adminText(locale, 'rotatingDisplayLinkIssued'));
    } catch (e) {
      setCpDisplayMessage(
        e instanceof Error
          ? e.message
          : adminText(locale, 'rotatingDisplayLinkFailed'),
      );
    } finally {
      setCpDisplayBusy(false);
    }
  };

  const handleCopyDisplayLink = async () => {
    if (!cpDisplayUrl) return;
    try {
      await navigator.clipboard.writeText(cpDisplayUrl);
      setCpDisplayMessage(adminText(locale, 'rotatingDisplayLinkCopied'));
    } catch {
      // コピーできなくても URL は表示されているので手動でコピーできる
    }
  };

  const handleCouponApproval = async (
    couponId: string,
    decision: 'approved' | 'rejected',
  ) => {
    // 却下はクーポンの削除になるため、確認を挟む。
    if (
      decision === 'rejected' &&
      !window.confirm(adminText(locale, 'couponRejectConfirm'))
    )
      return;
    setApprovalBusyId(couponId);
    setQueueMessage('');
    try {
      const result = await callApi(
        `/api/events/${eventId}/coupons/${couponId}/approval`,
        { method: 'POST', body: JSON.stringify({ decision }) },
      );
      if (result?.deleted) {
        setCoupons((current) => current.filter((c) => c.id !== couponId));
      } else if (result?.coupon) {
        setCoupons((current) =>
          current.map((c) => (c.id === couponId ? (result.coupon as Coupon) : c)),
        );
      } else {
        await loadAll();
      }
    } catch (e) {
      setQueueMessage(
        e instanceof Error ? e.message : adminText(locale, 'couponApprovalFailed'),
      );
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleSaveCouponSettings = async () => {
    setSettingsBusy(true);
    setSettingsMessage('');
    try {
      const result = await callApi(`/api/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({ couponSettings }),
      });
      const settings = result?.event?.couponSettings;
      if (settings && typeof settings === 'object') {
        setCouponSettings({
          enabled: settings.enabled !== false,
          mode:
            settings.mode === 'immediate' || settings.mode === 'paid'
              ? settings.mode
              : 'approval',
        });
      }
      setSettingsMessage(adminText(locale, 'couponSettingsSaved'));
      // 方式の変更で公開状態が再計算されるため、一覧を読み直す。
      await loadAll();
    } catch (e) {
      setSettingsMessage(
        e instanceof Error ? e.message : adminText(locale, 'couponSettingsSaveFailed'),
      );
    } finally {
      setSettingsBusy(false);
    }
  };

  // 手動の入金確認: 発行手数料の支払い待ちがあれば手動入金として記録し、
  // あわせてクーポン可（入金確認済み）を立てる。承認は別操作のまま。
  const handleManualPay = async (coupon: Coupon) => {
    if (!window.confirm(adminText(locale, 'couponManualPayConfirm'))) return;
    setManualBusyId(coupon.id);
    setQueueMessage('');
    try {
      if (coupon.paymentPending && coupon.feeAmount) {
        const result = await callApi(
          `/api/events/${eventId}/shop-billings/${coupon.exhibitorId}/manual-payments`,
          {
            method: 'POST',
            body: JSON.stringify({
              kind: 'coupon-issue',
              amount: coupon.feeAmount,
              paidDate: new Date(Date.now() + 9 * 3600 * 1000)
                .toISOString()
                .slice(0, 10),
              note: null,
              targetId: coupon.id,
            }),
          },
        );
        if (result?.applied === false) {
          throw new Error(adminText(locale, 'couponManualPayFailed'));
        }
      }
      await callApi(
        `/api/events/${eventId}/exhibitors/${coupon.exhibitorId}/coupon-paid`,
        { method: 'POST', body: JSON.stringify({ paid: true }) },
      );
      setQueueMessage(adminText(locale, 'couponManualPayDone'));
      await loadAll();
    } catch (e) {
      setQueueMessage(
        e instanceof Error ? e.message : adminText(locale, 'couponManualPayFailed'),
      );
    } finally {
      setManualBusyId(null);
    }
  };

  const handleAddCoupon = async () => {
    setBusy(true);
    setPendingForm('coupon');
    setCouponMessage('');
    try {
      const result = await callApi(`/api/events/${eventId}/coupons`, {
        method: 'POST',
        body: JSON.stringify({
          exhibitorId: couponForm.exhibitorId,
          title: couponForm.title,
          description: couponForm.description || undefined,
          keywords: couponForm.keywords
            .split(/[,、]/)
            .map((k) => k.trim())
            .filter(Boolean),
          claimFrom: couponForm.claimFrom || undefined,
          claimUntil: couponForm.claimUntil || undefined,
          useFrom: couponForm.useFrom || undefined,
          useUntil: couponForm.useUntil || undefined,
        }),
      });
      setCouponForm({
        ...couponForm,
        title: '',
        description: '',
        keywords: '',
        claimFrom: '',
        claimUntil: '',
        useFrom: '',
        useUntil: '',
      });
      setCouponMessage(adminText(locale, 'couponAdded'));
      // 別出店者で絞り込み中だと新規行が見えないため、絞り込みを外してから表示する。
      setCouponExhibitorFilter(null);
      await loadAll();
      const newId = typeof result?.coupon?.id === 'string' ? result.coupon.id : null;
      if (newId) setHighlight({ kind: 'coupon', id: newId });
    } catch (e) {
      setCouponMessage(e instanceof Error ? e.message : adminText(locale, 'couponAddFailed'));
    } finally {
      setBusy(false);
      setPendingForm(null);
    }
  };

  // 出店者行のタップで、その出店者のクーポンだけに絞り込む（同じ行をもう一度
  // タップすると解除）。絞り込んだらクーポン一覧の先頭までスクロールする。
  const handleSelectExhibitor = (exhibitor: Exhibitor) => {
    const selecting = couponExhibitorFilter !== exhibitor.id;
    setCouponExhibitorFilter(selecting ? exhibitor.id : null);
    if (selecting) {
      document
        .getElementById('admin-coupons-section')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // 出店者一覧の表示対象。検索中は一致したものをすべて出し、未検索時は
  // 先頭 EXHIBITOR_PREVIEW_COUNT 社だけを既定表示（残りはアコーディオン）。
  const exhibitorQuery = exhibitorSearch.trim().toLowerCase();
  const matchedExhibitors = exhibitorQuery
    ? exhibitors.filter(
        (exhibitor) =>
          exhibitor.name.toLowerCase().includes(exhibitorQuery) ||
          (exhibitor.email ?? '').toLowerCase().includes(exhibitorQuery),
      )
    : exhibitors;
  const visibleExhibitors =
    exhibitorQuery || exhibitorsExpanded
      ? matchedExhibitors
      : matchedExhibitors.slice(0, EXHIBITOR_PREVIEW_COUNT);
  const hiddenExhibitorCount = matchedExhibitors.length - EXHIBITOR_PREVIEW_COUNT;
  // クーポン一覧の絞り込み対象。対象の出店者がもう存在しない場合は絞らない。
  const filterExhibitor = couponExhibitorFilter
    ? (exhibitors.find((exhibitor) => exhibitor.id === couponExhibitorFilter) ?? null)
    : null;
  const visibleCoupons = filterExhibitor
    ? coupons.filter((coupon) => coupon.exhibitorId === filterExhibitor.id)
    : coupons;

  // 承認キュー（参加店発行の承認待ち）と、未入金の判定。
  // 未入金 = 方式「課金」でクーポン可でない参加店の発行クーポン。
  const exhibitorById = new Map(exhibitors.map((e) => [e.id, e]));
  const isUnpaidShopCoupon = (coupon: Coupon) =>
    couponSettings.mode === 'paid' &&
    coupon.issuedBy === 'shop' &&
    exhibitorById.get(coupon.exhibitorId)?.couponPaid !== true;
  const isApproveBlocked = (coupon: Coupon) =>
    coupon.paymentPending === true || isUnpaidShopCoupon(coupon);
  const pendingCoupons = coupons.filter(
    (coupon) =>
      coupon.issuedBy === 'shop' && coupon.approvalStatus === 'pending',
  );

  const couponBadge = (label: string, backgroundColor: string, color: string) => (
    <span
      style={{
        display: 'inline-block',
        padding: '3px 12px',
        fontSize: 12,
        fontWeight: 700,
        borderRadius: 999,
        backgroundColor,
        color,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </span>
  );

  // 参加店発行クーポンのバッジと操作（承認・却下・手動入金確認）。
  // 承認キューと一覧の両方で使う。
  const renderShopCouponActions = (coupon: Coupon) => {
    const unpaid = isUnpaidShopCoupon(coupon);
    const approveBlocked = isApproveBlocked(coupon);
    return (
      <div
        style={{
          display: 'flex',
          gap: 8,
          marginTop: 10,
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        {coupon.approvalStatus === 'pending' &&
          couponBadge(
            adminText(locale, 'couponApprovalPendingBadge'),
            '#FEF3C7',
            '#92400E',
          )}
        {coupon.approvalStatus === 'rejected' &&
          couponBadge(
            adminText(locale, 'couponApprovalRejectedBadge'),
            '#FEE2E2',
            '#B91C1C',
          )}
        {coupon.paymentPending &&
          couponBadge(
            adminText(locale, 'couponApprovalPaymentBadge'),
            '#E8EAF1',
            '#5B6472',
          )}
        {unpaid &&
          couponBadge(adminText(locale, 'couponUnpaidBadge'), '#FEE2E2', '#B91C1C')}
        {(unpaid || coupon.paymentPending) && (
          <button
            type="button"
            onClick={() => void handleManualPay(coupon)}
            disabled={manualBusyId === coupon.id}
            style={{
              padding: '6px 16px',
              fontSize: 12.5,
              fontWeight: 700,
              borderRadius: 999,
              border: '1px solid #E8DCC4',
              backgroundColor: '#ffffff',
              color: VIOLET,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              opacity: manualBusyId === coupon.id ? 0.6 : 1,
            }}
          >
            {manualBusyId === coupon.id && <ButtonSpinner />}
            {adminText(locale, 'couponManualPayButton')}
          </button>
        )}
        {coupon.approvalStatus === 'pending' && (
          <>
            <button
              type="button"
              onClick={() => void handleCouponApproval(coupon.id, 'approved')}
              disabled={approvalBusyId === coupon.id || approveBlocked}
              style={{
                padding: '6px 16px',
                fontSize: 12.5,
                fontWeight: 700,
                borderRadius: 999,
                border: 'none',
                backgroundColor: '#16A34A',
                color: '#ffffff',
                cursor: approveBlocked ? 'not-allowed' : 'pointer',
                whiteSpace: 'nowrap',
                opacity: approveBlocked ? 0.45 : 1,
              }}
            >
              {adminText(locale, 'couponApprovalApproveButton')}
            </button>
            <button
              type="button"
              onClick={() => void handleCouponApproval(coupon.id, 'rejected')}
              disabled={approvalBusyId === coupon.id}
              style={{
                padding: '6px 16px',
                fontSize: 12.5,
                fontWeight: 700,
                borderRadius: 999,
                border: '1px solid #FCA5A5',
                backgroundColor: '#ffffff',
                color: '#B91C1C',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {adminText(locale, 'couponApprovalRejectButton')}
            </button>
          </>
        )}
      </div>
    );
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
        </section>
      </main>
    );
  }

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={<AdminNav eventId={eventId} eventName={eventName} current={portalEnabled ? 'coupons-portal' : 'coupons'} locale={locale} />}
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'couponsPageTitle')}</h1>
      <CapWarningBanner locale={locale} />
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
      <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
        <a
          href={`/event-admin/${eventId}/coupons/print`}
          target="_blank"
          rel="noreferrer"
          style={{
            padding: '10px 18px',
            fontWeight: 700,
            fontSize: 13.5,
            border: '1px solid #E8DCC4',
            borderRadius: 12,
            backgroundColor: '#ffffff',
            color: VIOLET,
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          {adminText(locale, 'downloadListButton')}
        </a>
      </div>

      <section style={{ marginTop: 22 }}>
        <h2 style={sectionTitleStyle}>
          {adminText(locale, 'exhibitorsTitle', { count: String(exhibitors.length) })}
        </h2>
        {exhibitors.length > 0 && (
          <>
            <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
              {adminText(locale, 'exhibitorFilterHint')}
            </p>
            <input
              style={{ ...inputStyle, marginTop: 10 }}
              type="search"
              value={exhibitorSearch}
              onChange={(e) => setExhibitorSearch(e.target.value)}
              placeholder={adminText(locale, 'exhibitorSearchPlaceholder')}
              aria-label={adminText(locale, 'exhibitorSearchPlaceholder')}
            />
            <div style={{ ...cardStyle, padding: '4px 20px', marginTop: 12 }}>
              {visibleExhibitors.map((exhibitor, i) => (
                <div
                  key={exhibitor.id}
                  id={`admin-row-exhibitor-${exhibitor.id}`}
                  onClick={() => handleSelectExhibitor(exhibitor)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 14,
                    padding: '11px 0',
                    cursor: 'pointer',
                    borderBottom: i < visibleExhibitors.length - 1 ? '1px solid #EFE6D0' : 'none',
                    transition: 'background-color 0.5s ease',
                    ...(couponExhibitorFilter === exhibitor.id
                      ? {
                          backgroundColor: '#FBF6EA',
                          borderRadius: 8,
                          padding: '11px 10px',
                          margin: '0 -10px',
                        }
                      : null),
                    ...(highlight?.kind === 'exhibitor' && highlight.id === exhibitor.id
                      ? {
                          backgroundColor: '#FBF6EA',
                          borderRadius: 8,
                          padding: '11px 10px',
                          margin: '0 -10px',
                        }
                      : null),
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span style={{ fontWeight: 600, display: 'block' }}>
                      {exhibitor.name}
                      {exhibitor.kind === 'advertiser' && (
                        <span
                          style={{
                            display: 'inline-block',
                            marginLeft: 8,
                            padding: '2px 10px',
                            fontSize: 11.5,
                            fontWeight: 700,
                            borderRadius: 999,
                            backgroundColor: '#EDE9FE',
                            color: '#6d28d9',
                            verticalAlign: 'middle',
                          }}
                        >
                          {adminText(locale, 'adsKindSponsor')}
                        </span>
                      )}
                      {exhibitor.kind === 'spot' && (
                        <span
                          style={{
                            display: 'inline-block',
                            marginLeft: 8,
                            padding: '2px 10px',
                            fontSize: 11.5,
                            fontWeight: 700,
                            borderRadius: 999,
                            backgroundColor: '#FEF3C7',
                            color: '#92400e',
                            verticalAlign: 'middle',
                          }}
                        >
                          {adminText(locale, 'spotBadge')}
                        </span>
                      )}
                      {typeof exhibitor.checkpointNumber === 'number' && (
                        <span
                          style={{
                            display: 'inline-block',
                            marginLeft: 8,
                            padding: '2px 10px',
                            fontSize: 11.5,
                            fontWeight: 700,
                            borderRadius: 999,
                            backgroundColor: '#E0F2FE',
                            color: '#0369a1',
                            verticalAlign: 'middle',
                          }}
                        >
                          {exhibitor.checkpointNumber}
                        </span>
                      )}
                    </span>
                    <span
                      style={{
                        display: 'block',
                        fontSize: 12,
                        color: '#64748b',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {exhibitor.email ?? ''}
                    </span>
                  </span>
                  {/* スポットはログインを持たないため、パスワードの状態も
                      再発行も出さない */}
                  {exhibitor.kind !== 'spot' && (
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        flexShrink: 0,
                      }}
                    >
                      <span style={linkBadgeStyle(exhibitor.hasAccessCode)}>
                        {exhibitor.hasAccessCode
                          ? adminText(locale, 'exhibitorHasPassword')
                          : adminText(locale, 'exhibitorNoPassword')}
                      </span>
                      <button
                        onClick={(e) => {
                          // 行タップの絞り込みに伝播させない（従来どおり再発行だけを行う）。
                          e.stopPropagation();
                          void handleReissueExhibitor(exhibitor);
                        }}
                        disabled={busy}
                        style={{
                          padding: '5px 12px',
                          fontSize: 12.5,
                          fontWeight: 600,
                          borderRadius: 999,
                          border: '1px solid #E8DCC4',
                          backgroundColor: '#ffffff',
                          color: VIOLET,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          opacity: busy ? 0.6 : 1,
                        }}
                      >
                        {reissuingId === exhibitor.id && <ButtonSpinner />}
                        {adminText(locale, 'exhibitorReissueButton')}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStartEditExhibitor(exhibitor);
                        }}
                        disabled={busy}
                        style={{
                          padding: '5px 12px',
                          fontSize: 12.5,
                          fontWeight: 600,
                          borderRadius: 999,
                          border: '1px solid #E8DCC4',
                          backgroundColor: '#ffffff',
                          color: VIOLET,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          opacity: busy ? 0.6 : 1,
                        }}
                      >
                        {adminText(locale, 'editButton')}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteExhibitor(exhibitor);
                        }}
                        disabled={busy}
                        style={{
                          padding: '5px 12px',
                          fontSize: 12.5,
                          fontWeight: 600,
                          borderRadius: 999,
                          border: '1px solid #F3C2C2',
                          backgroundColor: '#ffffff',
                          color: '#b91c1c',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          opacity: busy ? 0.6 : 1,
                        }}
                      >
                        {deletingId === exhibitor.id && <ButtonSpinner />}
                        {adminText(locale, 'deleteButton')}
                      </button>
                    </span>
                  )}
                </div>
              ))}
              {matchedExhibitors.length === 0 && (
                <p style={{ fontSize: 13, color: '#64748b', padding: '12px 0', margin: 0 }}>
                  {adminText(locale, 'exhibitorSearchNoMatch')}
                </p>
              )}
              {!exhibitorQuery && matchedExhibitors.length > EXHIBITOR_PREVIEW_COUNT && (
                <button
                  type="button"
                  onClick={() => setExhibitorsExpanded((v) => !v)}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '11px 0',
                    background: 'none',
                    border: 'none',
                    borderTop: '1px solid #EFE6D0',
                    color: VIOLET,
                    fontSize: 13.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {exhibitorsExpanded
                    ? adminText(locale, 'exhibitorShowLess')
                    : adminText(locale, 'exhibitorShowMore', {
                        count: String(hiddenExhibitorCount),
                      })}
                </button>
              )}
            </div>
          </>
        )}
        {exhibitorListError && (
          <p style={adminErrorTextStyle}>{exhibitorListError}</p>
        )}
        {editingExhibitor && (
          <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
            <h3 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 16px' }}>
              {adminText(locale, 'exhibitorEditTitle', {
                name: editingExhibitor.name,
              })}
            </h3>
            <label style={labelStyle}>
              {adminText(locale, 'exhibitorNameLabel')}
              <input
                style={inputStyle}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
            </label>
            <label style={labelStyle}>
              {adminText(locale, 'exhibitorEmailLabel')}
              <input
                style={inputStyle}
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
              />
            </label>
            <p style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
              {adminText(locale, 'exhibitorEditEmailNote')}
            </p>
            <div style={{ marginBottom: 12 }}>
              <p style={{ fontSize: 13, fontWeight: 600, margin: '0 0 8px' }}>
                {adminText(locale, 'exhibitorKindLabel')}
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
                  name="exhibitor-edit-kind"
                  checked={editKind === 'shop'}
                  onChange={() => setEditKind('shop')}
                  style={{ width: 17, height: 17 }}
                />
                {adminText(locale, 'exhibitorKindShop')}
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
                  name="exhibitor-edit-kind"
                  checked={editKind === 'advertiser'}
                  onChange={() => setEditKind('advertiser')}
                  style={{ width: 17, height: 17 }}
                />
                {adminText(locale, 'exhibitorKindAdvertiser')}
              </label>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                onClick={handleSaveExhibitor}
                disabled={busy || !editName.trim() || !editEmail.trim()}
                style={primaryButtonStyle}
              >
                <span style={adminButtonContentStyle}>
                  {busy && <ButtonSpinner />}
                  {adminText(locale, 'saveButton')}
                </span>
              </button>
              <button
                onClick={() => setEditingExhibitor(null)}
                disabled={busy}
                style={{
                  padding: '12px 22px',
                  fontWeight: 700,
                  fontSize: 15,
                  backgroundColor: '#ffffff',
                  color: VIOLET,
                  border: '1px solid #E8DCC4',
                  borderRadius: 12,
                  cursor: 'pointer',
                }}
              >
                {adminText(locale, 'cancelButton')}
              </button>
            </div>
            {editMessage && <p style={adminErrorTextStyle}>{editMessage}</p>}
          </div>
        )}
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <label style={labelStyle}>
            {adminText(locale, 'exhibitorNameLabel')}
            <input style={inputStyle} value={exhibitorName} onChange={(e) => setExhibitorName(e.target.value)} />
          </label>
          {exhibitorKind !== 'spot' && (
            <label style={labelStyle}>
              {adminText(locale, 'exhibitorEmailLabel')}
              <input style={inputStyle} type="email" value={exhibitorEmail} onChange={(e) => setExhibitorEmail(e.target.value)} />
            </label>
          )}
          {exhibitorKind === 'spot' && (
            <>
              <label style={labelStyle}>
                {adminText(locale, 'exhibitorSpotAddressLabel')}
                <input style={inputStyle} value={exhibitorAddress} onChange={(e) => setExhibitorAddress(e.target.value)} />
              </label>
              <label style={labelStyle}>
                {adminText(locale, 'exhibitorDescriptionLabel')}
                <input style={inputStyle} value={exhibitorDescription} onChange={(e) => setExhibitorDescription(e.target.value)} />
              </label>
            </>
          )}
          {exhibitorKind !== 'spot' && billingAddressRequired && (
            <>
              <label style={labelStyle}>
                {adminText(locale, 'exhibitorAddressLabel')}
                <input style={inputStyle} value={exhibitorAddress} onChange={(e) => setExhibitorAddress(e.target.value)} />
              </label>
              <p style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
                {adminText(locale, 'exhibitorAddressNote')}
              </p>
            </>
          )}
          <div style={{ marginBottom: 12 }}>
            <p style={{ fontSize: 13, fontWeight: 600, margin: '0 0 8px' }}>
              {adminText(locale, 'exhibitorKindLabel')}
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
                name="exhibitor-kind"
                checked={exhibitorKind === 'shop'}
                onChange={() => setExhibitorKind('shop')}
                style={{ width: 17, height: 17 }}
              />
              {adminText(locale, 'exhibitorKindShop')}
            </label>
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
                name="exhibitor-kind"
                checked={exhibitorKind === 'advertiser'}
                onChange={() => setExhibitorKind('advertiser')}
                style={{ width: 17, height: 17 }}
              />
              {adminText(locale, 'exhibitorKindAdvertiser')}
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
                name="exhibitor-kind"
                checked={exhibitorKind === 'spot'}
                onChange={() => setExhibitorKind('spot')}
                style={{ width: 17, height: 17 }}
              />
              {adminText(locale, 'exhibitorKindSpot')}
            </label>
          </div>
          <p style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
            {exhibitorKind === 'spot'
              ? adminText(locale, 'exhibitorSpotNote')
              : adminText(locale, 'exhibitorEmailNote')}
          </p>
          <button onClick={handleAddExhibitor} disabled={busy || !exhibitorName.trim() || (exhibitorKind !== 'spot' && (!exhibitorEmail.trim() || (billingAddressRequired && !exhibitorAddress.trim())))} style={primaryButtonStyle}>
            <span style={adminButtonContentStyle}>
              {pendingForm === 'exhibitor' && <ButtonSpinner />}
              {pendingForm === 'exhibitor'
                ? adminText(locale, 'addingLabel')
                : adminText(locale, 'addExhibitorButton')}
            </span>
          </button>
          {exhibitorMessage && <p style={adminFeedbackStyle}>{exhibitorMessage}</p>}
          {exhibitorMailWarning && <p style={adminErrorTextStyle}>{exhibitorMailWarning}</p>}
        </div>
      </section>

      {shopExhibitors.length > 0 && (
        <section style={{ marginTop: 30 }}>
          <h2 style={sectionTitleStyle}>{adminText(locale, 'stampAuthTitle')}</h2>
          <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
            {adminText(locale, 'stampAuthNote')}
          </p>
          <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
            <label style={labelStyle}>
              {adminText(locale, 'stampAuthShopLabel')}
              <select
                style={inputStyle}
                value={stampShop?.id ?? ''}
                onChange={(e) => setStampShopId(e.target.value)}
              >
                {shopExhibitors.map((exhibitor) => (
                  <option key={exhibitor.id} value={exhibitor.id}>
                    {exhibitor.name}
                  </option>
                ))}
              </select>
            </label>
            {stampShop && (
              <>
                <h3 style={{ fontSize: 15, fontWeight: 800, margin: '18px 0 0' }}>
                  {adminText(locale, 'stampQrHeading')}
                </h3>
                {stampShop.stampCode ? (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        marginTop: 12,
                      }}
                    >
                      <div ref={stampQrWrapRef} style={{ display: 'inline-block', lineHeight: 0 }}>
                        <QRCodeCanvas
                          value={eventStampQrUrl(eventId, stampShop.stampCode)}
                          size={1024}
                          level="M"
                          marginSize={4}
                          style={{ width: 200, height: 200 }}
                        />
                      </div>
                      <p
                        style={{
                          fontSize: 12.5,
                          color: '#334155',
                          margin: '12px 0 0',
                          wordBreak: 'break-all',
                          textAlign: 'center',
                        }}
                      >
                        {eventStampQrUrl(eventId, stampShop.stampCode)}
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                      <button
                        type="button"
                        onClick={handleDownloadStampQr}
                        style={{
                          padding: '9px 16px',
                          fontSize: 13.5,
                          fontWeight: 700,
                          borderRadius: 12,
                          border: '1px solid #E8DCC4',
                          backgroundColor: '#ffffff',
                          color: VIOLET,
                          cursor: 'pointer',
                        }}
                      >
                        {adminText(locale, 'stampQrDownloadButton')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReissueStampCode()}
                        disabled={stampBusy}
                        style={{
                          padding: '9px 16px',
                          fontSize: 13.5,
                          fontWeight: 700,
                          borderRadius: 12,
                          border: '1px solid #E8DCC4',
                          backgroundColor: '#ffffff',
                          color: VIOLET,
                          cursor: 'pointer',
                          opacity: stampBusy ? 0.6 : 1,
                        }}
                      >
                        {adminText(locale, 'stampCodeReissueButton')}
                      </button>
                    </div>
                  </>
                ) : (
                  <p style={{ fontSize: 13, color: '#64748b', marginTop: 10 }}>
                    {adminText(locale, 'stampQrNotIssued')}
                  </p>
                )}
                {stampMessage && <p style={adminFeedbackStyle}>{stampMessage}</p>}
              </>
            )}
          </div>
        </section>
      )}

      {shopExhibitors.length > 0 && (
        <section style={{ marginTop: 30 }}>
          <h2 style={sectionTitleStyle}>{adminText(locale, 'checkpointSettingsTitle')}</h2>
          <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
            {adminText(locale, 'checkpointSettingsNote')}
          </p>
          <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
            <label style={labelStyle}>
              {adminText(locale, 'checkpointSelectLabel')}
              <select
                style={inputStyle}
                value={cpTarget?.id ?? ''}
                onChange={(e) => setCpTargetId(e.target.value)}
              >
                {shopExhibitors.map((exhibitor) => (
                  <option key={exhibitor.id} value={exhibitor.id}>
                    {exhibitor.name}
                  </option>
                ))}
              </select>
            </label>
            {cpTarget && (
              <>
                <label style={labelStyle}>
                  {adminText(locale, 'checkpointNumberLabel')}
                  <input
                    style={inputStyle}
                    type="number"
                    min={1}
                    step={1}
                    value={cpNumber}
                    placeholder={adminText(locale, 'checkpointNumberPlaceholder')}
                    onChange={(e) => setCpNumber(e.target.value)}
                  />
                </label>
                <fieldset style={{ border: 'none', padding: 0, margin: '4px 0 0' }}>
                  <legend style={{ fontSize: 13, fontWeight: 600, padding: 0 }}>
                    {adminText(locale, 'stampMethodsLabel')}
                  </legend>
                  {(
                    [
                      ['staff', 'stampMethodStaff'],
                      ['placed', 'stampMethodPlaced'],
                      ['rotating', 'stampMethodRotating'],
                    ] as const
                  ).map(([method, labelKey]) => (
                    <label
                      key={method}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 14,
                        fontWeight: 600,
                        marginTop: 10,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={cpMethods.includes(method)}
                        onChange={() => toggleCpMethod(method)}
                        style={{ width: 17, height: 17 }}
                      />
                      {adminText(locale, labelKey)}
                    </label>
                  ))}
                </fieldset>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 14,
                    fontWeight: 600,
                    marginTop: 16,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={cpGpsCheck}
                    onChange={(e) => setCpGpsCheck(e.target.checked)}
                    style={{ width: 17, height: 17 }}
                  />
                  {adminText(locale, 'gpsCheckLabel')}
                </label>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 14,
                    fontWeight: 600,
                    marginTop: 10,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={cpVelocityCheck}
                    onChange={(e) => setCpVelocityCheck(e.target.checked)}
                    style={{ width: 17, height: 17 }}
                  />
                  {adminText(locale, 'velocityCheckLabel')}
                </label>
                <button
                  type="button"
                  onClick={() => void handleSaveCheckpointSettings()}
                  disabled={cpBusy}
                  style={{ ...primaryButtonStyle, marginTop: 20 }}
                >
                  <span style={adminButtonContentStyle}>
                    {cpBusy && <ButtonSpinner />}
                    {adminText(locale, 'checkpointSettingsSaveButton')}
                  </span>
                </button>
                {cpMessage && <p style={adminFeedbackStyle}>{cpMessage}</p>}
                {cpMethods.includes('rotating') && (
                  <div
                    style={{
                      marginTop: 24,
                      borderTop: '1px solid #e2e8f0',
                      paddingTop: 18,
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {adminText(locale, 'rotatingDisplayLinkLabel')}
                    </div>
                    <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
                      {adminText(locale, 'rotatingDisplayLinkNote')}
                    </p>
                    {cpDisplayUrl && (
                      <div
                        style={{
                          display: 'flex',
                          gap: 8,
                          marginTop: 10,
                          alignItems: 'center',
                        }}
                      >
                        <input
                          style={{ ...inputStyle, flex: 1, marginTop: 0 }}
                          readOnly
                          value={cpDisplayUrl}
                          onFocus={(e) => e.target.select()}
                        />
                        <button
                          type="button"
                          onClick={() => void handleCopyDisplayLink()}
                          style={{
                            padding: '9px 14px',
                            borderRadius: 8,
                            border: '1px solid #cbd5e1',
                            backgroundColor: '#ffffff',
                            fontSize: 13,
                            fontWeight: 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {adminText(locale, 'rotatingDisplayLinkCopy')}
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleIssueDisplayLink()}
                      disabled={cpDisplayBusy}
                      style={{ ...primaryButtonStyle, marginTop: 12 }}
                    >
                      <span style={adminButtonContentStyle}>
                        {cpDisplayBusy && <ButtonSpinner />}
                        {adminText(
                          locale,
                          cpHasDisplayLink
                            ? 'rotatingDisplayLinkReissue'
                            : 'rotatingDisplayLinkIssue',
                        )}
                      </span>
                    </button>
                    {cpDisplayMessage && (
                      <p style={adminFeedbackStyle}>{cpDisplayMessage}</p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      <section id="admin-coupons-section" style={{ marginTop: 30 }}>
        <h2 style={sectionTitleStyle}>
          {adminText(locale, 'couponsCountTitle', { count: String(coupons.length), cap: String(couponCap) })}
        </h2>
        <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 5 }}>
          {adminText(locale, 'capNote')}
        </p>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>
            {adminText(locale, 'couponSettingsTitle')}
          </div>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 14,
              fontWeight: 600,
              cursor: 'pointer',
              marginTop: 14,
            }}
          >
            <input
              type="checkbox"
              checked={couponSettings.enabled}
              onChange={(e) =>
                setCouponSettings((current) => ({
                  ...current,
                  enabled: e.target.checked,
                }))
              }
              style={{ width: 17, height: 17 }}
            />
            {adminText(locale, 'couponSettingsEnabledLabel')}
          </label>
          <div style={{ marginTop: 14 }}>
            <p style={{ fontSize: 13, fontWeight: 600, margin: '0 0 8px' }}>
              {adminText(locale, 'couponSettingsModeLabel')}
            </p>
            {(
              [
                {
                  mode: 'immediate' as CouponPostingMode,
                  labelKey: 'couponSettingsModeImmediate' as const,
                  noteKey: 'couponSettingsModeImmediateNote' as const,
                },
                {
                  mode: 'approval' as CouponPostingMode,
                  labelKey: 'couponSettingsModeApproval' as const,
                  noteKey: 'couponSettingsModeApprovalNote' as const,
                },
                {
                  mode: 'paid' as CouponPostingMode,
                  labelKey: 'couponSettingsModePaid' as const,
                  noteKey: 'couponSettingsModePaidNote' as const,
                },
              ]
            ).map((option) => (
              <label
                key={option.mode}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  fontSize: 14,
                  cursor: couponSettings.enabled ? 'pointer' : 'not-allowed',
                  marginBottom: 10,
                  opacity: couponSettings.enabled ? 1 : 0.5,
                }}
              >
                <input
                  type="radio"
                  name="coupon-posting-mode"
                  checked={couponSettings.mode === option.mode}
                  disabled={!couponSettings.enabled}
                  onChange={() =>
                    setCouponSettings((current) => ({
                      ...current,
                      mode: option.mode,
                    }))
                  }
                  style={{ width: 17, height: 17, marginTop: 2 }}
                />
                <span>
                  <span style={{ fontWeight: 600 }}>
                    {adminText(locale, option.labelKey)}
                  </span>
                  <span
                    style={{
                      display: 'block',
                      fontSize: 12.5,
                      color: '#64748b',
                      marginTop: 2,
                    }}
                  >
                    {adminText(locale, option.noteKey)}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void handleSaveCouponSettings()}
            disabled={settingsBusy}
            style={{ ...primaryButtonStyle, marginTop: 6 }}
          >
            <span style={adminButtonContentStyle}>
              {settingsBusy && <ButtonSpinner />}
              {adminText(locale, 'saveButton')}
            </span>
          </button>
          {settingsMessage && <p style={adminFeedbackStyle}>{settingsMessage}</p>}
        </div>
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>
            {adminText(locale, 'couponQueueTitle', {
              count: String(pendingCoupons.length),
            })}
          </div>
          {queueMessage && <p style={adminFeedbackStyle}>{queueMessage}</p>}
          {pendingCoupons.length === 0 ? (
            <p style={{ fontSize: 13, color: '#64748b', marginTop: 10 }}>
              {adminText(locale, 'couponQueueEmpty')}
            </p>
          ) : (
            pendingCoupons.map((coupon) => (
              <div
                key={coupon.id}
                style={{
                  borderTop: '1px solid #EFE6D0',
                  paddingTop: 12,
                  marginTop: 12,
                  ...(isUnpaidShopCoupon(coupon)
                    ? { opacity: 0.55, filter: 'grayscale(0.6)' }
                    : null),
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 14.5 }}>{coupon.title}</div>
                <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>
                  {coupon.exhibitorName}
                </div>
                {coupon.description && (
                  <p style={{ fontSize: 13, marginTop: 2 }}>{coupon.description}</p>
                )}
                {renderShopCouponActions(coupon)}
              </div>
            ))
          )}
        </div>
        <div
          style={{
            ...cardStyle,
            marginTop: 12,
            padding: 24,
            backgroundColor: '#FBF6EA',
            border: '1px solid #E7D3AC',
          }}
        >
          <div style={{ fontWeight: 800, fontSize: 15, color: '#74471F' }}>
            {adminText(locale, 'couponOptionTitle')}
          </div>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
            {adminText(locale, 'couponOptionBody', { cap: String(couponCap) })}
          </p>
          {couponCap >= COUPON_OPTION_MAX_CAP ? (
            <p style={{ fontSize: 13, fontWeight: 600, color: '#b45309', marginTop: 8 }}>
              {adminText(locale, 'couponOptionMaxNote')}
            </p>
          ) : (
            <button
              type="button"
              onClick={() =>
                void openHonkeLink({
                  purpose: 'coupon-option',
                  eventId,
                  fallbackUrl: `${HONKE_COUPON_OPTION_URL}?eventId=${eventId}`,
                })
              }
              style={{
                ...primaryButtonStyle,
                marginTop: 10,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {adminText(locale, 'couponOptionButton')}
            </button>
          )}
        </div>
        {filterExhibitor && (
          <div
            style={{
              ...cardStyle,
              marginTop: 12,
              padding: '12px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              backgroundColor: '#FBF6EA',
              border: '1px solid #E7D3AC',
            }}
          >
            <span style={{ fontSize: 13.5, fontWeight: 600, color: '#74471F' }}>
              {adminText(locale, 'couponFilterLabel', {
                name: filterExhibitor.name,
                count: String(visibleCoupons.length),
              })}
            </span>
            <button
              type="button"
              onClick={() => setCouponExhibitorFilter(null)}
              style={{
                padding: '5px 12px',
                fontSize: 12.5,
                fontWeight: 600,
                borderRadius: 999,
                border: '1px solid #E8DCC4',
                backgroundColor: '#ffffff',
                color: VIOLET,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {adminText(locale, 'couponFilterClear')}
            </button>
          </div>
        )}
        {filterExhibitor && visibleCoupons.length === 0 && (
          <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
            {adminText(locale, 'couponsFilteredEmpty')}
          </p>
        )}
        {visibleCoupons.map((coupon) => (
          <article
            key={coupon.id}
            id={`admin-row-coupon-${coupon.id}`}
            style={{
              ...cardStyle,
              padding: '18px 20px',
              marginTop: 12,
              transition: 'background-color 0.5s ease, border-color 0.5s ease',
              ...(highlight?.kind === 'coupon' && highlight.id === coupon.id
                ? { backgroundColor: '#FBF6EA', borderColor: VIOLET }
                : null),
              // 未入金（方式「課金」でクーポン可でない参加店発行）は
              // グレーアウトして、入金確認が要ることを見た目でも示す。
              ...(isUnpaidShopCoupon(coupon)
                ? { opacity: 0.55, filter: 'grayscale(0.6)' }
                : null),
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{coupon.title}</div>
              {!coupon.active && (
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 999,
                    backgroundColor: '#E8EAF1',
                    color: '#5B6472',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {adminText(locale, 'badgeInactive')}
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
              {coupon.exhibitorName}
              {coupon.keywords.length > 0 &&
                adminText(locale, 'keywordsSuffix', { keywords: coupon.keywords.join('、') })}
            </div>
            {coupon.description && <p style={{ fontSize: 13, marginTop: 2 }}>{coupon.description}</p>}
            {coupon.issuedBy === 'shop' && renderShopCouponActions(coupon)}
          </article>
        ))}
        <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
          <label style={labelStyle}>
            {adminText(locale, 'exhibitorSelectLabel')}
            <select
              style={inputStyle}
              value={couponForm.exhibitorId}
              onChange={(e) => setCouponForm({ ...couponForm, exhibitorId: e.target.value })}
            >
              <option value="">{adminText(locale, 'selectPlaceholder')}</option>
              {exhibitors
                .filter((exhibitor) => (exhibitor.kind ?? 'shop') === 'shop')
                .map((exhibitor) => (
                  <option key={exhibitor.id} value={exhibitor.id}>
                    {exhibitor.name}
                  </option>
                ))}
            </select>
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponTitleLabel')}
            <input style={inputStyle} value={couponForm.title} onChange={(e) => setCouponForm({ ...couponForm, title: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponDescLabel')}
            <input style={inputStyle} value={couponForm.description} onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponKeywordsLabel')}
            <input style={inputStyle} value={couponForm.keywords} onChange={(e) => setCouponForm({ ...couponForm, keywords: e.target.value })} placeholder={adminText(locale, 'couponKeywordsPlaceholder')} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponClaimFromLabel')}
            <input type="date" style={inputStyle} value={couponForm.claimFrom} onChange={(e) => setCouponForm({ ...couponForm, claimFrom: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponClaimUntilLabel')}
            <input type="date" style={inputStyle} value={couponForm.claimUntil} onChange={(e) => setCouponForm({ ...couponForm, claimUntil: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponUseFromLabel')}
            <input type="date" style={inputStyle} value={couponForm.useFrom} onChange={(e) => setCouponForm({ ...couponForm, useFrom: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'couponUseUntilLabel')}
            <input type="date" style={inputStyle} value={couponForm.useUntil} onChange={(e) => setCouponForm({ ...couponForm, useUntil: e.target.value })} />
          </label>
          <button
            onClick={handleAddCoupon}
            disabled={busy || !couponForm.exhibitorId || !couponForm.title.trim() || coupons.length >= couponCap}
            style={primaryButtonStyle}
          >
            <span style={adminButtonContentStyle}>
              {pendingForm === 'coupon' && <ButtonSpinner />}
              {pendingForm === 'coupon'
                ? adminText(locale, 'addingLabel')
                : adminText(locale, 'addCouponButton')}
            </span>
          </button>
          {couponMessage && <p style={adminFeedbackStyle}>{couponMessage}</p>}
        </div>
      </section>
    </AdminShell>
  );
}
