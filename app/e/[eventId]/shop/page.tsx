'use client';

// app/e/[eventId]/shop/page.tsx
// Push-taro.スタンプラリー の参加店用 店舗専用ページ。
// 消込画面（redeem）と同じログイン作法（メール+プロジェクト専用
// アクセスコード → カスタムトークンのセッション）で入り、自店の
// プロフィールを編集する。入れた情報はデータ1つ（exhibitor の
// profile）から、特設サイトの店舗ページとアプリの店舗表示に反映される。
// 編集できるのは自店分だけ（サーバー側で参加店セッションを検証する）。
// 画面の固定文は4言語辞書（lib/ui-text.ts の REDEEM_TEXT）。
// 出店者の言語は出店者レコードに保存され、次回ログイン時も引き継がれる。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  User,
  onAuthStateChanged,
  signInWithCustomToken,
  signOut,
} from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import {
  SUPPORTED_LOCALES,
  normalizeLocale,
  type Locale,
} from '@/lib/i18n';
import { redeemText, uiText } from '@/lib/ui-text';
import ExhibitorAiKeySection from '@/components/ExhibitorAiKeySection';
import { exhibitorSessionScope } from '@/lib/exhibitor-session-uid';
import {
  specialSiteAdUrl,
  specialSiteAdvertiserUrl,
  specialSiteShopUrl,
  specialSiteUrl,
} from '@/lib/special-site';
import { LpReveal } from '@/components/AdvertiserViews';
import ShopLpPageView from '@/components/ShopLpPageView';
import {
  hasShopLpContent,
  type ExhibitorLpPage,
} from '@/lib/event-lp-page';
import { themeCssVars } from '@/lib/theme-color';
import PasswordInput from '@/components/PasswordInput';
import PoweredByFooter from '@/components/PoweredByFooter';

interface Exhibitor {
  id: string;
  name: string;
  lang: string;
  /** アカウントの種類（'shop' = 参加店 / 'advertiser' = 協賛）。旧データは未設定 */
  kind?: string;
}

interface ShopLink {
  label: string;
  url: string;
}

interface ShopFreeDish {
  name: string;
  description: string;
  photoUrl: string | null;
}

interface ShopProfile {
  displayName: string;
  address: string;
  phone: string;
  hoursText: string;
  menuName: string;
  menuDescription: string;
  description: string;
  /** お店のトップ画像（1枚）。未設定は null */
  coverImageUrl: string | null;
  photoUrls: string[];
  instagramUrl: string;
  links: ShopLink[];
  /** 住所からサーバー側で求めた座標（クライアントでは表示・編集しない） */
  location: { lat: number; lng: number } | null;
  /** 達成で無料になる自店の一品。未登録は null */
  freeDish: ShopFreeDish | null;
  /** ログインボーナスクーポンで貰える自店の特典。未登録は null */
  loginReward: ShopFreeDish | null;
  published: boolean;
}

const EMPTY_FREE_DISH: ShopFreeDish = { name: '', description: '', photoUrl: null };

interface TopPlacementState {
  enabled: boolean;
  price: number | null;
  freeMode: boolean;
  optedIn: boolean;
  available: boolean;
  status: string | null;
  featured: boolean;
  monthlyAmount: number | null;
}

interface ShopAdContent {
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
}

interface ShopAdState {
  enabled: boolean;
  /** 広告オプション（主催者の契約）が有効かどうか。無効な間は申請・掲載が止まる */
  optionEnabled: boolean;
  price: number | null;
  slots: number;
  freeMode: boolean;
  available: boolean;
  status: string | null;
  subscribed: boolean;
  monthlyAmount: number | null;
  eligible: boolean;
  ad: {
    live: ShopAdContent | null;
    pending: ShopAdContent | null;
    pendingSubmittedAt: string | null;
    approvedAt: string | null;
    lastRejectedAt: string | null;
  };
  /** 広告主ページ（協賛のみ編集可） */
  advertiserPage: AdvertiserPageForm;
  pageStyle: 'basic' | 'lp';
}

interface AdvertiserPageForm {
  description: string;
  imageUrl: string | null;
  linkUrl: string | null;
}

const EMPTY_ADVERTISER_PAGE: AdvertiserPageForm = {
  description: '',
  imageUrl: null,
  linkUrl: null,
};

const EMPTY_AD_CONTENT: ShopAdContent = {
  imageUrl: null,
  title: '',
  text: '',
  linkUrl: null,
};

interface ShopCouponItem {
  id: string;
  title: string;
  description: string;
  keywords?: string[];
  active: boolean;
  paymentPending: boolean;
  feeAmount: number | null;
  approvalStatus?: 'approved' | 'pending' | 'rejected';
  claimFrom?: string | null;
  claimUntil?: string | null;
  useFrom?: string | null;
  useUntil?: string | null;
  createdAt: string;
}

interface ShopCouponsState {
  fee: number;
  coupons: ShopCouponItem[];
  couponSettings?: {
    enabled: boolean;
    mode: 'immediate' | 'approval' | 'paid';
  };
  couponPaid?: boolean;
}

interface ShopPushRequestItem {
  id: string;
  title: string;
  body: string;
  status: 'unpaid' | 'pending' | 'sent' | 'rejected' | 'failed';
  feeAmount: number;
  createdAt: string;
}

interface ShopPushRequestsState {
  fee: number;
  requests: ShopPushRequestItem[];
}

const EMPTY_PROFILE: ShopProfile = {
  displayName: '',
  address: '',
  phone: '',
  hoursText: '',
  menuName: '',
  menuDescription: '',
  description: '',
  coverImageUrl: null,
  photoUrls: [],
  instagramUrl: '',
  links: [],
  location: null,
  freeDish: null,
  loginReward: null,
  published: true,
};

const PHOTO_MAX = 3;

// アクセント色はプロジェクトのテーマカラー（CSS カスタムプロパティ）
// 経由で使う。変数はルート要素に themeCssVars で渡し、未設定の場合は
// var() のフォールバック（現在のベージュ／茶系）になる。
const VIOLET = 'var(--theme-accent, #8B5E34)';

// モックの言語セグメントは短い表記（EN など）。保存・送信は従来どおり locale で行う。
const PILL_LABELS: Record<Locale, string> = {
  ja: '日本語',
  en: 'EN',
  zh: '中文',
  ko: '한국어',
};

const containerStyle: React.CSSProperties = {
  padding: '16px 16px 32px',
  maxWidth: 480,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: '#f8fafc',
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '12px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 16,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginTop: 14,
};

const primaryButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '14px 20px',
  fontWeight: 700,
  fontSize: 16,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
};

const logoutButtonStyle: React.CSSProperties = {
  padding: '7px 13px',
  fontSize: 13.5,
  fontWeight: 700,
  borderRadius: 999,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  color: '#475569',
  cursor: 'pointer',
  flexShrink: 0,
};

function FieldRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ marginTop: 12 }}>
      <p style={{ fontSize: 12.5, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {label}
      </p>
      <p
        style={{
          fontSize: 14.5,
          margin: '4px 0 0',
          whiteSpace: 'pre-wrap',
          color: '#0f172a',
        }}
      >
        {value}
      </p>
    </div>
  );
}

