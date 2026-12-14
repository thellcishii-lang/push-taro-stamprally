'use client';

// components/GachaSection.tsx
// 参加者画面のガチャセクション（タイル展開の中身）。1人1回だけ回せる。
// 流れ: 回す → カプセルを振るアニメーション → 結果（当選なら当選
// クーポンとQRコード＋花びらの演出、ハズレならメッセージ）。
// 抽選済みの参加者では、開くたびに同じ結果を表示する（引き直しは
// できない）。当選クーポンのQRは無料クーポン用ペイロードで、参加店の
// 消込画面で読み取ると消し込める。当選クーポンは「取得済みクーポン」
// 一覧にも出す（画面側が onViewChange で状態を受け取る）。
import { useState } from 'react';
import type { User } from 'firebase/auth';
import { QRCodeSVG } from 'qrcode.react';
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { buildFreeCouponQrPayload } from '@/lib/stamp-qr';
import type { GachaView } from '@/lib/event-gacha';
import { GachaPetals } from './GachaPetals';

const ACCENT = 'var(--theme-accent, #8B5E34)';
const ACCENT_BRIGHT = 'var(--theme-accent-bright, #B07B45)';
const INK = '#2A1E17';

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 2px 10px rgba(15, 23, 42, 0.07)',
  padding: 16,
};

