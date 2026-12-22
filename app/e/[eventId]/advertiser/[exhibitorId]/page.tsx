'use client';

// app/e/[eventId]/advertiser/[exhibitorId]/page.tsx
// Push-taro.スタンプラリー のアプリ側 広告主ページ（協賛の紹介）。
// 広告ページとは分けてあり、互いに行き来できる。
// pageStyle が LP風の広告主は、スクロールに合わせた動きで表示する。
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { normalizeLocale, type Locale, DEFAULT_LOCALE } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { themeCssVars } from '@/lib/theme-color';
import PoweredByFooter from '@/components/PoweredByFooter';
import {
  AdvertiserPageView,
  type PublicAdvertiserView,
} from '@/components/AdvertiserViews';
import AdvertiserLpPageView from '@/components/AdvertiserLpPageView';
import { hasAdvertiserLpContent } from '@/lib/event-lp-page';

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

export default function AdvertiserPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const { eventId, exhibitorId } = params;
  const [locale, setLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [themeColor, setThemeColor] = useState<string | null>(null);
  const [eventName, setEventName] = useState('');
  const [advertiser, setAdvertiser] = useState<PublicAdvertiserView | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'failed'>(
    'loading',
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [publicRes, advertisersRes] = await Promise.all([
          fetch(`/api/events/${eventId}/public`),
          fetch(`/api/events/${eventId}/advertisers/public`),
        ]);
        if (!active) return;
        if (publicRes.ok) {
          const data = await publicRes.json().catch(() => ({}));
          setLocale(normalizeLocale(data.event?.defaultLocale));
          if (typeof data.event?.themeColor === 'string') {
            setThemeColor(data.event.themeColor);
          }
          if (typeof data.event?.name === 'string') {
            setEventName(data.event.name);
          }
        }
        if (!advertisersRes.ok) throw new Error('advertisers load failed');
        const data = await advertisersRes.json().catch(() => ({}));
        const found = ((data.advertisers as PublicAdvertiserView[]) ?? []).find(
          (item) => item.exhibitorId === exhibitorId,
        );
        if (!active) return;
        if (found) {
          setAdvertiser(found);
          setState('ready');
        } else {
          setState('missing');
        }
      } catch {
        if (active) setState('failed');
      }
    })();
    return () => {
      active = false;
    };
  }, [eventId, exhibitorId]);

  return (
    <main
      style={{ ...containerStyle, ...themeCssVars(themeColor) } as React.CSSProperties}
    >
      {state === 'loading' && (
        <p style={{ fontSize: 14, color: '#64748b' }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {state === 'failed' && (
        <p style={{ fontSize: 14, color: '#b91c1c', fontWeight: 600 }}>
          {uiText(locale, 'adsLoadFailed')}
        </p>
      )}
      {state === 'missing' && (
        <>
          <p style={{ fontSize: 14, color: '#64748b' }}>
            {uiText(locale, 'adsListEmpty')}
          </p>
          <p style={{ marginTop: 12 }}>
            <a
              href={`/e/${eventId}/ads`}
              style={{ fontSize: 14, fontWeight: 700, color: '#6d28d9' }}
            >
              ← {uiText(locale, 'backToAdsList')}
            </a>
          </p>
        </>
      )}
      {state === 'ready' &&
        advertiser &&
        (advertiser.pageStyle === 'lp' &&
        hasAdvertiserLpContent(advertiser.lpPage) ? (
          <AdvertiserLpPageView
            eventId={eventId}
            locale={locale}
            eventName={eventName}
            advertiser={advertiser}
          />
        ) : (
          <AdvertiserPageView
            eventId={eventId}
            locale={locale}
            advertiser={advertiser}
          />
        ))}
      <PoweredByFooter />
    </main>
  );
}