export default function ExhibitorShopPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useState<Locale>('ja');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [exhibitor, setExhibitor] = useState<Exhibitor | null>(null);
  const [exhibitorError, setExhibitorError] = useState('');
  const [profile, setProfile] = useState<ShopProfile>(EMPTY_PROFILE);
  const [shopLpPage, setShopLpPage] = useState<ExhibitorLpPage | null>(null);
  const [shopPageStyle, setShopPageStyle] = useState<'basic' | 'lp'>('basic');
  const [placement, setPlacement] = useState<TopPlacementState | null>(null);
  const [placementBusy, setPlacementBusy] = useState(false);
  const [placementMessage, setPlacementMessage] = useState('');
  const [shopAd, setShopAd] = useState<ShopAdState | null>(null);
  const [adForm, setAdForm] = useState<ShopAdContent>(EMPTY_AD_CONTENT);
  const [adBusy, setAdBusy] = useState(false);
  const [adMessage, setAdMessage] = useState('');
  const [adPhotoUploading, setAdPhotoUploading] = useState(false);
  const [advertiserForm, setAdvertiserForm] =
    useState<AdvertiserPageForm>(EMPTY_ADVERTISER_PAGE);
  const [pageStyle, setPageStyle] = useState<'basic' | 'lp'>('basic');
  const [advertiserBusy, setAdvertiserBusy] = useState(false);
  const [advertiserMessage, setAdvertiserMessage] = useState('');
  const [shopCoupons, setShopCoupons] = useState<ShopCouponsState | null>(null);
  const [couponForm, setCouponForm] = useState({
    title: '',
    description: '',
    keywords: '',
    claimFrom: '',
    claimUntil: '',
    useFrom: '',
    useUntil: '',
  });
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponMessage, setCouponMessage] = useState('');
  // 自店クーポンの編集（対象・入力値）と削除中の ID。
  const [editingCoupon, setEditingCoupon] = useState<ShopCouponItem | null>(null);
  const [couponEditForm, setCouponEditForm] = useState({
    title: '',
    description: '',
    keywords: '',
    claimFrom: '',
    claimUntil: '',
    useFrom: '',
    useUntil: '',
  });
  const [deletingCouponId, setDeletingCouponId] = useState<string | null>(null);
  const [shopPushRequests, setShopPushRequests] =
    useState<ShopPushRequestsState | null>(null);
  const [pushForm, setPushForm] = useState({ title: '', body: '' });
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const [chargeMessage, setChargeMessage] = useState('');
  // Stripe Checkout から戻ってきたときの支払い確認は、ログイン状態が
  // 揃ってから1回だけ行う（session_id をここに退避する）。
  const chargeReturnRef = useRef<string | null>(null);
  const chargeVerifiedRef = useRef(false);
  const [message, setMessage] = useState('');
  const [messageOk, setMessageOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [eventName, setEventName] = useState('');
  const [themeColor, setThemeColor] = useState<string | null>(null);
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotMessage, setForgotMessage] = useState('');
  // 初回読み込みはユーザー×プロジェクトで1回だけ（言語切替で callApi の
  // 参照が変わっても、未保存のフォーム内容を読み直して消さないため）。
  const loadedForRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(`event-locale:${eventId}`);
      if (stored) setLocale(normalizeLocale(stored));
    } catch {
      // 保存が読めなくても日本語で続行する
    }
  }, [eventId]);

  // ヘッダーに出すプロジェクト名は公開情報から取る（ログイン前の画面でも出すため）
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/public`);
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (typeof data.event?.name === 'string') setEventName(data.event.name);
        if (typeof data.event?.themeColor === 'string') {
          setThemeColor(data.event.themeColor);
        }
      } catch {
        // 取れなければヘッダーは空のまま（画面の動作には影響しない）
      }
    })();
  }, [eventId]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // セッションの所属プロジェクト判定（lib/exhibitor-session-uid）。
  // 別プロジェクトの参加店セッションが残っている間は exhibitor-me を
  // 引かず、このプロジェクトのログイン画面を出す（消込画面と同じ作法）。
  const sessionScope = exhibitorSessionScope(user?.uid, eventId);
  const ownSession = !!user && sessionScope === 'own';
  const foreignSession = !!user && sessionScope === 'foreign';

  const callApi = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error(redeemText(locale, 'loginRequired'));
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
        throw new Error(data.error ?? redeemText(locale, 'apiError', { status: String(res.status) }));
      return data;
    },
    [user, locale],
  );

  useEffect(() => {
    if (!user || !ownSession) return;
    const loadKey = `${user.uid}:${eventId}`;
    if (loadedForRef.current === loadKey) return;
    loadedForRef.current = loadKey;
    (async () => {
      try {
        const me = await callApi(`/api/events/${eventId}/exhibitor-me`);
        setExhibitor(me.exhibitor);
        if (me.exhibitor?.lang) setLocale(normalizeLocale(me.exhibitor.lang));
        setExhibitorError('');
        // 協賛（広告専用）アカウントはプロフィールもトップ掲載も持たない
        // ため読み込まない（広告の状態だけを読む）。
        const isAdvertiserAccount = me.exhibitor?.kind === 'advertiser';
        if (!isAdvertiserAccount) {
          const data = await callApi(`/api/events/${eventId}/shop-profile`);
          if (data.profile) setProfile({ ...EMPTY_PROFILE, ...data.profile });
          setShopLpPage((data.lpPage as ExhibitorLpPage | null) ?? null);
          setShopPageStyle(data.pageStyle === 'lp' ? 'lp' : 'basic');
          // トップ掲載の状態は取れなくても画面は出す（カードを出さないだけ）
          try {
            const placementData = await callApi(
              `/api/events/${eventId}/top-placement`,
            );
            setPlacement(placementData as TopPlacementState);
          } catch {
            setPlacement(null);
          }
          // 自店クーポンとプッシュ申請の状態も同様（取れなければ
          // カードを出さないだけ）。
          try {
            const couponsData = (await callApi(
              `/api/events/${eventId}/shop-coupons`,
            )) as ShopCouponsState;
            setShopCoupons(couponsData);
          } catch {
            setShopCoupons(null);
          }
          try {
            const pushData = (await callApi(
              `/api/events/${eventId}/shop-push-requests`,
            )) as ShopPushRequestsState;
            setShopPushRequests(pushData);
          } catch {
            setShopPushRequests(null);
          }
        }
        // 広告の状態も同様（取れなければ広告カードを出さないだけ）。
        // フォームの初期値は掲載版→申請版の順で引き継ぐ。
        try {
          const adData = (await callApi(
            `/api/events/${eventId}/shop-ad`,
          )) as ShopAdState;
          setShopAd(adData);
          if (adData.advertiserPage) setAdvertiserForm(adData.advertiserPage);
          if (adData.pageStyle) setPageStyle(adData.pageStyle);
          setAdForm(
            adData.ad.pending ??
              adData.ad.live ?? { ...EMPTY_AD_CONTENT },
          );
        } catch {
          setShopAd(null);
        }
      } catch (e) {
        setExhibitor(null);
        setExhibitorError(
          e instanceof Error ? e.message : redeemText(locale, 'exhibitorLoadFailed'),
        );
      }
    })();
    // locale は初期言語の確定にだけ使う
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, eventId, callApi]);

  // Stripe Checkout から戻ってきたときの結果表示（成功／キャンセル）。
  // 掲載の確定は Webhook 経由のため、成功時は「受付済み」の案内にする。
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const result = params.get('placement');
      if (result === 'success') {
        setPlacementMessage(redeemText(locale, 'topPlacementSubscribeMessage'));
      } else if (result === 'canceled') {
        setPlacementMessage(redeemText(locale, 'topPlacementCheckoutCanceled'));
      }
      const adResult = params.get('ad');
      if (adResult === 'success') {
        setAdMessage(redeemText(locale, 'adSubscribeMessage'));
      } else if (adResult === 'canceled') {
        setAdMessage(redeemText(locale, 'adCheckoutCanceled'));
      }
      // クーポン発行／プッシュ申請の1回払いから戻ってきた場合。
      // 成功時は session_id を退避し、ログイン後にサーバーで確認する。
      const chargeResult = params.get('charge');
      if (chargeResult === 'success') {
        const sessionId = params.get('session_id');
        if (sessionId) chargeReturnRef.current = sessionId;
      } else if (chargeResult === 'canceled') {
        setChargeMessage(redeemText(locale, 'chargeCanceledMessage'));
      }
    } catch {
      // 読めなければ案内なしで続行する
    }
    // 初回マウント時だけ（言語は初期値でよい）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reloadShopCoupons = useCallback(async () => {
    const data = (await callApi(
      `/api/events/${eventId}/shop-coupons`,
    )) as ShopCouponsState;
    setShopCoupons(data);
    return data;
  }, [callApi, eventId]);

  const reloadShopPushRequests = useCallback(async () => {
    const data = (await callApi(
      `/api/events/${eventId}/shop-push-requests`,
    )) as ShopPushRequestsState;
    setShopPushRequests(data);
    return data;
  }, [callApi, eventId]);

  // Checkout の成功リターン: サーバー側で支払いを確認し、対象
  // （クーポンの有効化／プッシュ申請の承認待ち化）を反映する。
  // Webhook でも同じ処理が走るため、二重に走っても問題ない。
  useEffect(() => {
    if (!user || !exhibitor || exhibitor.kind === 'advertiser') return;
    const sessionId = chargeReturnRef.current;
    if (!sessionId || chargeVerifiedRef.current) return;
    chargeVerifiedRef.current = true;
    (async () => {
      try {
        const data = await callApi(`/api/events/${eventId}/shop-charges/verify`, {
          method: 'POST',
          body: JSON.stringify({ sessionId }),
        });
        setChargeMessage(
          redeemText(
            locale,
            data.kind === 'push-send'
              ? 'chargeSuccessPushMessage'
              : 'chargeSuccessCouponMessage',
          ),
        );
      } catch {
        setChargeMessage(redeemText(locale, 'chargeVerifyFailedMessage'));
      }
      try {
        await reloadShopCoupons();
      } catch {
        // 一覧の再読込失敗は案内を妨げない
      }
      try {
        await reloadShopPushRequests();
      } catch {
        // 同上
      }
    })();
  }, [user, exhibitor, eventId, callApi, locale, reloadShopCoupons, reloadShopPushRequests]);

  const handleCouponCreate = async () => {
    setCouponBusy(true);
    setCouponMessage('');
    try {
      const keywords = couponForm.keywords
        .split(',')
        .map((k) => k.trim())
        .filter((k) => k.length > 0);
      const data = await callApi(`/api/events/${eventId}/shop-coupons`, {
        method: 'POST',
        body: JSON.stringify({
          title: couponForm.title,
          description: couponForm.description,
          keywords,
          claimFrom: couponForm.claimFrom || null,
          claimUntil: couponForm.claimUntil || null,
          useFrom: couponForm.useFrom || null,
          useUntil: couponForm.useUntil || null,
        }),
      });
      if (typeof data.checkoutUrl === 'string') {
        window.location.href = data.checkoutUrl;
        return;
      }
      setCouponForm({
        title: '',
        description: '',
        keywords: '',
        claimFrom: '',
        claimUntil: '',
        useFrom: '',
        useUntil: '',
      });
      await reloadShopCoupons();
      setCouponMessage(
        data.coupon?.paymentPending
          ? redeemText(locale, 'chargePayFailed')
          : data.coupon?.approvalStatus === 'pending'
            ? redeemText(locale, 'couponIssuedPendingApproval')
            : redeemText(locale, 'couponIssuedMessage'),
      );
    } catch (e) {
      setCouponMessage(
        e instanceof Error ? e.message : redeemText(locale, 'couponIssueFailed'),
      );
    } finally {
      setCouponBusy(false);
    }
  };

  const handleStartEditCoupon = (coupon: ShopCouponItem) => {
    setEditingCoupon(coupon);
    setCouponEditForm({
      title: coupon.title,
      description: coupon.description,
      keywords: (coupon.keywords ?? []).join(', '),
      claimFrom: coupon.claimFrom ?? '',
      claimUntil: coupon.claimUntil ?? '',
      useFrom: coupon.useFrom ?? '',
      useUntil: coupon.useUntil ?? '',
    });
    setCouponMessage('');
  };

  const handleSaveCoupon = async () => {
    if (!editingCoupon) return;
    setCouponBusy(true);
    setCouponMessage('');
    try {
      await callApi(`/api/events/${eventId}/shop-coupons/${editingCoupon.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: couponEditForm.title,
          description: couponEditForm.description,
          keywords: couponEditForm.keywords
            .split(',')
            .map((k) => k.trim())
            .filter((k) => k.length > 0),
          claimFrom: couponEditForm.claimFrom || null,
          claimUntil: couponEditForm.claimUntil || null,
          useFrom: couponEditForm.useFrom || null,
          useUntil: couponEditForm.useUntil || null,
        }),
      });
      setEditingCoupon(null);
      await reloadShopCoupons();
      setCouponMessage(redeemText(locale, 'couponUpdatedMessage'));
    } catch (e) {
      setCouponMessage(
        e instanceof Error ? e.message : redeemText(locale, 'couponEditFailed'),
      );
    } finally {
      setCouponBusy(false);
    }
  };

  const handleDeleteCoupon = async (coupon: ShopCouponItem) => {
    if (!window.confirm(redeemText(locale, 'couponDeleteConfirm'))) return;
    setCouponBusy(true);
    setDeletingCouponId(coupon.id);
    setCouponMessage('');
    try {
      await callApi(`/api/events/${eventId}/shop-coupons/${coupon.id}`, {
        method: 'DELETE',
      });
      if (editingCoupon?.id === coupon.id) setEditingCoupon(null);
      await reloadShopCoupons();
      setCouponMessage(redeemText(locale, 'couponDeletedMessage'));
    } catch (e) {
      setCouponMessage(
        e instanceof Error ? e.message : redeemText(locale, 'couponDeleteFailed'),
      );
    } finally {
      setCouponBusy(false);
      setDeletingCouponId(null);
    }
  };

  const handleCouponPay = async (couponId: string) => {
    setCouponBusy(true);
    setCouponMessage('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/shop-coupons/${couponId}/checkout`,
        { method: 'POST' },
      );
      if (typeof data.checkoutUrl !== 'string') throw new Error('no checkout url');
      window.location.href = data.checkoutUrl;
    } catch (e) {
      setCouponMessage(
        e instanceof Error ? e.message : redeemText(locale, 'chargePayFailed'),
      );
      setCouponBusy(false);
    }
  };

  const handlePushRequestCreate = async () => {
    setPushBusy(true);
    setPushMessage('');
    try {
      const data = await callApi(`/api/events/${eventId}/shop-push-requests`, {
        method: 'POST',
        body: JSON.stringify({ title: pushForm.title, body: pushForm.body }),
      });
      if (typeof data.checkoutUrl === 'string') {
        window.location.href = data.checkoutUrl;
        return;
      }
      setPushForm({ title: '', body: '' });
      await reloadShopPushRequests();
      setPushMessage(
        data.request?.status === 'unpaid'
          ? redeemText(locale, 'chargePayFailed')
          : redeemText(locale, 'pushRequestedMessage'),
      );
    } catch (e) {
      setPushMessage(
        e instanceof Error ? e.message : redeemText(locale, 'pushRequestFailed'),
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handlePushRequestPay = async (requestId: string) => {
    setPushBusy(true);
    setPushMessage('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/shop-push-requests/${requestId}/checkout`,
        { method: 'POST' },
      );
      if (typeof data.checkoutUrl !== 'string') throw new Error('no checkout url');
      window.location.href = data.checkoutUrl;
    } catch (e) {
      setPushMessage(
        e instanceof Error ? e.message : redeemText(locale, 'chargePayFailed'),
      );
      setPushBusy(false);
    }
  };

  const handlePlacementSubscribe = async () => {
    setPlacementBusy(true);
    setPlacementMessage('');
    try {
      const data = await callApi(`/api/events/${eventId}/top-placement/checkout`, {
        method: 'POST',
      });
      if (typeof data.checkoutUrl !== 'string') throw new Error('no checkout url');
      window.location.href = data.checkoutUrl;
    } catch (e) {
      setPlacementMessage(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'topPlacementSubscribeFailed'),
      );
      setPlacementBusy(false);
    }
  };

  const handlePlacementCancel = async () => {
    setPlacementBusy(true);
    setPlacementMessage('');
    try {
      await callApi(`/api/events/${eventId}/top-placement/cancel`, {
        method: 'POST',
      });
      const placementData = await callApi(`/api/events/${eventId}/top-placement`);
      setPlacement(placementData as TopPlacementState);
      setPlacementMessage(redeemText(locale, 'topPlacementCancelMessage'));
    } catch (e) {
      setPlacementMessage(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'topPlacementCancelFailed'),
      );
    } finally {
      setPlacementBusy(false);
    }
  };

  // 無料（料金 0）の間の参加表明。有料の間はこの操作自体が無い。
  const handlePlacementOptIn = async (optedIn: boolean) => {
    setPlacementBusy(true);
    setPlacementMessage('');
    try {
      await callApi(`/api/events/${eventId}/top-placement/opt-in`, {
        method: 'POST',
        body: JSON.stringify({ optedIn }),
      });
      const placementData = await callApi(`/api/events/${eventId}/top-placement`);
      setPlacement(placementData as TopPlacementState);
    } catch (e) {
      setPlacementMessage(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'topPlacementOptInFailed'),
      );
    } finally {
      setPlacementBusy(false);
    }
  };

  const reloadShopAd = async () => {
    const adData = (await callApi(
      `/api/events/${eventId}/shop-ad`,
    )) as ShopAdState;
    setShopAd(adData);
    return adData;
  };

  const handleAdSubscribe = async () => {
    setAdBusy(true);
    setAdMessage('');
    try {
      const data = await callApi(`/api/events/${eventId}/shop-ad/checkout`, {
        method: 'POST',
      });
      if (typeof data.checkoutUrl !== 'string') throw new Error('no checkout url');
      window.location.href = data.checkoutUrl;
    } catch (e) {
      setAdMessage(
        e instanceof Error ? e.message : redeemText(locale, 'adSubscribeFailed'),
      );
      setAdBusy(false);
    }
  };

  const handleAdCancel = async () => {
    setAdBusy(true);
    setAdMessage('');
    try {
      await callApi(`/api/events/${eventId}/shop-ad/cancel`, {
        method: 'POST',
      });
      await reloadShopAd();
      setAdMessage(redeemText(locale, 'adCancelMessage'));
    } catch (e) {
      setAdMessage(
        e instanceof Error ? e.message : redeemText(locale, 'adCancelFailed'),
      );
    } finally {
      setAdBusy(false);
    }
  };

  const handleAdSubmit = async () => {
    setAdBusy(true);
    setAdMessage('');
    try {
      await callApi(`/api/events/${eventId}/shop-ad`, {
        method: 'PUT',
        body: JSON.stringify(adForm),
      });
      await reloadShopAd();
      setAdMessage(redeemText(locale, 'adSubmittedMessage'));
    } catch (e) {
      setAdMessage(
        e instanceof Error ? e.message : redeemText(locale, 'adSubmitFailed'),
      );
    } finally {
      setAdBusy(false);
    }
  };

  // 広告主ページ本文の編集はAI連携で行う。ページの形（pageStyle）だけは
  // 手動で、選んだらその場で保存する（現在値に pageStyle だけ重ねる）。
  const handlePageStyleChange = async (next: 'basic' | 'lp') => {
    setPageStyle(next);
    setAdvertiserBusy(true);
    setAdvertiserMessage('');
    try {
      await callApi(`/api/events/${eventId}/shop-ad/advertiser-page`, {
        method: 'PUT',
        body: JSON.stringify({ ...advertiserForm, pageStyle: next }),
      });
      setAdvertiserMessage(redeemText(locale, 'advertiserPageSaved'));
    } catch (e) {
      setAdvertiserMessage(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'advertiserPageSaveFailed'),
      );
    } finally {
      setAdvertiserBusy(false);
    }
  };


  const handleAdPhotoSelect = async (file: File | undefined) => {
    if (!file || !user) return;
    setAdPhotoUploading(true);
    setAdMessage('');
    try {
      const idToken = await user.getIdToken();
      const formData = new FormData();
      formData.append('file', file);
      formData.append('purpose', 'ad');
      const res = await fetch(`/api/events/${eventId}/shop-profile/photo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.url !== 'string') {
        throw new Error(data.error ?? redeemText(locale, 'profilePhotoFailed'));
      }
      setAdForm((current) => ({ ...current, imageUrl: data.url }));
    } catch (e) {
      setAdMessage(
        e instanceof Error ? e.message : redeemText(locale, 'profilePhotoFailed'),
      );
    } finally {
      setAdPhotoUploading(false);
    }
  };

  const handleLocaleChange = async (next: Locale) => {
    setLocale(next);
    try {
      window.localStorage.setItem(`event-locale:${eventId}`, next);
    } catch {
      // 保存できなくても画面の切替は有効にする
    }
    if (user && exhibitor) {
      try {
        await callApi(`/api/events/${eventId}/exhibitor-me`, {
          method: 'PATCH',
          body: JSON.stringify({ lang: next }),
        });
      } catch {
        // 保存に失敗しても画面の切替は止めない
      }
    }
  };

  const languagePills = (
    <div
      role="group"
      aria-label={uiText(locale, 'language')}
      style={{
        display: 'inline-flex',
        backgroundColor: '#eef1f5',
        borderRadius: 999,
        padding: 3,
        gap: 2,
        flexShrink: 0,
      }}
    >
      {SUPPORTED_LOCALES.map((l) => {
        const selected = l === locale;
        return (
          <button
            key={l}
            onClick={() => void handleLocaleChange(l)}
            aria-pressed={selected}
            style={{
              padding: '6px 12px',
              fontSize: 13.5,
              fontWeight: 700,
              borderRadius: 999,
              border: 'none',
              backgroundColor: selected ? VIOLET : 'transparent',
              color: selected ? '#ffffff' : '#475569',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {PILL_LABELS[l]}
          </button>
        );
      })}
    </div>
  );

  const brandRow = (right?: React.ReactNode) => (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      <p style={{ fontSize: 21, fontWeight: 800, color: VIOLET, margin: 0, letterSpacing: -0.2 }}>
        {eventName}
      </p>
      {right}
    </div>
  );

  const handleLogin = async () => {
    setBusy(true);
    setLoginError('');
    try {
      // 消込画面と同じ作法: メール+パスワード（コード）をサーバーで照合し、
      // 返ってきたカスタムトークンでセッションを作る。
      const res = await fetch(`/api/events/${eventId}/exhibitor-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.customToken !== 'string') {
        throw new Error('login failed');
      }
      await signInWithCustomToken(auth, data.customToken);
    } catch {
      setLoginError(redeemText(locale, 'loginFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setForgotMessage(redeemText(locale, 'forgotPasswordNeedEmail'));
      return;
    }
    setForgotBusy(true);
    setForgotMessage('');
    try {
      const res = await fetch(`/api/events/${eventId}/exhibitor-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error('request failed');
      setForgotMessage(redeemText(locale, 'forgotPasswordDone'));
    } catch {
      setForgotMessage(redeemText(locale, 'forgotPasswordFailed'));
    } finally {
      setForgotBusy(false);
    }
  };



  const handleRemovePhoto = (index: number) => {
    setProfile((current) => ({
      ...current,
      photoUrls: current.photoUrls.filter((_, i) => i !== index),
    }));
  };


  const handleRemoveCoverPhoto = () => {
    setProfile((current) => ({ ...current, coverImageUrl: null }));
  };

  const updateFreeDish = (field: keyof ShopFreeDish, value: string | null) => {
    setProfile((current) => ({
      ...current,
      freeDish: { ...(current.freeDish ?? EMPTY_FREE_DISH), [field]: value },
    }));
  };

  const updateLoginReward = (field: keyof ShopFreeDish, value: string | null) => {
    setProfile((current) => ({
      ...current,
      loginReward: { ...(current.loginReward ?? EMPTY_FREE_DISH), [field]: value },
    }));
  };






  // プロフィール本文の編集はAI連携で行う。掲載ON/OFFだけは手動で、
  // 切り替えたらその場で保存する（現在値に published だけ重ねる）。
  const handleTogglePublished = async (published: boolean) => {
    setBusy(true);
    setMessage('');
    try {
      const data = await callApi(`/api/events/${eventId}/shop-profile`, {
        method: 'PUT',
        body: JSON.stringify({ ...profile, published }),
      });
      if (data.profile) setProfile({ ...EMPTY_PROFILE, ...data.profile });
      setMessageOk(true);
      setMessage(redeemText(locale, 'profileSaved'));
    } catch (e) {
      setMessageOk(false);
      setMessage(
        e instanceof Error ? e.message : redeemText(locale, 'profileSaveFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!authReady) return <main style={containerStyle}>{uiText(locale, 'loading')}</main>;

  if (!user || !ownSession) {
    return (
      <main style={{ ...containerStyle, ...themeCssVars(themeColor) } as React.CSSProperties}>
        {brandRow(languagePills)}
        <h1 style={{ fontSize: 20, fontWeight: 800, margin: '18px 0 0' }}>
          {redeemText(locale, 'shopLoginTitle')}
        </h1>
        {foreignSession && (
          <p
            style={{
              fontSize: 13.5,
              fontWeight: 600,
              color: '#92400e',
              backgroundColor: '#fffbeb',
              border: '1px solid #fde68a',
              borderRadius: 10,
              padding: '10px 12px',
              marginTop: 12,
            }}
          >
            {redeemText(locale, 'foreignSessionNote')}
          </p>
        )}
        <section style={{ ...cardStyle, padding: 16, marginTop: 14 }}>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
            {redeemText(locale, 'emailLabel')}
            <input style={inputStyle} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 12 }}>
            {redeemText(locale, 'passwordLabel')}
            <PasswordInput style={inputStyle} value={password} onChange={setPassword} autoComplete="current-password" />
          </label>
          <button
            onClick={handleLogin}
            disabled={busy}
            style={{ ...primaryButtonStyle, marginTop: 20, opacity: busy ? 0.6 : 1 }}
          >
            {redeemText(locale, 'loginButton')}
          </button>
          <button
            onClick={() => void handleForgotPassword()}
            disabled={forgotBusy}
            style={{
              display: 'block',
              margin: '14px auto 0',
              padding: 0,
              background: 'none',
              border: 'none',
              color: VIOLET,
              fontSize: 13.5,
              fontWeight: 600,
              textDecoration: 'underline',
              cursor: 'pointer',
              opacity: forgotBusy ? 0.6 : 1,
            }}
          >
            {redeemText(locale, 'forgotPasswordLink')}
          </button>
          {forgotMessage && (
            <p style={{ fontSize: 13.5, color: '#334155', marginTop: 10, textAlign: 'center' }}>
              {forgotMessage}
            </p>
          )}
          {loginError && (
            <p style={{ fontSize: 14, fontWeight: 600, color: '#b91c1c', marginTop: 12 }}>
              {loginError}
            </p>
          )}
          <p style={{ marginTop: 18, fontSize: 13.5, textAlign: 'center' }}>
            <a
              href={`/e/${eventId}/advertiser-login`}
              style={{ color: VIOLET, fontWeight: 700 }}
            >
              {redeemText(locale, 'advertiserLoginTitle')}
            </a>
          </p>
        </section>
        <PoweredByFooter />
      </main>
    );
  }

  // 協賛（広告専用）アカウントには広告の画面だけを出す
  const isAdvertiser = exhibitor?.kind === 'advertiser';

  return (
    <main style={{ ...containerStyle, ...themeCssVars(themeColor) } as React.CSSProperties}>
      {brandRow(
        <button onClick={() => void signOut(auth)} style={logoutButtonStyle}>
          {redeemText(locale, 'logoutButton')}
        </button>,
      )}

      {exhibitorError && (
        <>
          {!exhibitor && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
              {languagePills}
            </div>
          )}
          <div
            style={{
              ...cardStyle,
              marginTop: 12,
              padding: '14px 16px',
              fontSize: 15,
              fontWeight: 600,
              color: '#b91c1c',
              backgroundColor: '#fef2f2',
              border: '1px solid #fecaca',
            }}
          >
            {exhibitorError}
            {redeemText(locale, 'exhibitorErrorNote')}
          </div>
        </>
      )}

      {exhibitor && (
        <>
          <section
            style={{
              ...cardStyle,
              padding: '12px 14px',
              marginTop: 14,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <p style={{ fontSize: 16.5, fontWeight: 800, margin: 0, flex: 1, minWidth: 110 }}>
              {exhibitor.name}
            </p>
            {languagePills}
          </section>

          {isAdvertiser && (
            <p style={{ fontSize: 13.5, color: '#475569', marginTop: 14 }}>
              {redeemText(locale, 'advertiserNote')}
            </p>
          )}

          {!isAdvertiser && (
            <>
          <h1 style={{ fontSize: 19, fontWeight: 800, margin: '20px 0 0' }}>
            {redeemText(locale, 'shopPageTitle')}
          </h1>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
            {redeemText(locale, 'shopProfileNote')}
          </p>
          <p style={{ marginTop: 8, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <a
              href={`/e/${eventId}/redeem`}
              style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET }}
            >
              {redeemText(locale, 'toRedeemPage')}
            </a>
            <a
              href={`/e/${eventId}/shop/chat`}
              style={{ fontSize: 13.5, fontWeight: 700, color: VIOLET }}
            >
              💬 {redeemText(locale, 'chatTitle')}
            </a>
          </p>
          <p style={{ marginTop: 6 }}>
            <a
              href={specialSiteShopUrl(eventId, exhibitor.id)}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET }}
            >
              {redeemText(locale, 'specialSiteShopLink')} ↗
            </a>
          </p>
          <p style={{ marginTop: 4 }}>
            <a
              href={specialSiteUrl(eventId)}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET }}
            >
              {redeemText(locale, 'specialSiteTopLink')} ↗
            </a>
          </p>

          <section style={{ ...cardStyle, padding: 16, marginTop: 12 }}>
            <h2 style={{ fontSize: 16.5, fontWeight: 800, margin: 0 }}>
              {redeemText(locale, 'aiKeySectionTitle')}
            </h2>
            <ExhibitorAiKeySection
              eventId={eventId}
              locale={locale}
              callApi={callApi}
              kind="shop"
            />
          </section>

          <section style={{ ...cardStyle, padding: 16, marginTop: 16 }}>
            <h2 style={{ fontSize: 16.5, fontWeight: 800, margin: 0 }}>
              {redeemText(locale, 'shopPreviewTitle')}
            </h2>
            <p style={{ fontSize: 12.5, color: '#64748b', margin: '10px 0 0' }}>
              {redeemText(locale, 'profilePreviewNoteShop')}
            </p>
            {profile.coverImageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile.coverImageUrl}
                alt=""
                style={{
                  width: '100%',
                  maxHeight: 220,
                  objectFit: 'cover',
                  borderRadius: 12,
                  display: 'block',
                  marginTop: 12,
                }}
              />
            )}
            <FieldRow
              label={redeemText(locale, 'profileDisplayName')}
              value={profile.displayName || exhibitor.name}
            />
            <FieldRow
              label={redeemText(locale, 'profileAddress')}
              value={profile.address || redeemText(locale, 'profileNotSetValue')}
            />
            <FieldRow
              label={redeemText(locale, 'profilePhone')}
              value={profile.phone || redeemText(locale, 'profileNotSetValue')}
            />
            <FieldRow
              label={redeemText(locale, 'profileHours')}
              value={profile.hoursText || redeemText(locale, 'profileNotSetValue')}
            />
            <FieldRow
              label={redeemText(locale, 'profileMenuName')}
              value={profile.menuName || redeemText(locale, 'profileNotSetValue')}
            />
            <FieldRow
              label={redeemText(locale, 'profileMenuDescription')}
              value={
                profile.menuDescription ||
                redeemText(locale, 'profileNotSetValue')
              }
            />
            <FieldRow
              label={redeemText(locale, 'profileDescription')}
              value={profile.description || redeemText(locale, 'profileNotSetValue')}
            />
            {profile.photoUrls.length > 0 && (
              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                {profile.photoUrls.map((url) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={url}
                    src={url}
                    alt=""
                    style={{
                      width: 100,
                      height: 75,
                      objectFit: 'cover',
                      borderRadius: 10,
                      border: '1px solid #e2e8f0',
                      display: 'block',
                    }}
                  />
                ))}
              </div>
            )}
            {profile.freeDish && (
              <FieldRow
                label={redeemText(locale, 'profileFreeDishTitle')}
                value={`${profile.freeDish.name}${profile.freeDish.description ? `\n${profile.freeDish.description}` : ''}`}
              />
            )}
            {profile.loginReward && (
              <FieldRow
                label={redeemText(locale, 'profileLoginRewardTitle')}
                value={`${profile.loginReward.name}${profile.loginReward.description ? `\n${profile.loginReward.description}` : ''}`}
              />
            )}
            {profile.links.length > 0 && (
              <FieldRow
                label={redeemText(locale, 'profileLinks')}
                value={profile.links
                  .map((link) => `${link.label}: ${link.url}`)
                  .join('\n')}
              />
            )}
            {shopPageStyle === 'lp' && hasShopLpContent(shopLpPage) && (
              <div style={{ marginTop: 16 }}>
                <ShopLpPageView
                  eventId={eventId}
                  locale={locale}
                  eventName={eventName}
                  shop={{
                    exhibitorId: exhibitor.id,
                    name: exhibitor.name,
                    kind: 'shop',
                    checkpointNumber: null,
                    profile,
                    lpPage: shopLpPage,
                    pageStyle: shopPageStyle,
                    topFeatured: false,
                  }}
                  coupons={(shopCoupons?.coupons ?? [])
                    .filter((coupon) => coupon.active)
                    .map((coupon) => ({
                      id: coupon.id,
                      title: coupon.title,
                      description: coupon.description,
                    }))}
                  preview
                />
              </div>
            )}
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
                checked={profile.published}
                disabled={busy}
                onChange={(e) => void handleTogglePublished(e.target.checked)}
                style={{ width: 18, height: 18 }}
              />
              {redeemText(locale, 'profilePublished')}
            </label>
            {message && (
              <p
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  color: messageOk ? '#15803d' : '#b91c1c',
                  marginTop: 12,
                }}
              >
                {message}
              </p>
            )}
          </section>
            </>
          )}

          {!isAdvertiser && placement && (placement.freeMode || placement.featured || placement.available) && (
            <section style={{ ...cardStyle, padding: 16, marginTop: 16 }}>
              <h2 style={{ fontSize: 16.5, fontWeight: 800, margin: 0 }}>
                {redeemText(locale, 'topPlacementTitle')}
              </h2>
              {placement.freeMode ? (
                placement.optedIn ? (
                  <>
                    <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                      {redeemText(locale, 'topPlacementOptedInNote')}
                    </p>
                    <button
                      onClick={() => void handlePlacementOptIn(false)}
                      disabled={placementBusy}
                      style={{
                        marginTop: 12,
                        padding: '9px 16px',
                        fontSize: 13.5,
                        fontWeight: 700,
                        borderRadius: 10,
                        border: '1px solid #fca5a5',
                        backgroundColor: '#ffffff',
                        color: '#b91c1c',
                        cursor: 'pointer',
                        opacity: placementBusy ? 0.6 : 1,
                      }}
                    >
                      {redeemText(locale, 'topPlacementOptOutButton')}
                    </button>
                  </>
                ) : (
                  <>
                    <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                      {redeemText(locale, 'topPlacementOptInNote')}
                    </p>
                    <p style={{ fontSize: 15, fontWeight: 800, marginTop: 8 }}>
                      {redeemText(locale, 'freePriceLabel')}
                    </p>
                    <button
                      onClick={() => void handlePlacementOptIn(true)}
                      disabled={placementBusy}
                      style={{ ...primaryButtonStyle, marginTop: 12, opacity: placementBusy ? 0.6 : 1 }}
                    >
                      {redeemText(locale, 'topPlacementOptInButton')}
                    </button>
                  </>
                )
              ) : placement.featured ? (
                <>
                  <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                    {placement.status === 'past_due'
                      ? redeemText(locale, 'topPlacementPastDueNote')
                      : redeemText(locale, 'topPlacementFeaturedNote')}
                  </p>
                  <button
                    onClick={() => void handlePlacementCancel()}
                    disabled={placementBusy}
                    style={{
                      marginTop: 12,
                      padding: '9px 16px',
                      fontSize: 13.5,
                      fontWeight: 700,
                      borderRadius: 10,
                      border: '1px solid #fca5a5',
                      backgroundColor: '#ffffff',
                      color: '#b91c1c',
                      cursor: 'pointer',
                      opacity: placementBusy ? 0.6 : 1,
                    }}
                  >
                    {redeemText(locale, 'topPlacementCancelButton')}
                  </button>
                </>
              ) : (
                <>
                  <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                    {redeemText(locale, 'topPlacementNote')}
                  </p>
                  {placement.price !== null && (
                    <p style={{ fontSize: 15, fontWeight: 800, marginTop: 8 }}>
                      {placement.price === 0
                        ? redeemText(locale, 'freePriceLabel')
                        : redeemText(locale, 'topPlacementPrice', {
                            price: placement.price.toLocaleString('ja-JP'),
                          })}
                    </p>
                  )}
                  <button
                    onClick={() => void handlePlacementSubscribe()}
                    disabled={placementBusy}
                    style={{ ...primaryButtonStyle, marginTop: 12, opacity: placementBusy ? 0.6 : 1 }}
                  >
                    {redeemText(locale, 'topPlacementSubscribeButton')}
                  </button>
                </>
              )}
              {placementMessage && (
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 12 }}>
                  {placementMessage}
                </p>
              )}
            </section>
          )}

          {isAdvertiser && (
            <section style={{ ...cardStyle, padding: 16, marginTop: 16 }}>
              <h2 style={{ fontSize: 16.5, fontWeight: 800, margin: 0 }}>
                {redeemText(locale, 'advertiserPageTitle')}
              </h2>
              <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8, lineHeight: 1.7 }}>
                {redeemText(locale, 'advertiserPageNote')}
              </p>
              <p style={{ marginTop: 8 }}>
                <a
                  href={`/e/${eventId}/advertiser/${exhibitor.id}`}
                  style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET }}
                >
                  {redeemText(locale, 'viewAdvertiserPage')}
                </a>
                {' / '}
                <a
                  href={`/e/${eventId}/ads/${exhibitor.id}`}
                  style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET }}
                >
                  {redeemText(locale, 'viewAdPage')}
                </a>
              </p>
              <p style={{ marginTop: 4 }}>
                <a
                  href={specialSiteAdvertiserUrl(eventId, exhibitor.id)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET }}
                >
                  {redeemText(locale, 'viewAdvertiserPage')} ↗
                </a>
                {' / '}
                <a
                  href={specialSiteAdUrl(eventId, exhibitor.id)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET }}
                >
                  {redeemText(locale, 'viewAdPage')} ↗
                </a>
              </p>
              <div
                style={{
                  borderTop: '1px solid #e2e8f0',
                  marginTop: 16,
                  paddingTop: 16,
                }}
              >
                <h3 style={{ fontSize: 15, fontWeight: 800, margin: 0 }}>
                  {redeemText(locale, 'aiKeySectionTitle')}
                </h3>
                <ExhibitorAiKeySection
                  eventId={eventId}
                  locale={locale}
                  callApi={callApi}
                  kind="advertiser"
                />
              </div>
              <div
                style={{
                  borderTop: '1px solid #e2e8f0',
                  marginTop: 16,
                  paddingTop: 4,
                }}
              >
                <p style={{ fontSize: 12.5, color: '#64748b', margin: '10px 0 0' }}>
                  {redeemText(locale, 'profilePreviewNoteAdvertiser')}
                </p>
                {advertiserForm.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={advertiserForm.imageUrl}
                    alt=""
                    style={{
                      width: '100%',
                      maxHeight: 200,
                      objectFit: 'cover',
                      borderRadius: 12,
                      display: 'block',
                      marginTop: 12,
                    }}
                  />
                )}
                <FieldRow
                  label={redeemText(locale, 'advertiserDescriptionLabel')}
                  value={
                    advertiserForm.description ||
                    redeemText(locale, 'profileNotSetValue')
                  }
                />
                <FieldRow
                  label={redeemText(locale, 'advertiserLinkLabel')}
                  value={
                    advertiserForm.linkUrl ||
                    redeemText(locale, 'profileNotSetValue')
                  }
                />
              </div>
              <div style={{ marginTop: 16 }}>
                <p style={{ fontSize: 13, fontWeight: 600, margin: '0 0 8px' }}>
                  {redeemText(locale, 'pageStyleLabel')}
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
                    name="advertiser-page-style"
                    checked={pageStyle === 'basic'}
                    disabled={advertiserBusy}
                    onChange={() => void handlePageStyleChange('basic')}
                    style={{ width: 17, height: 17 }}
                  />
                  {redeemText(locale, 'pageStyleBasic')}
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
                    name="advertiser-page-style"
                    checked={pageStyle === 'lp'}
                    disabled={advertiserBusy}
                    onChange={() => void handlePageStyleChange('lp')}
                    style={{ width: 17, height: 17 }}
                  />
                  {redeemText(locale, 'pageStyleLp')}
                </label>
                <p style={{ fontSize: 12, color: '#64748b', margin: '8px 0 0' }}>
                  {redeemText(locale, 'pageStyleNote')}
                </p>
              </div>
              {advertiserMessage && (
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 12 }}>
                  {advertiserMessage}
                </p>
              )}

              <div
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: '12px 14px 14px',
                  marginTop: 18,
                }}
              >
                <p style={{ fontSize: 13, fontWeight: 700, margin: 0 }}>
                  {redeemText(locale, 'adPreviewTitle')}
                </p>
                {(shopAd?.ad.pending ?? shopAd?.ad.live)?.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={(shopAd?.ad.pending ?? shopAd?.ad.live)?.imageUrl ?? ''}
                    alt={(shopAd?.ad.pending ?? shopAd?.ad.live)?.title ?? ''}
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
                  {(shopAd?.ad.pending ?? shopAd?.ad.live)?.title ?? ''}
                </p>
                {(shopAd?.ad.pending ?? shopAd?.ad.live)?.text && (
                  <p style={{ fontSize: 14, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
                    {(shopAd?.ad.pending ?? shopAd?.ad.live)?.text}
                  </p>
                )}
              </div>

              <div
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: '12px 14px 14px',
                  marginTop: 14,
                }}
              >
                <p style={{ fontSize: 13, fontWeight: 700, margin: 0 }}>
                  {redeemText(locale, 'advertiserPreviewTitle')}
                </p>
                <LpReveal enabled={pageStyle === 'lp'}>
                  {advertiserForm.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={advertiserForm.imageUrl}
                      alt={exhibitor.name}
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
                    {exhibitor.name}
                  </p>
                  {advertiserForm.description && (
                    <p style={{ fontSize: 14, margin: '6px 0 0', whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>
                      {advertiserForm.description}
                    </p>
                  )}
                  {advertiserForm.linkUrl && (
                    <p style={{ fontSize: 13, margin: '6px 0 0', wordBreak: 'break-all' }}>
                      {advertiserForm.linkUrl}
                    </p>
                  )}
                </LpReveal>
              </div>
            </section>
          )}

          {shopAd && shopAd.enabled && (
            <section style={{ ...cardStyle, padding: 16, marginTop: 16 }}>
              <h2 style={{ fontSize: 16.5, fontWeight: 800, margin: 0 }}>
                {redeemText(locale, 'adSectionTitle')}
              </h2>
              <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                {redeemText(locale, 'adNote')}
              </p>
              {!shopAd.optionEnabled && (
                <p style={{ fontSize: 13.5, fontWeight: 700, color: '#b91c1c', marginTop: 8 }}>
                  {redeemText(locale, 'adOptionStoppedNote')}
                </p>
              )}
              {shopAd.freeMode ? (
                <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                  {redeemText(locale, 'adFreeNote')}
                </p>
              ) : shopAd.subscribed ? (
                <>
                  <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                    {shopAd.status === 'past_due'
                      ? redeemText(locale, 'adPastDueNote')
                      : redeemText(locale, 'adSubscribedNote')}
                  </p>
                  <button
                    onClick={() => void handleAdCancel()}
                    disabled={adBusy}
                    style={{
                      marginTop: 12,
                      padding: '9px 16px',
                      fontSize: 13.5,
                      fontWeight: 700,
                      borderRadius: 10,
                      border: '1px solid #fca5a5',
                      backgroundColor: '#ffffff',
                      color: '#b91c1c',
                      cursor: 'pointer',
                      opacity: adBusy ? 0.6 : 1,
                    }}
                  >
                    {redeemText(locale, 'adCancelButton')}
                  </button>
                </>
              ) : shopAd.available ? (
                <>
                  {shopAd.price !== null && (
                    <p style={{ fontSize: 15, fontWeight: 800, marginTop: 8 }}>
                      {shopAd.price === 0
                        ? redeemText(locale, 'freePriceLabel')
                        : redeemText(locale, 'adPrice', {
                            price: shopAd.price.toLocaleString('ja-JP'),
                          })}
                    </p>
                  )}
                  <button
                    onClick={() => void handleAdSubscribe()}
                    disabled={adBusy}
                    style={{ ...primaryButtonStyle, marginTop: 12, opacity: adBusy ? 0.6 : 1 }}
                  >
                    {redeemText(locale, 'adSubscribeButton')}
                  </button>
                </>
              ) : null}

              <div
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: '12px 14px 14px',
                  marginTop: 16,
                }}
              >
                <p style={{ fontSize: 13, fontWeight: 600, margin: 0 }}>
                  {redeemText(locale, 'adFormTitle')}
                </p>
                <p style={{ fontSize: 12, color: '#64748b', margin: '6px 0 0' }}>
                  {redeemText(locale, 'adFormNote')}
                </p>
                <p style={{ fontSize: 12.5, fontWeight: 700, color: VIOLET, margin: '10px 0 0' }}>
                  {shopAd.ad.pending
                    ? redeemText(locale, 'adStatusPending')
                    : shopAd.ad.live
                      ? redeemText(locale, 'adStatusLive')
                      : shopAd.ad.lastRejectedAt
                        ? redeemText(locale, 'adStatusRejected')
                        : redeemText(locale, 'adStatusNone')}
                </p>
                {isAdvertiser ? (
                  <>
                    {(shopAd.ad.pending ?? shopAd.ad.live) && (
                      <div style={{ marginTop: 12 }}>
                        {(shopAd.ad.pending ?? shopAd.ad.live)?.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={(shopAd.ad.pending ?? shopAd.ad.live)?.imageUrl ?? ''}
                            alt=""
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
                          {(shopAd.ad.pending ?? shopAd.ad.live)?.title}
                        </p>
                        {(shopAd.ad.pending ?? shopAd.ad.live)?.text && (
                          <p style={{ fontSize: 14, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
                            {(shopAd.ad.pending ?? shopAd.ad.live)?.text}
                          </p>
                        )}
                      </div>
                    )}
                    <p
                      style={{
                        fontSize: 13.5,
                        color: '#475569',
                        lineHeight: 1.7,
                        marginTop: 16,
                        padding: '12px 14px',
                        borderRadius: 12,
                        backgroundColor: '#f8fafc',
                        border: '1px solid #e2e8f0',
                      }}
                    >
                      {redeemText(locale, 'adEditViaAiNote')}
                    </p>
                  </>
                ) : (
                  <>
                <label style={labelStyle}>
                  {redeemText(locale, 'adTitleLabel')}
                  <input
                    style={inputStyle}
                    maxLength={40}
                    value={adForm.title}
                    onChange={(e) =>
                      setAdForm((current) => ({ ...current, title: e.target.value }))
                    }
                  />
                </label>
                <label style={labelStyle}>
                  {redeemText(locale, 'adTextLabel')}
                  <textarea
                    style={{ ...inputStyle, minHeight: 72 }}
                    maxLength={200}
                    value={adForm.text}
                    onChange={(e) =>
                      setAdForm((current) => ({ ...current, text: e.target.value }))
                    }
                  />
                </label>
                <label style={labelStyle}>
                  {redeemText(locale, 'adLinkLabel')}
                  <input
                    style={inputStyle}
                    type="url"
                    placeholder="https://"
                    value={adForm.linkUrl ?? ''}
                    onChange={(e) =>
                      setAdForm((current) => ({
                        ...current,
                        linkUrl: e.target.value ? e.target.value : null,
                      }))
                    }
                  />
                </label>
                <p style={{ fontSize: 13, fontWeight: 600, margin: '14px 0 0' }}>
                  {redeemText(locale, 'adImageLabel')}
                </p>
                {adForm.imageUrl ? (
                  <div style={{ width: 160, marginTop: 10 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={adForm.imageUrl}
                      alt=""
                      style={{
                        width: 160,
                        height: 100,
                        objectFit: 'cover',
                        borderRadius: 10,
                        border: '1px solid #e2e8f0',
                        display: 'block',
                      }}
                    />
                    <button
                      onClick={() =>
                        setAdForm((current) => ({ ...current, imageUrl: null }))
                      }
                      style={{
                        width: '100%',
                        marginTop: 6,
                        padding: '5px 0',
                        fontSize: 12.5,
                        fontWeight: 600,
                        borderRadius: 8,
                        border: '1px solid #fca5a5',
                        backgroundColor: '#ffffff',
                        color: '#b91c1c',
                        cursor: 'pointer',
                      }}
                    >
                      {redeemText(locale, 'profilePhotoRemove')}
                    </button>
                  </div>
                ) : (
                  <label
                    style={{
                      display: 'inline-block',
                      marginTop: 10,
                      padding: '10px 16px',
                      fontSize: 14,
                      fontWeight: 700,
                      borderRadius: 10,
                      border: `1px solid ${VIOLET}`,
                      color: VIOLET,
                      backgroundColor: '#ffffff',
                      cursor: adPhotoUploading ? 'wait' : 'pointer',
                      opacity: adPhotoUploading ? 0.6 : 1,
                    }}
                  >
                    {redeemText(locale, 'profilePhotoAdd')}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      style={{ display: 'none' }}
                      disabled={adPhotoUploading}
                      onChange={(e) => {
                        void handleAdPhotoSelect(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
                <button
                  onClick={() => void handleAdSubmit()}
                  disabled={adBusy || !shopAd.optionEnabled}
                  style={{ ...primaryButtonStyle, marginTop: 16, opacity: adBusy || !shopAd.optionEnabled ? 0.6 : 1 }}
                >
                  {redeemText(locale, 'adSubmitButton')}
                </button>
                  </>
                )}
              </div>
              {adMessage && (
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 12 }}>
                  {adMessage}
                </p>
              )}
            </section>
          )}
          {!isAdvertiser && !placement?.featured && !placement?.available && placementMessage && (
            <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 16 }}>
              {placementMessage}
            </p>
          )}

          {!isAdvertiser && chargeMessage && (
            <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 16 }}>
              {chargeMessage}
            </p>
          )}

          {!isAdvertiser && shopCoupons && (
            <section style={{ ...cardStyle, padding: 16, marginTop: 16 }}>
              <h2 style={{ fontSize: 16.5, fontWeight: 800, margin: 0 }}>
                {redeemText(locale, 'couponIssueTitle')}
              </h2>
              <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                {redeemText(locale, 'couponIssueNote')}
              </p>
              <p style={{ fontSize: 15, fontWeight: 800, marginTop: 8 }}>
                {shopCoupons.fee > 0
                  ? redeemText(locale, 'couponIssueFee', {
                      price: shopCoupons.fee.toLocaleString('ja-JP'),
                    })
                  : redeemText(locale, 'freePriceLabel')}
              </p>
              {shopCoupons.fee > 0 && (
                <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>
                  {redeemText(locale, 'couponIssuePaidNote')}
                </p>
              )}
              {shopCoupons.couponSettings?.enabled === false ? (
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 12 }}>
                  {redeemText(locale, 'couponPostingDisabledNotice')}
                </p>
              ) : shopCoupons.couponSettings?.mode === 'paid' &&
                shopCoupons.couponPaid !== true ? (
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 12 }}>
                  {redeemText(locale, 'couponPostingUnpaidNotice')}
                </p>
              ) : (
                <>
              <label style={labelStyle}>
                {redeemText(locale, 'couponTitleLabel')}
                <input
                  style={inputStyle}
                  type="text"
                  value={couponForm.title}
                  onChange={(e) =>
                    setCouponForm((current) => ({ ...current, title: e.target.value }))
                  }
                />
              </label>
              <label style={labelStyle}>
                {redeemText(locale, 'couponDescriptionLabel')}
                <textarea
                  style={{ ...inputStyle, minHeight: 64 }}
                  value={couponForm.description}
                  onChange={(e) =>
                    setCouponForm((current) => ({
                      ...current,
                      description: e.target.value,
                    }))
                  }
                />
              </label>
              <label style={labelStyle}>
                {redeemText(locale, 'couponKeywordsLabel')}
                <input
                  style={inputStyle}
                  type="text"
                  value={couponForm.keywords}
                  onChange={(e) =>
                    setCouponForm((current) => ({
                      ...current,
                      keywords: e.target.value,
                    }))
                  }
                />
              </label>
              <label style={labelStyle}>
                {redeemText(locale, 'couponClaimFromLabel')}
                <input
                  style={inputStyle}
                  type="date"
                  value={couponForm.claimFrom}
                  onChange={(e) =>
                    setCouponForm((current) => ({ ...current, claimFrom: e.target.value }))
                  }
                />
              </label>
              <label style={labelStyle}>
                {redeemText(locale, 'couponClaimUntilLabel')}
                <input
                  style={inputStyle}
                  type="date"
                  value={couponForm.claimUntil}
                  onChange={(e) =>
                    setCouponForm((current) => ({ ...current, claimUntil: e.target.value }))
                  }
                />
              </label>
              <label style={labelStyle}>
                {redeemText(locale, 'couponUseFromLabel')}
                <input
                  style={inputStyle}
                  type="date"
                  value={couponForm.useFrom}
                  onChange={(e) =>
                    setCouponForm((current) => ({ ...current, useFrom: e.target.value }))
                  }
                />
              </label>
              <label style={labelStyle}>
                {redeemText(locale, 'couponUseUntilLabel')}
                <input
                  style={inputStyle}
                  type="date"
                  value={couponForm.useUntil}
                  onChange={(e) =>
                    setCouponForm((current) => ({ ...current, useUntil: e.target.value }))
                  }
                />
              </label>
              <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>
                {redeemText(locale, 'couponWindowNote')}
              </p>
              <button
                onClick={() => void handleCouponCreate()}
                disabled={couponBusy || !couponForm.title.trim()}
                style={{
                  ...primaryButtonStyle,
                  marginTop: 16,
                  opacity: couponBusy || !couponForm.title.trim() ? 0.6 : 1,
                }}
              >
                {redeemText(locale, 'couponIssueButton')}
              </button>
                </>
              )}
              {couponMessage && (
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 12 }}>
                  {couponMessage}
                </p>
              )}
              {shopCoupons.coupons.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <h3 style={{ fontSize: 14, fontWeight: 800, margin: 0 }}>
                    {redeemText(locale, 'ownCouponsTitle')}
                  </h3>
                  {shopCoupons.coupons.map((coupon) => (
                    <div
                      key={coupon.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                        borderTop: '1px solid #e2e8f0',
                        paddingTop: 10,
                        marginTop: 10,
                      }}
                    >
                      <span style={{ fontSize: 14, fontWeight: 700 }}>{coupon.title}</span>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: '#ffffff',
                          backgroundColor:
                            coupon.approvalStatus === 'rejected'
                              ? '#dc2626'
                              : coupon.approvalStatus === 'pending'
                                ? '#b45309'
                                : coupon.paymentPending
                                  ? '#b45309'
                                  : coupon.active
                                    ? '#16a34a'
                                    : shopCoupons.couponSettings?.mode === 'paid' &&
                                        shopCoupons.couponPaid !== true
                                      ? '#b45309'
                                      : '#6b7280',
                          borderRadius: 6,
                          padding: '2px 8px',
                        }}
                      >
                        {coupon.approvalStatus === 'rejected'
                          ? redeemText(locale, 'couponStatusRejected')
                          : coupon.approvalStatus === 'pending'
                            ? redeemText(locale, 'couponStatusAwaitingApproval')
                            : coupon.paymentPending
                              ? redeemText(locale, 'couponStatusUnpaid')
                              : coupon.active
                                ? redeemText(locale, 'couponStatusActive')
                                : shopCoupons.couponSettings?.mode === 'paid' &&
                                    shopCoupons.couponPaid !== true
                                  ? redeemText(locale, 'couponStatusUnpaidEntitlement')
                                  : redeemText(locale, 'couponStatusInactive')}
                      </span>
                      {coupon.paymentPending && (
                        <button
                          onClick={() => void handleCouponPay(coupon.id)}
                          disabled={couponBusy}
                          style={{
                            marginLeft: 'auto',
                            padding: '7px 14px',
                            fontSize: 13,
                            fontWeight: 700,
                            borderRadius: 10,
                            border: 'none',
                            backgroundColor: VIOLET,
                            color: '#ffffff',
                            cursor: 'pointer',
                            opacity: couponBusy ? 0.6 : 1,
                          }}
                        >
                          {redeemText(locale, 'chargePayButton')}
                        </button>
                      )}
                      <button
                        onClick={() => handleStartEditCoupon(coupon)}
                        disabled={couponBusy}
                        style={{
                          marginLeft: coupon.paymentPending ? 0 : 'auto',
                          padding: '7px 14px',
                          fontSize: 13,
                          fontWeight: 700,
                          borderRadius: 10,
                          border: '1px solid #cbd5e1',
                          backgroundColor: '#ffffff',
                          color: '#475569',
                          cursor: 'pointer',
                          opacity: couponBusy ? 0.6 : 1,
                        }}
                      >
                        {redeemText(locale, 'couponEditButton')}
                      </button>
                      <button
                        onClick={() => void handleDeleteCoupon(coupon)}
                        disabled={couponBusy}
                        style={{
                          padding: '7px 14px',
                          fontSize: 13,
                          fontWeight: 700,
                          borderRadius: 10,
                          border: '1px solid #fca5a5',
                          backgroundColor: '#ffffff',
                          color: '#b91c1c',
                          cursor: 'pointer',
                          opacity: couponBusy ? 0.6 : 1,
                        }}
                      >
                        {redeemText(locale, 'couponDeleteButton')}
                      </button>
                      {editingCoupon?.id === coupon.id && (
                        <div style={{ flexBasis: '100%', marginTop: 4 }}>
                          <label style={labelStyle}>
                            {redeemText(locale, 'couponTitleLabel')}
                            <input
                              style={inputStyle}
                              type="text"
                              value={couponEditForm.title}
                              onChange={(e) =>
                                setCouponEditForm((current) => ({
                                  ...current,
                                  title: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <label style={labelStyle}>
                            {redeemText(locale, 'couponDescriptionLabel')}
                            <textarea
                              style={{ ...inputStyle, minHeight: 64 }}
                              value={couponEditForm.description}
                              onChange={(e) =>
                                setCouponEditForm((current) => ({
                                  ...current,
                                  description: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <label style={labelStyle}>
                            {redeemText(locale, 'couponKeywordsLabel')}
                            <input
                              style={inputStyle}
                              type="text"
                              value={couponEditForm.keywords}
                              onChange={(e) =>
                                setCouponEditForm((current) => ({
                                  ...current,
                                  keywords: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <label style={labelStyle}>
                            {redeemText(locale, 'couponClaimFromLabel')}
                            <input
                              style={inputStyle}
                              type="date"
                              value={couponEditForm.claimFrom}
                              onChange={(e) =>
                                setCouponEditForm((current) => ({
                                  ...current,
                                  claimFrom: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <label style={labelStyle}>
                            {redeemText(locale, 'couponClaimUntilLabel')}
                            <input
                              style={inputStyle}
                              type="date"
                              value={couponEditForm.claimUntil}
                              onChange={(e) =>
                                setCouponEditForm((current) => ({
                                  ...current,
                                  claimUntil: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <label style={labelStyle}>
                            {redeemText(locale, 'couponUseFromLabel')}
                            <input
                              style={inputStyle}
                              type="date"
                              value={couponEditForm.useFrom}
                              onChange={(e) =>
                                setCouponEditForm((current) => ({
                                  ...current,
                                  useFrom: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <label style={labelStyle}>
                            {redeemText(locale, 'couponUseUntilLabel')}
                            <input
                              style={inputStyle}
                              type="date"
                              value={couponEditForm.useUntil}
                              onChange={(e) =>
                                setCouponEditForm((current) => ({
                                  ...current,
                                  useUntil: e.target.value,
                                }))
                              }
                            />
                          </label>
                          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                            <button
                              onClick={() => void handleSaveCoupon()}
                              disabled={couponBusy || !couponEditForm.title.trim()}
                              style={{
                                flex: 1,
                                padding: '12px 16px',
                                fontWeight: 700,
                                fontSize: 14,
                                backgroundColor: VIOLET,
                                color: '#ffffff',
                                border: 'none',
                                borderRadius: 12,
                                cursor: 'pointer',
                                opacity:
                                  couponBusy || !couponEditForm.title.trim() ? 0.6 : 1,
                              }}
                            >
                              {redeemText(locale, 'couponSaveButton')}
                            </button>
                            <button
                              onClick={() => setEditingCoupon(null)}
                              disabled={couponBusy}
                              style={{
                                flex: 1,
                                padding: '12px 16px',
                                fontWeight: 700,
                                fontSize: 14,
                                backgroundColor: '#ffffff',
                                color: '#475569',
                                border: '1px solid #cbd5e1',
                                borderRadius: 12,
                                cursor: 'pointer',
                              }}
                            >
                              {redeemText(locale, 'couponCancelButton')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {!isAdvertiser && shopPushRequests && (
            <section style={{ ...cardStyle, padding: 16, marginTop: 16 }}>
              <h2 style={{ fontSize: 16.5, fontWeight: 800, margin: 0 }}>
                {redeemText(locale, 'pushRequestTitle')}
              </h2>
              <p style={{ fontSize: 13.5, color: '#334155', marginTop: 8 }}>
                {redeemText(locale, 'pushRequestNote')}
              </p>
              <p style={{ fontSize: 15, fontWeight: 800, marginTop: 8 }}>
                {shopPushRequests.fee > 0
                  ? redeemText(locale, 'pushRequestFee', {
                      price: shopPushRequests.fee.toLocaleString('ja-JP'),
                    })
                  : redeemText(locale, 'freePriceLabel')}
              </p>
              {shopPushRequests.fee > 0 && (
                <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>
                  {redeemText(locale, 'pushRequestPaidNote')}
                </p>
              )}
              <label style={labelStyle}>
                {redeemText(locale, 'pushTitleLabel')}
                <input
                  style={inputStyle}
                  type="text"
                  value={pushForm.title}
                  onChange={(e) =>
                    setPushForm((current) => ({ ...current, title: e.target.value }))
                  }
                />
              </label>
              <label style={labelStyle}>
                {redeemText(locale, 'pushBodyLabel')}
                <textarea
                  style={{ ...inputStyle, minHeight: 80 }}
                  value={pushForm.body}
                  onChange={(e) =>
                    setPushForm((current) => ({ ...current, body: e.target.value }))
                  }
                />
              </label>
              <button
                onClick={() => void handlePushRequestCreate()}
                disabled={pushBusy || !pushForm.title.trim() || !pushForm.body.trim()}
                style={{
                  ...primaryButtonStyle,
                  marginTop: 16,
                  opacity:
                    pushBusy || !pushForm.title.trim() || !pushForm.body.trim()
                      ? 0.6
                      : 1,
                }}
              >
                {redeemText(locale, 'pushRequestButton')}
              </button>
              {pushMessage && (
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#334155', marginTop: 12 }}>
                  {pushMessage}
                </p>
              )}
              {shopPushRequests.requests.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <h3 style={{ fontSize: 14, fontWeight: 800, margin: 0 }}>
                    {redeemText(locale, 'ownPushRequestsTitle')}
                  </h3>
                  {shopPushRequests.requests.map((request) => (
                    <div
                      key={request.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                        borderTop: '1px solid #e2e8f0',
                        paddingTop: 10,
                        marginTop: 10,
                      }}
                    >
                      <span style={{ fontSize: 14, fontWeight: 700 }}>{request.title}</span>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: '#ffffff',
                          backgroundColor:
                            request.status === 'unpaid'
                              ? '#b45309'
                              : request.status === 'pending'
                                ? '#d97706'
                                : request.status === 'sent'
                                  ? '#16a34a'
                                  : request.status === 'rejected'
                                    ? '#6b7280'
                                    : '#b91c1c',
                          borderRadius: 6,
                          padding: '2px 8px',
                        }}
                      >
                        {request.status === 'unpaid'
                          ? redeemText(locale, 'pushStatusUnpaid')
                          : request.status === 'pending'
                            ? redeemText(locale, 'pushStatusPending')
                            : request.status === 'sent'
                              ? redeemText(locale, 'pushStatusSent')
                              : request.status === 'rejected'
                                ? redeemText(locale, 'pushStatusRejected')
                                : redeemText(locale, 'pushStatusFailed')}
                      </span>
                      {request.status === 'unpaid' && (
                        <button
                          onClick={() => void handlePushRequestPay(request.id)}
                          disabled={pushBusy}
                          style={{
                            marginLeft: 'auto',
                            padding: '7px 14px',
                            fontSize: 13,
                            fontWeight: 700,
                            borderRadius: 10,
                            border: 'none',
                            backgroundColor: VIOLET,
                            color: '#ffffff',
                            cursor: 'pointer',
                            opacity: pushBusy ? 0.6 : 1,
                          }}
                        >
                          {redeemText(locale, 'chargePayButton')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
      <PoweredByFooter />
    </main>
  );
}
