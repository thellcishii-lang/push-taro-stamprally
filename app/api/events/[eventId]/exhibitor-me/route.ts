// app/api/events/[eventId]/exhibitor-me/route.ts
// 参加店画面用: 参加店セッション（カスタムトークン）の所属参加店を返す。
// PATCH は参加店本人の表示言語の変更と、チャット用ひとこと・
// チャット用アイコンの保存。どれかだけの更新もできる。
// 認可はトークンのクレーム（eventId / exhibitorId）が正本で、ドキュメントの
// 存在も確認する。旧方式の Auth アカウント（authUid）照合は廃止した。
import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/event-auth';
import {
  getExhibitor,
  normalizeExhibitorChatComment,
  normalizeExhibitorChatIconUrl,
  updateExhibitorChatComment,
  updateExhibitorChatIconUrl,
  updateExhibitorLanguage,
} from '@/lib/event-coupon';
import type { EventExhibitor } from '@/lib/event-coupon';
import { isLocale } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

async function sessionExhibitor(
  request: Request,
  eventId: string,
): Promise<{ exhibitor: EventExhibitor } | { error: NextResponse }> {
  const auth = await getRequestAuth(request);
  if (!auth) {
    return {
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    };
  }
  if (!auth.exhibitor || auth.exhibitor.eventId !== eventId) {
    return {
      error: NextResponse.json(
        { error: 'このプロジェクトの参加店として登録されていません' },
        { status: 403 },
      ),
    };
  }
  const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
  if (!exhibitor) {
    return {
      error: NextResponse.json(
        { error: 'このプロジェクトの参加店として登録されていません' },
        { status: 403 },
      ),
    };
  }
  return { exhibitor };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await sessionExhibitor(request, eventId);
  if ('error' in session) return session.error;
  return NextResponse.json({ exhibitor: session.exhibitor });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await sessionExhibitor(request, eventId);
  if ('error' in session) return session.error;
  const { exhibitor } = session;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
  let updated: EventExhibitor = exhibitor;

  // 表示言語の変更（lang が来たときだけ）
  if (body.lang !== undefined) {
    if (!isLocale(body.lang)) {
      return NextResponse.json({ error: '対応していない言語です' }, { status: 400 });
    }
    await updateExhibitorLanguage(eventId, exhibitor.id, body.lang);
    updated = { ...updated, lang: body.lang };
  }

  // チャットのトーク一覧に出す「ひとこと」の保存
  if (body.chatComment !== undefined) {
    let chatComment: string;
    try {
      chatComment = normalizeExhibitorChatComment(body.chatComment);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
    await updateExhibitorChatComment(eventId, exhibitor.id, chatComment);
    updated = { ...updated, chatComment };
  }

  // チャットのアイコン画像 URL の保存（ひとことと同じ作法）
  if (body.chatIconUrl !== undefined) {
    let chatIconUrl: string | null;
    try {
      chatIconUrl = normalizeExhibitorChatIconUrl(body.chatIconUrl);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
    await updateExhibitorChatIconUrl(eventId, exhibitor.id, chatIconUrl);
    updated = { ...updated, chatIconUrl };
  }

  return NextResponse.json({ exhibitor: updated });
}
