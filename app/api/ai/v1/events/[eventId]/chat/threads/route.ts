// app/api/ai/v1/events/[eventId]/chat/threads/route.ts
// AI自動返信: 返信待ちの問い合わせスレッド一覧（主催者の AI 用）。
// AI はこの一覧を定期的に見て、サイトの情報（FAQ・お知らせ・
// 参加店情報）で答えられるものにだけ返信する。答えられないものは
// 返信せずに残し、主催者が管理画面で対応する（エスカレーション）。
// あわせて、回答の材料（FAQ の実効値・お知らせ・チャット設定）を返す。
import { NextResponse } from 'next/server';
import { requireAiEditKey } from '@/lib/event-auth';
import { AI_CHAT_THREAD_LIST_LIMIT } from '@/lib/event-chat';
import {
  listChatMessages,
  listThreadsAwaitingAiReply,
} from '@/lib/event-chat-store';
import {
  buildSiteLegal,
  DEFAULT_SITE_LEGAL_FAQ_ITEMS,
} from '@/lib/event-site-legal';
import { buildNotices, listCampaigns } from '@/lib/event-push';
import { listExhibitors } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const event = guard.event;
  const chat = event.chat;

  const threads = await listThreadsAwaitingAiReply(
    eventId,
    AI_CHAT_THREAD_LIST_LIMIT,
  );
  const withMessages = await Promise.all(
    threads.map(async (thread) => ({
      threadId: thread.id,
      memberName: thread.memberName,
      lastMessageAt: thread.lastMessageAt,
      messages: await listChatMessages(eventId, thread.id, 20),
    })),
  );

  const [campaigns, exhibitors] = await Promise.all([
    listCampaigns(eventId),
    listExhibitors(eventId),
  ]);

  return NextResponse.json({
    aiAutoReplyEnabled: chat.aiAutoReply,
    inquiryEnabled: chat.enabled && chat.inquiryEnabled,
    threads: withMessages,
    context: {
      // FAQ は未編集なら既定の組が効く（本家表示と同じ実効値）
      faq: buildSiteLegal(event).faqItems ?? DEFAULT_SITE_LEGAL_FAQ_ITEMS,
      // お知らせは配信済みプッシュの実効値（プロジェクト既定言語）
      notices: buildNotices(campaigns, event.defaultLocale, event.defaultLocale),
      // 参加店の一覧（名前だけ。住所・メール等の管理情報は出さない）
      shops: exhibitors
        .filter((exhibitor) => exhibitor.kind === 'shop')
        .map((exhibitor) => ({ id: exhibitor.id, name: exhibitor.name })),
      event: {
        name: event.name,
        startDate: event.startDate,
        endDate: event.endDate,
        siteDescription: event.siteDescription,
        gourmetDefinition: event.gourmetDefinition,
      },
    },
    summary: `返信待ちの問い合わせは${threads.length}件です`,
  });
}
