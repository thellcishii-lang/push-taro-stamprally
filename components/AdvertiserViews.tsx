'use client';

// components/AdvertiserViews.tsx
// 広告ページ／広告主ページの公開表示（アプリ側）と、LP風の動き。
// - 広告ページ: 広告そのもの（画像・タイトル・本文・リンク）を出す。
// - 広告主ページ: 協賛の紹介（名前・紹介文・画像・公式リンク）を出す。
// LP風（pageStyle: 'lp'）は IntersectionObserver で要素が画面に入った
// ときに順に現れる動きを付ける。prefers-reduced-motion の環境では
// 動きを止め、最初から表示する。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { uiText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { specialSiteShopUrl } from '@/lib/special-site';
import type { ExhibitorLpPage } from '@/lib/event-lp-page';

export interface PublicAdView {
  exhibitorId: string;
  shopName: string;
  isSponsor: boolean;
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
  pageStyle: 'basic' | 'lp';
}

export interface PublicAdvertiserView {
  exhibitorId: string;
  name: string;
  description: string;
  imageUrl: string | null;
  linkUrl: string | null;
  pageStyle: 'basic' | 'lp';
  lpPage: ExhibitorLpPage | null;
  ad: PublicAdView | null;
}

const VIOLET = '#6d28d9';

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
};

/** LP風の出現アニメーション。reduced-motion では即表示する。 */
export function LpReveal({
  enabled,
  delayMs = 0,
  children,
}: {
  enabled: boolean;
  delayMs?: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(!enabled);

  useEffect(() => {
    if (!enabled) {
      setVisible(true);
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setVisible(true);
      return;
    }
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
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
      { threshold: 0.15 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled]);

  return (
    <div
      ref={ref}
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(18px)',
        transition: enabled
          ? `opacity 0.6s ease ${delayMs}ms, transform 0.6s ease ${delayMs}ms`
          : 'none',
      }}
    >
      {children}
    </div>
  );
}

function SponsorBadge({ locale }: { locale: Locale }) {
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '2px 10px',
        fontSize: 11.5,
        fontWeight: 700,
        borderRadius: 999,
        backgroundColor: '#EDE9FE',
        color: VIOLET,
        verticalAlign: 'middle',
      }}
    >
      {uiText(locale, 'sponsorBadge')}
    </span>
  );
}

/**
 * 広告カード（一覧用）。名前は広告主ページへ（協賛）／店舗ページへ
 * （参加店）、カード本体は広告ページへ進む。
 */
export function AdCard({
  eventId,
  locale,
  ad,
}: {
  eventId: string;
  locale: Locale;
  ad: PublicAdView;
}) {
  const nameHref = ad.isSponsor
    ? `/e/${eventId}/advertiser/${ad.exhibitorId}`
    : specialSiteShopUrl(eventId, ad.exhibitorId);
  return (
    <article style={{ ...cardStyle, overflow: 'hidden' }}>
      <a
        href={`/e/${eventId}/ads/${ad.exhibitorId}`}
        style={{ display: 'block', color: 'inherit', textDecoration: 'none' }}
      >
        {ad.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={ad.imageUrl}
            alt={ad.title}
            style={{
              width: '100%',
              height: 180,
              objectFit: 'cover',
              display: 'block',
            }}
          />
        )}
        <div style={{ padding: '14px 16px 6px' }}>
          <p style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>{ad.title}</p>
          {ad.text && (
            <p
              style={{
                fontSize: 13.5,
                color: '#475569',
                margin: '6px 0 0',
                lineHeight: 1.6,
              }}
            >
              {ad.text}
            </p>
          )}
        </div>
      </a>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 16px 14px',
        }}
      >
        <a
          href={nameHref}
          {...(ad.isSponsor ? {} : { target: '_blank', rel: 'noreferrer' })}
          style={{ fontSize: 13.5, fontWeight: 700, color: VIOLET }}
        >
          {ad.shopName}
        </a>
        {ad.isSponsor && <SponsorBadge locale={locale} />}
      </div>
    </article>
  );
}

