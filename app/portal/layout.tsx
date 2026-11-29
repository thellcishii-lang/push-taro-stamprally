// app/portal/layout.tsx
// マルチテナント（お客さんポータル）のレイアウト。
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Push-taro ポータル',
  appleWebApp: { capable: true, title: 'ポータル' },
};

export default function PortalLayout({ children }: { children: ReactNode }) {
  return children;
}
