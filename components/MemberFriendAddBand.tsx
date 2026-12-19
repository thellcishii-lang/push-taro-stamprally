'use client';

// components/MemberFriendAddBand.tsx
// チャット入口の上部に置く友達追加への帯。タップで友達追加画面へ移る。
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';

export function MemberFriendAddBand({
  locale,
  eventId,
  requestCount,
}: {
  locale: Locale;
  eventId: string;
  requestCount: number;
}) {
  return (
    <a
      href={`/e/${eventId}/chat/friend-add`}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        marginTop: 16,
        padding: '13px 14px',
        borderRadius: 16,
        border: '1px solid #164e47',
        backgroundColor: '#0f2f2b',
        color: '#f5f5f5',
        textDecoration: 'none',
        boxSizing: 'border-box',
      }}
    >
      <span
        aria-hidden
        style={{
          flexShrink: 0,
          width: 42,
          height: 42,
          borderRadius: '50%',
          backgroundColor: '#19b8a6',
          color: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 25,
          fontWeight: 800,
          lineHeight: 1,
        }}
      >
        ＋
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 16, fontWeight: 800 }}>
          {uiText(locale, 'friendAdd')}
        </span>
        <span
          style={{
            display: 'block',
            fontSize: 12.5,
            color: '#a7f3ea',
            marginTop: 2,
          }}
        >
          {uiText(locale, 'friendAddBandNote')}
        </span>
      </span>
      {requestCount > 0 && (
        <span
          aria-label={`${uiText(locale, 'friendRequests')} ${requestCount}`}
          style={{
            flexShrink: 0,
            backgroundColor: '#dc2626',
            color: '#fff',
            fontSize: 12,
            fontWeight: 800,
            borderRadius: 999,
            padding: '2px 8px',
          }}
        >
          {requestCount}
        </span>
      )}
      <span aria-hidden style={{ fontSize: 24, color: '#7dd3c8' }}>
        ›
      </span>
    </a>
  );
}
