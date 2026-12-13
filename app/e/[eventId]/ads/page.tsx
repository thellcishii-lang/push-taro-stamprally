'use client';

// app/e/[eventId]/ads/page.tsx
// Push-taro.スタンプラリー のアプリ側 広告一覧。
// 掲載中の広告（承認済み・掲載可否通過）をカードで並べる。
// カード本体は広告ページへ、名前は広告主ページ（協賛）／店舗ページ
// （参加店）へ進む。申込フォームがオンの間は、広告欄の右下に
// 「広告掲載について」ボタンを出す（特設サイト側は本家が同じ
// adsApplicationEnabled を見て出す）。
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { normalizeLocale, type Locale, DEFAULT_LOCALE } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { themeCssVars } from '@/lib/theme-color';
import PoweredByFooter from '@/components/PoweredByFooter';
import { AdCard, type PublicAdView } from '@/components/AdvertiserViews';

const containerStyle: React.CSSProperties = {
  padding: '16px 16px 32px',
  maxWidth: 640,
  margin: '0 auto',
  fontFamily: 'sans-serif',
  backgroundColor: '#f8fafc',
  minHeight: '100vh',
  boxSizing: 'border-box',
  color: '#0f172a',
};

export default function AdsListPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [themeColor, setThemeColor] = useState<string | null>(null);
  const [eventName, setEventName] = useState('');
  const [ads, setAds] = useState<PublicAdView[] | null>(null);
  const [applicationEnabled, setApplicationEnabled] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [publicRes, adsRes] = await Promise.all([
          fetch(`/api/events/${eventId}/public`),
          fetch(`/api/events/${eventId}/ads/public`),
        ]);
        if (!active) return;
        if (publicRes.ok) {
          const data = await publicRes.json().catch(() => ({}));
          setLocale(normalizeLocale(data.event?.defaultLocale));
          if (typeof data.event?.themeColor === 'string') {
            setThemeColor(data.event.themeColor);
          }
          if (typeof data.event?.name === 'string') setEventName(data.event.name);
          setApplicationEnabled(
            data.event?.adsEnabled === true &&
              data.event?.adsApplicationEnabled === true,
          );
        }
        if (!adsRes.ok) throw new Error('ads load failed');
        const adsData = await adsRes.json().catch(() => ({}));
        if (active) setAds((adsData.ads as PublicAdView[]) ?? []);
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [eventId]);

  return (
    <main
      style={{ ...containerStyle, ...themeCssVars(themeColor) } as React.CSSProperties}
    >
      <p style={{ margin: 0 }}>
        <a
          href={`/e/${eventId}`}
          style={{ fontSize: 13.5, fontWeight: 700, color: '#6d28d9' }}
        >
          ← {eventName}
        </a>
      </p>
      <h1 style={{ fontSize: 21, fontWeight: 800, margin: '14px 0 0' }}>
        {uiText(locale, 'adsListTitle')}
      </h1>

      <section aria-label={uiText(locale, 'adsListTitle')} style={{ marginTop: 16 }}>
        {ads === null && !failed && (
          <p style={{ fontSize: 14, color: '#64748b' }}>
            {uiText(locale, 'loading')}
          </p>
        )}
        {failed && (
          <p style={{ fontSize: 14, color: '#b91c1c', fontWeight: 600 }}>
            {uiText(locale, 'adsLoadFailed')}
          </p>
        )}
        {ads !== null && ads.length === 0 && (
          <p style={{ fontSize: 14, color: '#64748b' }}>
            {uiText(locale, 'adsListEmpty')}
          </p>
        )}
        <div style={{ display: 'grid', gap: 14 }}>
          {(ads ?? []).map((ad) => (
            <AdCard key={ad.exhibitorId} eventId={eventId} locale={locale} ad={ad} />
          ))}
        </div>

        {applicationEnabled && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              marginTop: 16,
            }}
          >
            <a
              href={`/e/${eventId}/ad-apply`}
              style={{
                padding: '11px 20px',
                fontSize: 14,
                fontWeight: 700,
                backgroundColor: '#6d28d9',
                color: '#ffffff',
                borderRadius: 12,
                textDecoration: 'none',
                boxShadow: '0 4px 12px rgba(109, 40, 217, 0.25)',
              }}
            >
              {uiText(locale, 'adsAboutButton')}
            </a>
          </div>
        )}
        {applicationEnabled && (
          <p
            style={{
              fontSize: 12.5,
              color: '#64748b',
              textAlign: 'right',
              marginTop: 8,
            }}
          >
            {uiText(locale, 'adsAboutNote')}
          </p>
        )}
      </section>
      <PoweredByFooter />
    </main>
  );
}
