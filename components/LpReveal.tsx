'use client';

// components/LpReveal.tsx
// LP風ページの段の出し方: スクロールで画面に入ったらふわっと出す。
// もとは AdvertiserPageView 内の LpReveal（.advertiser-lp-reveal）で、
// 店舗LP（ShopLpPageView）と共通化するためここへ切り出した。
// 見た目は app/globals.css の .lp-reveal が担う（動きを減らす設定では
// 最初から見えた状態になる）。IntersectionObserver が無い環境
// （古いブラウザ・テスト）では最初から表示する。
import { useEffect, useRef, useState, type ReactNode } from 'react';

export default function LpReveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  /** 出現の遅れ（0〜3。モックの .rv.d1〜d3 相当） */
  delay?: 0 | 1 | 2 | 3;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const classes = [
    'lp-reveal',
    delay > 0 ? `lp-reveal--d${delay}` : '',
    visible ? 'is-visible' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div ref={ref} className={classes}>
      {children}
    </div>
  );
}
