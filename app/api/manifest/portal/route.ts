// app/api/manifest/portal/route.ts
// マルチテナント（お客さんポータル）専用の manifest。
// プロフィール作成時に発行される Cookie（portal_member）から本人を特定し、
// 本人が決めた名前とアイコンでホーム画面に追加できるようにする。
// Cookie が無い・プロフィールが無い場合は汎用の内容を返す。
import { getPortalProfile } from '@/lib/portal';

export const dynamic = 'force-dynamic';

function memberIdFromCookie(request: Request): string | null {
  const cookie = request.headers.get('cookie') ?? '';
  for (const part of cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === 'portal_member') {
      const value = rest.join('=').trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export async function GET(request: Request) {
  const memberId = memberIdFromCookie(request);
  const profile = memberId ? await getPortalProfile(memberId) : null;
  const name = profile?.name || 'Push-taro ポータル';
  const icons = profile?.iconUrl
    ? [{ src: profile.iconUrl, sizes: '512x512', purpose: 'any' }]
    : [
        { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
      ];
  return Response.json(
    {
      name,
      short_name: name.slice(0, 12),
      start_url: '/portal',
      scope: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: profile?.themeColor ?? '#5c4033',
      icons,
    },
    { headers: { 'Content-Type': 'application/manifest+json' } },
  );
}