/** 広告ページ（広告そのもの）。広告主ページへの導線を持つ。 */
export function AdPageView({
  eventId,
  locale,
  ad,
}: {
  eventId: string;
  locale: Locale;
  ad: PublicAdView;
}) {
  const lp = ad.isSponsor && ad.pageStyle === 'lp';
  return (
    <div>
      <LpReveal enabled={lp}>
        <p style={{ margin: 0 }}>
          <a
            href={`/e/${eventId}/ads`}
            style={{ fontSize: 13.5, fontWeight: 700, color: VIOLET }}
          >
            ← {uiText(locale, 'backToAdsList')}
          </a>
        </p>
      </LpReveal>
      <LpReveal enabled={lp} delayMs={80}>
        <article style={{ ...cardStyle, overflow: 'hidden', marginTop: 14 }}>
          {ad.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={ad.imageUrl}
              alt={ad.title}
              style={{
                width: '100%',
                maxHeight: 320,
                objectFit: 'cover',
                display: 'block',
              }}
            />
          )}
          <div style={{ padding: '18px 18px 20px' }}>
            <h1 style={{ fontSize: 21, fontWeight: 800, margin: 0 }}>
              {ad.title}
            </h1>
            {ad.text && (
              <p
                style={{
                  fontSize: 15,
                  lineHeight: 1.8,
                  margin: '12px 0 0',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {ad.text}
              </p>
            )}
            {ad.linkUrl && (
              <p style={{ margin: '16px 0 0' }}>
                <a
                  href={ad.linkUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 14, fontWeight: 700, color: VIOLET }}
                >
                  {ad.linkUrl} ↗
                </a>
              </p>
            )}
          </div>
        </article>
      </LpReveal>
      <LpReveal enabled={lp} delayMs={160}>
        <div
          style={{
            ...cardStyle,
            padding: '14px 16px',
            marginTop: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 15, fontWeight: 800 }}>{ad.shopName}</span>
          {ad.isSponsor && <SponsorBadge locale={locale} />}
          <span style={{ flex: 1 }} />
          {ad.isSponsor ? (
            <a
              href={`/e/${eventId}/advertiser/${ad.exhibitorId}`}
              style={{ fontSize: 14, fontWeight: 700, color: VIOLET }}
            >
              {uiText(locale, 'viewAdvertiserPage')} →
            </a>
          ) : (
            <a
              href={specialSiteShopUrl(eventId, ad.exhibitorId)}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 14, fontWeight: 700, color: VIOLET }}
            >
              {ad.shopName} ↗
            </a>
          )}
        </div>
      </LpReveal>
    </div>
  );
}

/** 広告主ページ（協賛の紹介）。広告ページへの導線を持つ。 */
export function AdvertiserPageView({
  eventId,
  locale,
  advertiser,
}: {
  eventId: string;
  locale: Locale;
  advertiser: PublicAdvertiserView;
}) {
  const lp = advertiser.pageStyle === 'lp';
  return (
    <div>
      <LpReveal enabled={lp}>
        <p style={{ margin: 0 }}>
          <a
            href={`/e/${eventId}/ads`}
            style={{ fontSize: 13.5, fontWeight: 700, color: VIOLET }}
          >
            ← {uiText(locale, 'backToAdsList')}
          </a>
        </p>
      </LpReveal>
      <LpReveal enabled={lp} delayMs={80}>
        <article style={{ ...cardStyle, overflow: 'hidden', marginTop: 14 }}>
          {advertiser.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={advertiser.imageUrl}
              alt={advertiser.name}
              style={{
                width: '100%',
                maxHeight: 320,
                objectFit: 'cover',
                display: 'block',
              }}
            />
          )}
          <div style={{ padding: '18px 18px 20px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <h1 style={{ fontSize: 21, fontWeight: 800, margin: 0 }}>
                {advertiser.name}
              </h1>
              <SponsorBadge locale={locale} />
            </div>
            {advertiser.description && (
              <p
                style={{
                  fontSize: 15,
                  lineHeight: 1.8,
                  margin: '12px 0 0',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {advertiser.description}
              </p>
            )}
            {advertiser.linkUrl && (
              <p style={{ margin: '16px 0 0' }}>
                <a
                  href={advertiser.linkUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 14, fontWeight: 700, color: VIOLET }}
                >
                  {uiText(locale, 'advertiserOfficialLink')} ↗
                </a>
              </p>
            )}
          </div>
        </article>
      </LpReveal>
      {advertiser.ad && (
        <LpReveal enabled={lp} delayMs={160}>
          <div style={{ marginTop: 18 }}>
            <h2 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 10px' }}>
              {uiText(locale, 'adPageTitle')}
            </h2>
            <AdCard eventId={eventId} locale={locale} ad={advertiser.ad} />
            <p style={{ margin: '12px 0 0' }}>
              <a
                href={`/e/${eventId}/ads/${advertiser.exhibitorId}`}
                style={{ fontSize: 14, fontWeight: 700, color: VIOLET }}
              >
                {uiText(locale, 'viewAdPage')} →
              </a>
            </p>
          </div>
        </LpReveal>
      )}
    </div>
  );
}
