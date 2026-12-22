'use client';

// components/VisitorAuthenticatorLink.tsx
// Authenticator 連携の入口（参加者画面）。
//
// 本家（Push-taro本体）の AuthenticatorLink と同じ作法:
//   - トグル1つ＋認証画面（モーダル）1つに統一する。
//       初めての人 … Authenticatorアプリで開く（otpauth）＋6桁コード入力 → 連携が付く
//       機種変更の人 … 復旧ID＋6桁コード入力 → 以前の情報が移動して蘇る
//   - オフにする = 連携の解除（確認を挟み、サーバー側の種を削除する）
//   - 連携は任意。登録フローには干渉しない（認証の初期化は操作時にだけ行う）。
//
// スタンプラリー側の事情に合わせた点:
//   - 匿名サインインは lib/visitor-session の ensureVisitorUser に一本化する
//     （セッション枠の共用事故を避けるため、ここから直接 signInAnonymously
//     を呼ぶことは絶対にしない）。
//   - SMS 認証（電話番号キー）のプロジェクトでは表示しない（呼び出し側で
//     出し分ける。電話番号が本人キーのため引き継ぎ自体が不要で、匿名
//     サインインで電話認証セッションを上書きする事故も避ける）。
//   - 主色はプロジェクトのテーマ色に合わせ、呼び出し側から accent で受ける。
//   - 文面は4言語辞書（lib/ui-text.ts）から引く。
//   - 引き継ぎが成功したら、閉じる時に画面を読み直す（本人キーが新しい
//     端末のものに切り替わり、登録状態の判定をやり直すため）。
// マイポータルへの1タップ追加（登録済みビューの大きなボタン1つ）:
//   - 未追加 … 「マイポータルに追加」。押すとサーバーが参加先タイルを
//     本家へ送り（POST /api/portal/add）、返ってきた入口 URL へ遷移する。
//     本家で既存の共通会員へ紐付く／無ければ作られ、追加完了の確認が
//     ポータル画面に出る。
//   - 追加済み … 「マイポータルに追加済み」。押すとポータルが開く。
//   - 追加済みかどうかはサーバーの控え（GET /api/portal/add）で判定し、
//     端末側の保存では判定しない。未登録ビューでは従来どおり
//     「ポータルを開く」（引き継ぎ・連携の入口）。
//
//   - 共通ポータルで連携済みの人は「連携済み（ポータル）」表示に切り替え、
//     この製品での連携手順は出さない（ポータルで1回連携すれば全製品が
//     自動で対象）。未連携の人にはポータルで連携する案内も添える。
//     引き継ぎはポータルの復旧IDでも通る（サーバー側で判定）。
import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { uiText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';

const DEFAULT_ACCENT = '#8B5E34';
const ON_GREEN = '#16a34a';

type Props = {
  locale: Locale;
  /** registered: 登録済みビュー用（案内文つき） / unregistered: 登録前用（引き継ぎ入口のみ） */
  mode: 'registered' | 'unregistered';
  /** この参加先のプロジェクトID（マイポータルへの追加対象） */
  eventId: string;
  /** 主色（プロジェクトのテーマ色。CSS 変数文字列も可） */
  accent?: string;
};

type LinkState = 'loading' | 'off' | 'on';
type Branch = 'link' | 'recover';

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 2px 10px rgba(15, 23, 42, 0.07)',
  padding: 16,
  marginTop: 16,
  textAlign: 'left',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: 12,
  textAlign: 'center',
  fontSize: 17,
  letterSpacing: 2,
  border: '1px solid #cbd5e1',
  borderRadius: 12,
  backgroundColor: '#f8fafc',
  outline: 'none',
  boxSizing: 'border-box',
};

const primaryButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '12px 0',
  color: '#ffffff',
  fontWeight: 700,
  border: 'none',
  borderRadius: 12,
  fontSize: 14,
  cursor: 'pointer',
};

const ghostButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '12px 0',
  backgroundColor: '#f1f5f9',
  color: '#475569',
  fontWeight: 700,
  border: 'none',
  borderRadius: 12,
  fontSize: 14,
  cursor: 'pointer',
};

