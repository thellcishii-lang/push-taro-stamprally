// app/api/events/[eventId]/chat/translate/route.ts
// チャット発言のオンデマンド翻訳（「翻訳」タップ）。
// 通常の翻訳は投稿時に全言語ぶんを発言へ保存する（lib/event-chat-store）。
// ここは投稿時にその言語が揃わなかった発言（旧発言・翻訳失敗時）を
// 閲覧者の言語へ1件だけ訳して補う経路。結果は発言ドキュメントに
// 言語別キャッシュとして保存し、次回からは再翻訳しない。
// 翻訳はプッシュ配信と同じ Cloud Translation（lib/translate.ts）。
// 失敗しても発言の表示自体は止めない（画面は原文だけを出す）。
import { NextResponse } from 'next/server';
import { isLocale, type Locale } from '@/lib/i18n';
import {
  deviceMemberIdFromRequest,
  memberIdFromRequest,
} from '@/lib/event-member-auth';
import { requireExhibitorSession } from '@/lib/exhibitor-session';
import { requireEventOwner } from '@/lib/event-auth';
import { getChatThread } from '@/lib/event-chat-store';
import {
  cacheMessageTranslation,
  getOpenChatMessageById,
  getThreadMessage,
} from '@/lib/event-chat-store';
import {
  cacheMemberChatTranslation,
  getMemberChatMessage,
  getMemberChatThread,
} from '@/lib/member-chat-store';
import { translateToLocale } from '@/lib/translate';

export const dynamic = 'force-dynamic';

interface TranslateBody {
  scope?: unknown;
  threadId?: unknown;
  messageId?: unknown;
  locale?: unknown;
}

/** スレッド発言を読める立場か（当事者の参加者・参加店・主催者）。 */
async function canReadThread(
  request: Request,
  eventId: string,
  threadId: string,
): Promise<boolean> {
  const thread = await getChatThread(eventId, threadId);
  if (!thread) return false;
  const owner = await requireEventOwner(request, eventId);
  if (!('error' in owner)) return true;
  const exhibitor = await requireExhibitorSession(request, eventId);
  if (
    !('error' in exhibitor) &&
    thread.exhibitorId === exhibitor.exhibitor.id
  ) {
    return true;
  }
  const member = await memberIdFromRequest(request, eventId);
  if (!('error' in member) && thread.memberId === member.memberId) {
    return true;
  }
  return false;
}

/** オープン発言を読める立場か（公開ルームなので当事者でなくてもよいが、無認証の乱用は避ける）。 */
async function canReadOpen(
  request: Request,
  eventId: string,
): Promise<boolean> {
  const owner = await requireEventOwner(request, eventId);
  if (!('error' in owner)) return true;
  const exhibitor = await requireExhibitorSession(request, eventId);
  if (!('error' in exhibitor)) return true;
  const member = await memberIdFromRequest(request, eventId);
  return !('error' in member);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;

  let body: TranslateBody;
  try {
    body = (await request.json()) as TranslateBody;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const messageId =
    typeof body.messageId === 'string' ? body.messageId : '';
  const locale: Locale | null = isLocale(body.locale) ? body.locale : null;
  if (!messageId || !locale) {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  let text = '';
  let cached: string | undefined;
  let cacheTarget:
    | { scope: 'thread'; threadId: string; messageId: string }
    | { scope: 'open'; messageId: string }
    | { scope: 'member'; threadId: string; messageId: string };

  if (body.scope === 'thread') {
    const threadId = typeof body.threadId === 'string' ? body.threadId : '';
    if (!threadId) {
      return NextResponse.json(
        { error: 'リクエスト形式が不正です' },
        { status: 400 },
      );
    }
    if (!(await canReadThread(request, eventId, threadId))) {
      return NextResponse.json(
        { error: '発言が見つかりません' },
        { status: 404 },
      );
    }
    const message = await getThreadMessage(eventId, threadId, messageId);
    if (!message) {
      return NextResponse.json(
        { error: '発言が見つかりません' },
        { status: 404 },
      );
    }
    text = message.text;
    cached = message.translations[locale];
    cacheTarget = { scope: 'thread', threadId, messageId };
  } else if (body.scope === 'open') {
    if (!(await canReadOpen(request, eventId))) {
      return NextResponse.json(
        { error: '認証が必要です' },
        { status: 401 },
      );
    }
    const message = await getOpenChatMessageById(eventId, messageId);
    if (!message) {
      return NextResponse.json(
        { error: '発言が見つかりません' },
        { status: 404 },
      );
    }
    text = message.text;
    cached = message.translations[locale];
    cacheTarget = { scope: 'open', messageId };
  } else if (body.scope === 'member') {
    // 参加者同士の発言（スレッドはプロジェクトの外にあるが、翻訳の
    // 入口はこの画面の文脈に合わせてここに置く。当事者だけが読める）
    const threadId = typeof body.threadId === 'string' ? body.threadId : '';
    if (!threadId) {
      return NextResponse.json(
        { error: 'リクエスト形式が不正です' },
        { status: 400 },
      );
    }
    // 参加者同士スレッドの本人キーは端末認証のキー（プロジェクト横断）
    const member = await deviceMemberIdFromRequest(request);
    const thread = await getMemberChatThread(threadId);
    if (
      'error' in member ||
      !thread ||
      !thread.memberIds.includes(member.memberId)
    ) {
      return NextResponse.json(
        { error: '発言が見つかりません' },
        { status: 404 },
      );
    }
    const message = await getMemberChatMessage(threadId, messageId);
    if (!message) {
      return NextResponse.json(
        { error: '発言が見つかりません' },
        { status: 404 },
      );
    }
    text = message.text;
    cached = message.translations[locale];
    cacheTarget = { scope: 'member', threadId, messageId };
  } else {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  if (!text) {
    return NextResponse.json(
      { error: '翻訳できる本文がありません' },
      { status: 400 },
    );
  }
  if (cached) {
    return NextResponse.json({ translated: cached, cached: true });
  }

  const translation = await translateToLocale(text, locale);
  if (!translation) {
    return NextResponse.json(
      { error: '翻訳できませんでした' },
      { status: 502 },
    );
  }
  // キャッシュ保存の失敗で翻訳結果自体は返す（次回また訳せばよい）
  try {
    if (cacheTarget.scope === 'member') {
      await cacheMemberChatTranslation(
        cacheTarget.threadId,
        cacheTarget.messageId,
        locale,
        translation,
      );
    } else {
      await cacheMessageTranslation(eventId, cacheTarget, locale, translation);
    }
  } catch (error) {
    console.error('[chat/translate] 翻訳キャッシュの保存に失敗:', error);
  }
  return NextResponse.json({ translated: translation, cached: false });
}
