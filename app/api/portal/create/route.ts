// app/api/portal/create/route.ts
// マルチテナント（お客さんポータル）のプロフィール作成・更新。
// 名前とアイコンは本人が自分で決める。主催者側の作業は無い。
// あわせて、manifest の個人化に使う Cookie（portal_member）を発行する。
import { NextResponse } from 'next/server';
import {
  parsePortalProfileInput,
  resolvePortalMember,
  upsertPortalProfile,
} from '@/lib/portal';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await resolvePortalMember(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエストの形式が正しくありません' },
      { status: 400 },
    );
  }
  const parsed = parsePortalProfileInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  // アイコンは本人がアップロードした画像だけを受け付ける
  // （Storage の portalIcons/{uid}/ 配下。任意の外部 URL は受け付けない）。
  if (parsed.input.iconUrl) {
    const decoded = (() => {
      try {
        return decodeURIComponent(parsed.input.iconUrl);
      } catch {
        return parsed.input.iconUrl;
      }
    })();
    if (!decoded.includes(`portalIcons/${auth.uid}/`)) {
      return NextResponse.json(
        { error: 'アイコンはアップロードした画像を選んでください' },
        { status: 400 },
      );
    }
  }

  const profile = await upsertPortalProfile(auth.memberId, parsed.input);
  const response = NextResponse.json({ profile });
  response.cookies.set('portal_member', auth.memberId, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  });
  return response;
}
