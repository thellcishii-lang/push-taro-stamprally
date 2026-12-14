'use client';

// components/GachaPetals.tsx
// ガチャ当選の瞬間に画面いっぱいへ花びらを舞わせる演出（当選直後だけ、
// 結果の表示を邪魔しない全面レイヤー）。スタンプ達成セレブレーション
// （StampCelebration）と同じ構成。花びらは約4.6秒で止まる。
// prefers-reduced-motion の端末では出さない。
import { useEffect, useMemo, useState } from 'react';
import { GACHA_PETAL_COUNT, buildGachaPetals } from '@/lib/gacha-petals';

export function GachaPetals() {
  const [reducedMotion, setReducedMotion] = useState(false);
  // 花びらは時間で止める（結果カード自体はそのまま残る）
  const [petalsVisible, setPetalsVisible] = useState(true);
  const petals = useMemo(() => buildGachaPetals(GACHA_PETAL_COUNT), []);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(query.matches);
    const onChange = (event: MediaQueryListEvent) =>
      setReducedMotion(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setPetalsVisible(false), 4600);
    return () => window.clearTimeout(timer);
  }, []);

  if (!petalsVisible || reducedMotion) return null;

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      {petals.map((petal, i) => (
        <span
          key={i}
          style={
            {
              position: 'absolute',
              top: -24,
              left: petal.left,
              width: petal.size,
              height: petal.size * 0.82,
              backgroundColor: petal.color,
              // 花びらの形（対角だけ丸くする）
              borderRadius: '90% 0 90% 0',
              opacity: 0,
              '--petal-drift': petal.drift,
              animation: `gachaPetalFall ${petal.duration} linear ${petal.delay} forwards`,
            } as React.CSSProperties
          }
        />
      ))}
      <style>{`
        @keyframes gachaPetalFall {
          0% { transform: translate3d(0, -5vh, 0) rotate(0deg); opacity: 0 }
          8% { opacity: 1 }
          25% { transform: translate3d(calc(var(--petal-drift) * 0.4), 25vh, 0) rotate(140deg) }
          50% { transform: translate3d(calc(var(--petal-drift) * -0.3), 52vh, 0) rotate(300deg) }
          75% { transform: translate3d(calc(var(--petal-drift) * 0.5), 78vh, 0) rotate(470deg) }
          100% { transform: translate3d(var(--petal-drift), 106vh, 0) rotate(640deg); opacity: .9 }
        }
      `}</style>
    </div>
  );
}