function Capsule({ spinning }: { spinning: boolean }) {
  return (
    <div
      aria-hidden="true"
      style={{
        width: 92,
        height: 92,
        margin: '4px auto 0',
        borderRadius: '50%',
        overflow: 'hidden',
        border: '2px solid #6E5327',
        display: 'flex',
        flexDirection: 'column',
        animation: spinning ? 'gachaShake 0.5s ease-in-out infinite' : undefined,
      }}
    >
      <div
        style={{
          flex: 1,
          background: `linear-gradient(180deg, ${ACCENT_BRIGHT}, ${ACCENT})`,
        }}
      />
      <div
        style={{
          flex: 1,
          background: 'linear-gradient(180deg, #FDF6E3, #F3E5C3)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span style={{ fontSize: 12, fontWeight: 800, color: '#8A6A3C', letterSpacing: 2 }}>
          ガチャ
        </span>
      </div>
    </div>
  );
}

export function GachaSection({
  eventId,
  locale,
  user,
  view,
  onViewChange,
}: {
  eventId: string;
  locale: Locale;
  user: User;
  /** 画面側が取得したガチャ状態（未取得は null） */
  view: GachaView | null;
  /** 抽選後に新しい状態を画面側へ渡す（タイル・クーポン一覧の更新用） */
  onViewChange: (view: GachaView) => void;
}) {
  const [spinning, setSpinning] = useState(false);
  const [error, setError] = useState('');
  // 花びらは「いま回して当選した」瞬間だけ出す（抽選済みの再表示では出さない）
  const [showPetals, setShowPetals] = useState(false);

  const handleDraw = async () => {
    setError('');
    setSpinning(true);
    const startedAt = Date.now();
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/gacha/draw`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.gacha) {
        setError(
          typeof data.error === 'string' && data.error
            ? data.error
            : uiText(locale, 'gachaFailed'),
        );
        return;
      }
      // カプセルを振る演出は最低1.1秒見せる
      const wait = Math.max(0, 1100 - (Date.now() - startedAt));
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const drawn = data.gacha as GachaView;
      // 当選したら花びらで祝う（ハズレでは出さない）
      setShowPetals(drawn.rank !== null && drawn.coupon !== null);
      onViewChange(drawn);
    } catch {
      setError(uiText(locale, 'gachaFailed'));
    } finally {
      setSpinning(false);
    }
  };

  const won = view !== null && view.rank !== null && view.coupon !== null;

  return (
    <div>
      {view === null && !spinning && (
        <div style={cardStyle}>
          <p style={{ fontSize: 14, margin: 0 }}>{uiText(locale, 'loading')}</p>
        </div>
      )}

      {view !== null && !view.drawn && !spinning && (
        <div style={{ ...cardStyle, textAlign: 'center' }}>
          <Capsule spinning={false} />
          <p style={{ fontSize: 14, margin: '10px 0 0' }}>{uiText(locale, 'gachaIntro')}</p>
          <button
            onClick={() => void handleDraw()}
            style={{
              padding: '12px 24px',
              fontWeight: 700,
              fontSize: 15,
              width: '100%',
              marginTop: 14,
              backgroundColor: ACCENT,
              color: '#ffffff',
              border: 'none',
              borderRadius: 14,
              cursor: 'pointer',
            }}
          >
            {uiText(locale, 'gachaDrawButton')}
          </button>
          {error && (
            <p style={{ marginTop: 12, fontSize: 14, color: '#b91c1c', whiteSpace: 'pre-wrap' }}>
              {error}
            </p>
          )}
        </div>
      )}

      {spinning && (
        <div style={{ ...cardStyle, textAlign: 'center' }}>
          <Capsule spinning />
          <p style={{ fontSize: 14, margin: '14px 0 0' }}>{uiText(locale, 'gachaDrawing')}</p>
        </div>
      )}

      {view !== null && view.drawn && won && view.coupon && !spinning && (
        <div
          style={{
            borderRadius: 18,
            border: '1px solid #E9D6AE',
            background: 'linear-gradient(180deg, #FFFBF0, #FBF3E2)',
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.07)',
            padding: 16,
            textAlign: 'center',
          }}
        >
          <p style={{ fontSize: 12, fontWeight: 700, color: '#8A6A3C', margin: 0 }}>
            {uiText(locale, 'gachaDrawnLabel')}
          </p>
          <p
            style={{
              fontSize: 32,
              fontWeight: 900,
              color: ACCENT,
              margin: '4px 0 0',
              lineHeight: 1.15,
            }}
          >
            {uiText(locale, 'gachaRankLabel', { rank: String(view.rank) })}
          </p>
          <p style={{ fontSize: 17, fontWeight: 800, color: INK, margin: '4px 0 0' }}>
            {view.prizeName}
          </p>
          {view.coupon.status === 'used' ? (
            <p
              style={{
                display: 'inline-block',
                marginTop: 16,
                fontSize: 14,
                fontWeight: 800,
                color: '#64748b',
                border: '1.5px solid #cbd5e1',
                borderRadius: 999,
                padding: '6px 18px',
              }}
            >
              {view.coupon.usedExhibitorName
                ? uiText(locale, 'freeCouponUsed', {
                    shop: view.coupon.usedExhibitorName,
                  })
                : uiText(locale, 'gachaRedeemedLabel')}
            </p>
          ) : (
            <>
              <div
                style={{
                  marginTop: 16,
                  display: 'flex',
                  justifyContent: 'center',
                  backgroundColor: '#ffffff',
                  border: '1px solid #E9D6AE',
                  borderRadius: 12,
                  padding: 14,
                }}
              >
                <QRCodeSVG
                  value={buildFreeCouponQrPayload(eventId, view.coupon.id)}
                  size={176}
                />
              </div>
              <p style={{ fontSize: 13.5, margin: '12px 0 0', lineHeight: 1.6 }}>
                {uiText(locale, 'gachaWinNote')}
              </p>
            </>
          )}
        </div>
      )}

      {won && showPetals && <GachaPetals />}

      {view !== null && view.drawn && !won && !spinning && (
        <div style={{ ...cardStyle, textAlign: 'center' }}>
          <Capsule spinning={false} />
          <p style={{ fontSize: 18, fontWeight: 900, color: INK, margin: '8px 0 0' }}>
            {uiText(locale, 'gachaMissTitle')}
          </p>
          <p style={{ fontSize: 14, margin: '6px 0 0' }}>{uiText(locale, 'gachaMissNote')}</p>
        </div>
      )}

      <style>{`
        @keyframes gachaShake {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          25% { transform: translateY(-7px) rotate(-4deg); }
          50% { transform: translateY(2px) rotate(3deg); }
          75% { transform: translateY(-4px) rotate(-2deg); }
        }
      `}</style>
    </div>
  );
}