export function VisitorAuthenticatorLink({ locale, mode, eventId, accent = DEFAULT_ACCENT }: Props) {
  const t = (key: Parameters<typeof uiText>[1], values?: Record<string, string>) =>
    uiText(locale, key, values);

  const [linkState, setLinkState] = useState<LinkState>('loading');
  const [linkedRecoveryId, setLinkedRecoveryId] = useState<string | null>(null);
  // 共通ポータル側の連携状態（status API が返す。確認できない間は false）
  const [portalCovered, setPortalCovered] = useState(false);
  const [portalRecoveryId, setPortalRecoveryId] = useState<string | null>(null);
  const [portalSessionUrl, setPortalSessionUrl] = useState<string | null>(null);
  // マイポータルへ追加済みか（サーバーの控えで判定。null = 取得中・不明）
  const [portalAdded, setPortalAdded] = useState<boolean | null>(null);
  const [portalAddBusy, setPortalAddBusy] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  // 「共通ポータルとは？」の説明の開閉
  const [portalAboutOpen, setPortalAboutOpen] = useState(false);
  // ポータル統合コード（分かれたポータルを1つにまとめる）。
  // 主案内はここで発行してホーム画面のマイポータルに貼る逆向きで、
  // ポータル側で出したコードの入力は予備として下に残す。
  const [portalMergeOpen, setPortalMergeOpen] = useState(false);
  const [portalMergeIssuedCode, setPortalMergeIssuedCode] = useState('');
  const [portalMergeIssueBusy, setPortalMergeIssueBusy] = useState(false);
  const [portalMergeCopied, setPortalMergeCopied] = useState(false);
  const [portalMergeCode, setPortalMergeCode] = useState('');
  const [portalMergeBusy, setPortalMergeBusy] = useState(false);
  const [portalMergeMessage, setPortalMergeMessage] = useState('');
  const [portalMergeError, setPortalMergeError] = useState('');
  const [branch, setBranch] = useState<Branch>(mode === 'unregistered' ? 'recover' : 'link');
  const [setup, setSetup] = useState<{ recoveryId: string; otpauthUri: string; secretBase32: string } | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  const [justLinkedId, setJustLinkedId] = useState<string | null>(null);
  const [linkCode, setLinkCode] = useState('');
  const [recoverId, setRecoverId] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [doneMessage, setDoneMessage] = useState('');
  const [recovered, setRecovered] = useState(false);

  const [unlinkConfirmOpen, setUnlinkConfirmOpen] = useState(false);

  const identityRef = useRef<Promise<User> | null>(null);

  // 端末の本人セッションを用意する（無ければ端末認証でサインイン）
  const ensureIdentity = (): Promise<User> => {
    if (!identityRef.current) {
      identityRef.current = (async () => {
        const user = await ensureVisitorUser(auth);
        if (!user) throw new Error(t('authGenericError'));
        return user;
      })();
    }
    return identityRef.current;
  };

  const callApi = async (path: string, body: Record<string, unknown> = {}): Promise<any> => {
    const user = await ensureIdentity();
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
      const err = new Error(
        typeof data.error === 'string' && data.error ? data.error : t('authGenericError'),
      ) as Error & { code?: string };
      if (typeof data.code === 'string') err.code = data.code;
      throw err;
    }
    return data;
  };

  // 連携状態の取得（サインイン済みの場合のみ。未サインインならオフ扱い）
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setLinkState('off');
        return;
      }
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/authenticator/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: '{}',
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setLinkState(data.linked ? 'on' : 'off');
          setLinkedRecoveryId(data.recoveryId || null);
          setPortalCovered(data.portalCovered === true);
          setPortalRecoveryId(data.portalRecoveryId || null);
          setPortalSessionUrl(typeof data.portalSessionUrl === 'string' ? data.portalSessionUrl : null);
        } else {
          setLinkState('off');
        }
        // マイポータルへ追加済みか（登録済みビューのボタン表示の正）。
        // 取れなければ不明（null）のままにし、押した時点でサーバーが
        // 判定する（追加は冪等なので二重追加にはならない）。
        if (mode === 'registered') {
          try {
            const addRes = await fetch(
              `/api/portal/add?eventId=${encodeURIComponent(eventId)}`,
              { headers: { Authorization: `Bearer ${token}` } },
            );
            const addData = await addRes.json().catch(() => ({}));
            if (addRes.ok && typeof addData.added === 'boolean') {
              setPortalAdded(addData.added);
            }
          } catch {
            // 状態が取れなくてもボタン自体は使える
          }
        }
      } catch {
        setLinkState('off');
      }
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 認証画面を開く（トグルをオンにした時）
  const openAuthModal = () => {
    setError('');
    setDoneMessage('');
    setJustLinkedId(null);
    setRecovered(false);
    setBranch(mode === 'unregistered' ? 'recover' : 'link');
    setModalOpen(true);
  };

  // 初めての人: QR の準備（モーダル表示中に1回だけ発行する）
  useEffect(() => {
    if (!modalOpen || branch !== 'link' || setup || doneMessage) return;
    let cancelled = false;
    (async () => {
      setBusy(true);
      setError('');
      try {
        const data = await callApi('/api/authenticator/start');
        if (!cancelled) {
          setSetup({ recoveryId: data.recoveryId, otpauthUri: data.otpauthUri, secretBase32: data.secretBase32 });
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalOpen, branch]);

  // セットアップキーのコピー（失敗時は表示中のテキストを選択してもらう）
  const handleCopySecret = async () => {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.secretBase32);
      setSecretCopied(true);
      setTimeout(() => setSecretCopied(false), 2000);
    } catch {
      setSecretCopied(false);
    }
  };

  // 復旧IDのコピー（連携済み表示から。失敗時は表示中のテキストを選択してもらう）
  const handleCopyRecoveryId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setRecoveryCopied(true);
      setTimeout(() => setRecoveryCopied(false), 2000);
    } catch {
      setRecoveryCopied(false);
    }
  };

  const handleConfirmLink = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await callApi('/api/authenticator/confirm', { code: linkCode });
      setLinkState('on');
      setLinkedRecoveryId(data.recoveryId || setup?.recoveryId || null);
      setJustLinkedId(data.recoveryId || setup?.recoveryId || null);
      setDoneMessage(t('authLinkDone'));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await callApi('/api/authenticator/recover', {
        recoveryId: recoverId,
        code: recoverCode,
      });
      setLinkState('on');
      setLinkedRecoveryId(recoverId);
      // ポータルの復旧IDで引き継いだ場合は、ポータル連携済みとして表示する
      if (data?.viaPortal) {
        setPortalCovered(true);
        setPortalRecoveryId(recoverId);
      }
      setRecovered(true);
      setDoneMessage(t('authRecoverDone'));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    setBusy(true);
    setError('');
    try {
      await callApi('/api/authenticator/unlink');
      setLinkState('off');
      setLinkedRecoveryId(null);
      setSetup(null);
      setUnlinkConfirmOpen(false);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = () => {
    if (linkState === 'loading' || busy) return;
    if (linkState === 'on') {
      setError('');
      setUnlinkConfirmOpen(true);
    } else {
      openAuthModal();
    }
  };

  const closeModal = () => {
    setModalOpen(false);
    setLinkCode('');
    setRecoverCode('');
    setError('');
    setJustLinkedId(null);
    // 連携が付かなかった場合は、次に開いた時に連携の種を発行し直す
    if (linkState !== 'on') setSetup(null);
    // 引き継ぎ後は本人キーが切り替わっているため、画面を読み直して
    // 登録状態の判定からやり直す
    if (recovered) window.location.reload();
  };

  // iOS は otpauth リンクを標準の「パスワード」アプリで開くため、
  // Authenticator への登録はセットアップキー入力を主案内にする。
  const isIos =
    typeof navigator !== 'undefined' &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  const isOn = linkState === 'on';
  const [portalError, setPortalError] = useState('');

  // 本人キー付き入口が分かるまでは素のポータル URL を出さない。キー無しで
  // 開くと本家はクッキーが無い場合に別の共通会員を作ってしまうため、
  // 押された時点で取り直してからキー付き入口へ遷移する。
  const handlePortalOpen = (clickEvent: React.MouseEvent<HTMLAnchorElement>) => {
    // 登録済みで未追加（または状態不明）… サーバーに追加を実行させて
    // から、返ってきた入口 URL（追加完了の確認つき）へ遷移する。
    // 追加に失敗したら遷移せず失敗を出す（追加できていないのに
    // ポータルだけ開いて「入っていない」状態にしない）。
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
        const data = await callApi('/api/authenticator/status');
        const url =
          typeof data.portalSessionUrl === 'string' && data.portalSessionUrl
            ? data.portalSessionUrl
            : null;
        if (!url) throw new Error(t('authGenericError'));
        setPortalSessionUrl(url);
        window.location.href = url;
      } catch (err: any) {
        setPortalError(err?.message || t('authGenericError'));
      }
    })();
  };
  // ポータルで連携済みで、この製品自身の連携が無い人（連携手順は出さない）
  // ポータル統合コードの発行（主案内の逆向き）: ここで表示した
  // コードをホーム画面のマイポータルの設定に貼ってもらうと、
  // 貼った側の会員が残り、このプロジェクトもそこへまとまる。
  const handlePortalMergeIssue = () => {
    if (portalMergeIssueBusy) return;
    setPortalMergeIssueBusy(true);
    setPortalMergeError('');
    setPortalMergeMessage('');
    setPortalMergeCopied(false);
    void (async () => {
      try {
        const data = await callApi('/api/portal/merge-code', {
          eventId,
          action: 'issue',
        });
        setPortalMergeIssuedCode(
          typeof data.code === 'string' ? data.code : '',
        );
      } catch (err: any) {
        setPortalMergeError(
          err?.code === 'not_linked'
            ? t('portalMergeNotLinked')
            : t('portalMergeIssueFailed'),
        );
      } finally {
        setPortalMergeIssueBusy(false);
      }
    })();
  };

  const handlePortalMergeCopy = () => {
    if (!portalMergeIssuedCode) return;
    void (async () => {
      try {
        await navigator.clipboard.writeText(portalMergeIssuedCode);
        setPortalMergeCopied(true);
        setPortalMergeError('');
      } catch {
        // コピーできない環境では長押しで写してもらう
        setPortalMergeCopied(false);
        setPortalMergeError(t('portalMergeCopyFailed'));
      }
    })();
  };

  // ポータル統合コードの入力（予備・従来の向き）: 残したいポータル
  // で発行したコードを送り、本人の会員をそちらへ統合する。統合後は
  // このプロジェクトもそのポータルに入るため、追加済み表示に切り替える。
  const handlePortalMerge = () => {
    if (portalMergeBusy || !portalMergeCode.trim()) return;
    setPortalMergeBusy(true);
    setPortalMergeError('');
    setPortalMergeMessage('');
    void (async () => {
      try {
        await callApi('/api/portal/merge-code', {
          eventId,
          code: portalMergeCode.trim(),
        });
        setPortalAdded(true);
        setPortalMergeCode('');
        setPortalMergeMessage(t('portalMergeDone'));
      } catch (err: any) {
        setPortalMergeError(
          err?.code === 'wrong_direction'
            ? t('portalMergeWrongDirection')
            : t('portalMergeFailed'),
        );
      } finally {
        setPortalMergeBusy(false);
      }
    })();
  };

  // ボタンの表示（登録済みビューは追加の状態で出し分ける）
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

  const portalOnly = portalCovered && linkState === 'off';

  return (
    <div style={cardStyle}>
      <h3 style={{ fontWeight: 800, fontSize: 14, margin: '0 0 8px', color: '#1e293b' }}>
        {t('authTitle')}
      </h3>
      <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, margin: '0 0 4px' }}>
        {mode === 'registered' ? t('authIntroRegistered') : t('authIntroUnregistered')}
      </p>
      <p style={{ fontSize: 11, color: '#94a3b8', margin: '0 0 14px' }}>{t('authAppNote')}</p>

      {portalOnly ? (
        <div>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: '#1e293b' }}>{t('authToggleLabel')}</span>
            <span
              style={{
                marginLeft: 8,
                fontSize: 11,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 999,
                backgroundColor: '#dcfce7',
                color: '#15803d',
              }}
            >
              {t('authPortalLinkedBadge')}
            </span>
          </div>
          {portalRecoveryId && (
            <div
              style={{
                backgroundColor: '#faf6f0',
                padding: 14,
                borderRadius: 14,
                marginTop: 12,
                textAlign: 'center',
              }}
            >
              <p
                style={{
                  fontFamily: 'monospace',
                  fontWeight: 800,
                  fontSize: 20,
                  letterSpacing: 2,
                  color: '#1e293b',
                  margin: '0 0 6px',
                  wordBreak: 'break-all',
                }}
              >
                {t('authPortalRecoveryIdLine', { id: portalRecoveryId })}
              </p>
              <p style={{ fontSize: 12, color: '#475569', margin: '0 0 10px' }}>
                {t('authRecoveryIdKeepNote')}
              </p>
              <button
                type="button"
                onClick={() => void handleCopyRecoveryId(portalRecoveryId)}
                style={{
                  ...primaryButtonStyle,
                  backgroundColor: accent,
                  width: 'auto',
                  padding: '10px 20px',
                  fontSize: 13,
                }}
              >
                {recoveryCopied ? t('authCopied') : t('authCopy')}
              </button>
              <p style={{ fontSize: 11, color: '#475569', lineHeight: 1.7, margin: '12px 0 0' }}>
                {t('authRecoveryNeedsBoth')}
              </p>
              <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.7, margin: '6px 0 0' }}>
                {t('authAuthenticatorSyncNote')}
              </p>
            </div>
          )}
          <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, margin: '8px 0 0' }}>
            {t('authPortalLinkedNote')}
          </p>
        </div>
      ) : (
      <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <span style={{ fontSize: 14, fontWeight: 700, color: '#1e293b' }}>{t('authToggleLabel')}</span>
          <span
            style={{
              marginLeft: 8,
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 999,
              backgroundColor: isOn ? '#dcfce7' : '#f1f5f9',
              color: isOn ? '#15803d' : '#64748b',
            }}
          >
            {linkState === 'loading' ? t('authStatusLoading') : isOn ? t('authStatusOn') : t('authStatusOff')}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={isOn}
          aria-label={t('authToggleLabel')}
          onClick={handleToggle}
          disabled={linkState === 'loading'}
          style={{
            position: 'relative',
            width: 56,
            height: 32,
            borderRadius: 999,
            border: 'none',
            transition: 'background-color 0.2s',
            flexShrink: 0,
            backgroundColor: isOn ? ON_GREEN : '#cbd5e1',
            opacity: linkState === 'loading' ? 0.5 : 1,
            cursor: 'pointer',
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: 4,
              left: isOn ? 28 : 4,
              width: 24,
              height: 24,
              backgroundColor: '#ffffff',
              borderRadius: '50%',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.3)',
              transition: 'left 0.2s',
            }}
          />
        </button>
      </div>
      {/* 連携済み: 復旧IDは機種変更時に要るので、大きく出して控えてもらう */}
      {isOn && linkedRecoveryId && (
        <div
          style={{
            backgroundColor: '#faf6f0',
            padding: 14,
            borderRadius: 14,
            marginTop: 12,
            textAlign: 'center',
          }}
        >
          <p
            style={{
              fontFamily: 'monospace',
              fontWeight: 800,
              fontSize: 20,
              letterSpacing: 2,
              color: '#1e293b',
              margin: '0 0 6px',
              wordBreak: 'break-all',
            }}
          >
            {t('authRecoveryIdLine', { id: linkedRecoveryId })}
          </p>
          <p style={{ fontSize: 12, color: '#475569', margin: '0 0 10px' }}>
            {t('authRecoveryIdKeepNote')}
          </p>
          <button
            type="button"
            onClick={() => void handleCopyRecoveryId(linkedRecoveryId)}
            style={{
              ...primaryButtonStyle,
              backgroundColor: accent,
              width: 'auto',
              padding: '10px 20px',
              fontSize: 13,
            }}
          >
            {recoveryCopied ? t('authCopied') : t('authCopy')}
          </button>
          <p style={{ fontSize: 11, color: '#475569', lineHeight: 1.7, margin: '12px 0 0' }}>
            {t('authRecoveryNeedsBoth')}
          </p>
          <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.7, margin: '6px 0 0' }}>
            {t('authAuthenticatorSyncNote')}
          </p>
        </div>
      )}
      {linkState === 'off' && (
        <div style={{ marginTop: 12 }}>
          <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, margin: 0 }}>
            {t('authPortalNote')}
          </p>
        </div>
      )}
      </>
      )}

      {/* 共通ポータルへの入口（このカード内ではここ1か所だけ）。
          以前は小さな文字リンクと画面側のボタンが重なって2つ並び、
          目立たなかったため、大きなボタンに一本化した。説明ボタンで
          共通ポータルの説明を開ける。 */}
      <div style={{ marginTop: 14 }}>
        <a
          href={portalSessionUrl ?? '#'}
          onClick={handlePortalOpen}
          aria-disabled={portalAddBusy || undefined}
          style={{
            ...primaryButtonStyle,
            backgroundColor: accent,
            display: 'block',
            textAlign: 'center',
            textDecoration: 'none',
            boxSizing: 'border-box',
            ...(mode === 'registered' && portalAdded === true
              ? {
                  backgroundColor: '#ffffff',
                  color: '#15803d',
                  border: '2px solid #16a34a',
                }
              : {}),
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
          <p style={{ fontSize: 12, color: '#dc2626', fontWeight: 700, margin: '8px 0 0', textAlign: 'center' }}>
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
        {mode === 'registered' && (
          <>
            <button
              type="button"
              onClick={() => setPortalMergeOpen((open) => !open)}
              aria-expanded={portalMergeOpen}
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
              {t('portalMergeButton')} {portalMergeOpen ? '▲' : '▼'}
            </button>
            {portalMergeOpen && (
              <div style={{ marginTop: 10 }}>
                <p
                  style={{
                    fontSize: 12.5,
                    color: '#334155',
                    lineHeight: 1.8,
                    margin: 0,
                  }}
                >
                  {t('portalMergeBody')}
                </p>
                <button
                  type="button"
                  onClick={handlePortalMergeIssue}
                  disabled={portalMergeIssueBusy}
                  style={{
                    display: 'block',
                    width: '100%',
                    marginTop: 10,
                    padding: '12px 0',
                    fontSize: 14,
                    fontWeight: 800,
                    color: '#ffffff',
                    backgroundColor: accent,
                    border: 'none',
                    borderRadius: 12,
                    cursor: 'pointer',
                    opacity: portalMergeIssueBusy ? 0.5 : 1,
                  }}
                >
                  {portalMergeIssueBusy
                    ? t('portalMergeIssueBusy')
                    : t('portalMergeIssueButton')}
                </button>
                {portalMergeIssuedCode && (
                  <div style={{ marginTop: 10, textAlign: 'center' }}>
                    <span
                      style={{
                        fontSize: 26,
                        fontWeight: 900,
                        letterSpacing: '0.12em',
                        color: '#1e293b',
                        userSelect: 'all',
                      }}
                    >
                      {portalMergeIssuedCode}
                    </span>{' '}
                    <button
                      type="button"
                      onClick={handlePortalMergeCopy}
                      style={{
                        verticalAlign: 'middle',
                        padding: '6px 14px',
                        fontSize: 12.5,
                        fontWeight: 700,
                        color: accent,
                        backgroundColor: '#ffffff',
                        border: `1px solid ${accent}`,
                        borderRadius: 999,
                        cursor: 'pointer',
                      }}
                    >
                      {portalMergeCopied
                        ? t('portalMergeCopied')
                        : t('portalMergeCopyButton')}
                    </button>
                    <p
                      style={{
                        fontSize: 12.5,
                        color: '#334155',
                        lineHeight: 1.8,
                        margin: '8px 0 0',
                        textAlign: 'left',
                      }}
                    >
                      {t('portalMergeIssuedGuide')}
                    </p>
                  </div>
                )}
                <p
                  style={{
                    fontSize: 12.5,
                    color: '#334155',
                    lineHeight: 1.8,
                    margin: '14px 0 0',
                    borderTop: '1px solid #e2e8f0',
                    paddingTop: 12,
                  }}
                >
                  {t('portalMergeReverseBody')}
                </p>
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <input
                    type="text"
                    value={portalMergeCode}
                    onChange={(e) =>
                      setPortalMergeCode(e.target.value.toUpperCase())
                    }
                    placeholder={t('portalMergePlaceholder')}
                    autoCapitalize="characters"
                    autoComplete="off"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      boxSizing: 'border-box',
                      border: '1.5px solid #cbd5e1',
                      borderRadius: 10,
                      padding: '10px 12px',
                      fontSize: 15,
                      fontWeight: 700,
                      letterSpacing: '0.08em',
                      color: '#1e293b',
                    }}
                  />
                  <button
                    type="button"
                    onClick={handlePortalMerge}
                    disabled={portalMergeBusy || !portalMergeCode.trim()}
                    style={{
                      flex: 'none',
                      border: 'none',
                      borderRadius: 10,
                      padding: '10px 16px',
                      fontSize: 14,
                      fontWeight: 800,
                      color: '#ffffff',
                      backgroundColor: accent,
                      cursor: 'pointer',
                      opacity:
                        portalMergeBusy || !portalMergeCode.trim() ? 0.5 : 1,
                    }}
                  >
                    {portalMergeBusy
                      ? t('portalMergeBusy')
                      : t('portalMergeSubmit')}
                  </button>
                </div>
                {portalMergeMessage && (
                  <p
                    style={{
                      fontSize: 12.5,
                      color: '#15803d',
                      fontWeight: 700,
                      lineHeight: 1.7,
                      margin: '8px 0 0',
                    }}
                  >
                    {portalMergeMessage}
                  </p>
                )}
                {portalMergeError && (
                  <p
                    style={{
                      fontSize: 12.5,
                      color: '#dc2626',
                      fontWeight: 700,
                      margin: '8px 0 0',
                    }}
                  >
                    {portalMergeError}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* 認証画面（モーダル） */}
      {modalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={closeModal}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: 24,
              padding: 24,
              maxWidth: 380,
              width: '100%',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.35)',
              maxHeight: '90vh',
              overflowY: 'auto',
              boxSizing: 'border-box',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontWeight: 800, fontSize: 16, margin: '0 0 12px', textAlign: 'center', color: '#1e293b' }}>
              {t('authModalTitle')}
            </h3>

            {doneMessage ? (
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 38, marginBottom: 10 }}>✅</div>
                <p style={{ fontSize: 14, fontWeight: 700, color: '#1e293b', margin: '0 0 16px' }}>{doneMessage}</p>
                {justLinkedId && (
                  <div
                    style={{
                      backgroundColor: '#faf6f0',
                      padding: 16,
                      borderRadius: 16,
                      marginBottom: 16,
                    }}
                  >
                    <p
                      style={{
                        fontFamily: 'monospace',
                        fontWeight: 800,
                        fontSize: 22,
                        letterSpacing: 2,
                        color: '#1e293b',
                        margin: '0 0 8px',
                        wordBreak: 'break-all',
                      }}
                    >
                      {t('authRecoveryIdLine', { id: justLinkedId })}
                    </p>
                    <p style={{ fontSize: 12.5, fontWeight: 700, color: '#1e293b', lineHeight: 1.7, margin: '0 0 6px' }}>
                      {t('authRecoveryIdKeepNote')}
                    </p>
                    <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, margin: '0 0 12px' }}>
                      {t('authSaveScreenshotNote')}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyRecoveryId(justLinkedId)}
                      style={{
                        ...primaryButtonStyle,
                        backgroundColor: accent,
                        width: 'auto',
                        padding: '10px 20px',
                        fontSize: 13,
                      }}
                    >
                      {recoveryCopied ? t('authCopied') : t('authCopy')}
                    </button>
                    <p style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.7, margin: '12px 0 0' }}>
                      {t('authAuthenticatorSyncNote')}
                    </p>
                  </div>
                )}
                <button onClick={closeModal} style={{ ...primaryButtonStyle, backgroundColor: accent }}>
                  {t('authClose')}
                </button>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', backgroundColor: '#e2e8f0', padding: 4, borderRadius: 12, marginBottom: 16 }}>
                  <button
                    onClick={() => { setBranch('link'); setError(''); }}
                    style={{
                      flex: 1,
                      padding: '8px 0',
                      fontSize: 12,
                      fontWeight: 700,
                      border: 'none',
                      borderRadius: 9,
                      cursor: 'pointer',
                      backgroundColor: branch === 'link' ? '#ffffff' : 'transparent',
                      boxShadow: branch === 'link' ? '0 1px 3px rgba(15, 23, 42, 0.15)' : 'none',
                      color: branch === 'link' ? '#1e293b' : '#64748b',
                    }}
                  >
                    {t('authBranchFirst')}
                  </button>
                  <button
                    onClick={() => { setBranch('recover'); setError(''); }}
                    style={{
                      flex: 1,
                      padding: '8px 0',
                      fontSize: 12,
                      fontWeight: 700,
                      border: 'none',
                      borderRadius: 9,
                      cursor: 'pointer',
                      backgroundColor: branch === 'recover' ? '#ffffff' : 'transparent',
                      boxShadow: branch === 'recover' ? '0 1px 3px rgba(15, 23, 42, 0.15)' : 'none',
                      color: branch === 'recover' ? '#1e293b' : '#64748b',
                    }}
                  >
                    {t('authBranchRecover')}
                  </button>
                </div>

                {branch === 'link' ? (
                  <div>
                    <ol
                      style={{
                        fontSize: 12.5,
                        color: '#1e293b',
                        lineHeight: 1.8,
                        margin: '0 0 12px',
                        paddingLeft: 20,
                      }}
                    >
                      <li>{t('authStep1')}</li>
                      <li>{t('authStep2')}</li>
                      <li>{t('authStep3')}</li>
                    </ol>
                    <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, margin: '0 0 12px' }}>
                      {t('authLinkIntro')}
                    </p>
                    {setup ? (
                      <>
                        {/* 同じスマホ用: otpauth ディープリンクで Authenticator を開く
                            （自分の画面のQRは自分のスマホでは読めないため） */}
                        <a
                          href={setup.otpauthUri}
                          style={{
                            ...(isIos ? ghostButtonStyle : primaryButtonStyle),
                            ...(isIos ? {} : { backgroundColor: accent }),
                            display: 'block',
                            textAlign: 'center',
                            textDecoration: 'none',
                            boxSizing: 'border-box',
                            marginBottom: 8,
                          }}
                        >
                          {t('authOpenAppButton')}
                        </a>
                        <p style={{ textAlign: 'center', fontSize: 11, color: '#94a3b8', margin: '0 0 12px' }}>
                          {isIos ? t('authIosNote') : t('authOpenAppBody')}
                        </p>
                        <p style={{ textAlign: 'center', fontSize: 12, color: '#64748b', margin: '0 0 4px' }}>
                          {t('authRecoveryIdCaption')}
                        </p>
                        <p style={{ textAlign: 'center', fontFamily: 'monospace', fontWeight: 700, fontSize: 18, letterSpacing: 3, color: '#1e293b', margin: '0 0 16px' }}>
                          {setup.recoveryId}
                        </p>
                        <div style={{ backgroundColor: '#faf6f0', padding: 16, borderRadius: 16, marginBottom: 16 }}>
                          <p style={{ fontSize: 12, fontWeight: 700, color: '#1e293b', margin: '0 0 8px' }}>
                            {t('authSetupKeyTitle')}
                          </p>
                          <p style={{ fontSize: 11, color: '#475569', lineHeight: 1.7, margin: '0 0 12px' }}>
                            {t('authSetupKeyBody')}
                          </p>
                          <p style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 15, letterSpacing: 2, color: '#1e293b', wordBreak: 'break-all', margin: '0 0 12px' }}>
                            {setup.secretBase32.replace(/(.{4})/g, '$1 ').trim()}
                          </p>
                          <button
                            type="button"
                            onClick={handleCopySecret}
                            style={{
                              ...primaryButtonStyle,
                              backgroundColor: accent,
                              width: 'auto',
                              padding: '10px 20px',
                              fontSize: 13,
                            }}
                          >
                            {secretCopied ? t('authCopied') : t('authCopy')}
                          </button>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          value={linkCode}
                          onChange={(e) => setLinkCode(e.target.value)}
                          placeholder={t('authCodePlaceholder')}
                          style={{ ...inputStyle, marginBottom: 12 }}
                        />
                        <button
                          onClick={handleConfirmLink}
                          disabled={busy || linkCode.replace(/\s/g, '').length !== 6}
                          style={{
                            ...primaryButtonStyle,
                            backgroundColor: busy || linkCode.replace(/\s/g, '').length !== 6 ? '#cbd5e1' : accent,
                          }}
                        >
                          {busy ? t('authBusyConfirm') : t('authLinkButton')}
                        </button>
                      </>
                    ) : (
                      <p style={{ textAlign: 'center', fontSize: 14, color: '#94a3b8', padding: '32px 0', margin: 0 }}>
                        {busy ? t('authPreparing') : t('authQrFailed')}
                      </p>
                    )}
                  </div>
                ) : (
                  <div>
                    <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, margin: '0 0 8px' }}>
                      {t('authRecoverIntro')}
                    </p>
                    <p style={{ fontSize: 12.5, fontWeight: 700, color: '#92400e', lineHeight: 1.7, margin: '0 0 12px' }}>
                      {t('authRecoverMoveNote')}
                    </p>
                    <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, margin: '0 0 12px' }}>
                      {t('authPortalRecoverNote')}
                    </p>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#64748b', marginBottom: 4 }}>
                      {t('authRecoveryIdInputLabel')}
                    </label>
                    <input
                      type="text"
                      value={recoverId}
                      onChange={(e) => setRecoverId(e.target.value)}
                      placeholder={t('authRecoveryIdPlaceholder')}
                      style={{ ...inputStyle, fontFamily: 'monospace', fontSize: 15, marginBottom: 12 }}
                    />
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#64748b', marginBottom: 4 }}>
                      {t('authCodeLabel')}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={recoverCode}
                      onChange={(e) => setRecoverCode(e.target.value)}
                      placeholder={t('authCodePlaceholder')}
                      style={{ ...inputStyle, marginBottom: 12 }}
                    />
                    <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: 12, padding: 12, marginBottom: 12 }}>
                      <p style={{ fontSize: 11, color: '#92400e', fontWeight: 700, lineHeight: 1.7, margin: 0 }}>
                        {t('authRecoverWarning')}
                      </p>
                    </div>
                    <button
                      onClick={handleRecover}
                      disabled={busy || !recoverId.trim() || recoverCode.replace(/\s/g, '').length !== 6}
                      style={{
                        ...primaryButtonStyle,
                        backgroundColor:
                          busy || !recoverId.trim() || recoverCode.replace(/\s/g, '').length !== 6 ? '#cbd5e1' : accent,
                      }}
                    >
                      {busy ? t('authBusyConfirm') : t('authRecoverButton')}
                    </button>
                  </div>
                )}

                {error && (
                  <p style={{ fontSize: 12, color: '#dc2626', fontWeight: 700, marginTop: 12, textAlign: 'center' }}>{error}</p>
                )}
                <button onClick={closeModal} style={{ ...ghostButtonStyle, marginTop: 12 }}>
                  {t('authCancel')}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* 解除の確認 */}
      {unlinkConfirmOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={() => setUnlinkConfirmOpen(false)}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: 24,
              padding: 24,
              maxWidth: 320,
              width: '100%',
              textAlign: 'center',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.35)',
              boxSizing: 'border-box',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontWeight: 800, fontSize: 16, margin: '0 0 8px', color: '#1e293b' }}>{t('authUnlinkTitle')}</h3>
            <p style={{ fontSize: 12, color: '#64748b', lineHeight: 1.7, margin: '0 0 16px' }}>{t('authUnlinkBody')}</p>
            {error && (
              <p style={{ fontSize: 12, color: '#dc2626', fontWeight: 700, margin: '0 0 12px' }}>{error}</p>
            )}
            <button
              onClick={handleUnlink}
              disabled={busy}
              style={{
                ...primaryButtonStyle,
                backgroundColor: busy ? '#cbd5e1' : '#dc2626',
                marginBottom: 8,
              }}
            >
              {busy ? t('authUnlinkBusy') : t('authUnlinkButton')}
            </button>
            <button onClick={() => setUnlinkConfirmOpen(false)} style={ghostButtonStyle}>
              {t('authCancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
