// app/api/ai/v1/events/[eventId]/gacha/route.ts
// AI編集: ガチャ設定の取得・更新。
// 検証・保存は管理画面の API とまったく同じ経路
// （lib/event.ts の normalize 群 → updateEvent）を通す。
//
// ガチャ設定の変更は景品（当選クーポンの出方）に触れるため、
// 広告の承認などと同じ確認ルールで守る: 景品に影響する変更
// （オンオフの切り替え・等位・景品名・確率・当選上限の変更）は、
// 主催者の確認（body の confirmed: true）が無ければ実行せず、
// 409 と変更内容の要約を返す。AI は要約を主催者に提示して確認を
// 取り、confirmed: true で再送する。同じ内容の再送は影響なしで通る。
// 既に抽選した参加者の結果と発行済みの当選クーポンは、設定変更の
// 影響を受けない。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  gachaSettingsChangeAffectsPrizes,
  normalizeGachaEnabled,
  normalizeGachaPrizes,
} from '@/lib/event';
import { updateEvent } from '@/lib/event-store';
import { recordAiEditLog, summarizeGachaSettingsDiff } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json({
    gachaEnabled: guard.event.gachaEnabled,
    gachaPrizes: guard.event.gachaPrizes,
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  let next: {
    gachaEnabled: boolean;
    gachaPrizes: ReturnType<typeof normalizeGachaPrizes>;
  };
  try {
    next = {
      gachaEnabled: normalizeGachaEnabled(body.gachaEnabled),
      gachaPrizes: normalizeGachaPrizes(body.gachaPrizes),
    };
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '入力内容が不正です。内容を直して再送してください。',
      },
      { status: 400 },
    );
  }

  const before = {
    gachaEnabled: guard.event.gachaEnabled,
    gachaPrizes: guard.event.gachaPrizes,
  };
  const changes = summarizeGachaSettingsDiff(before, next);

  // 景品に影響する変更は主催者の確認が必須（確認カードのルール）。
  if (
    gachaSettingsChangeAffectsPrizes(before, next) &&
    body.confirmed !== true
  ) {
    return NextResponse.json(
      {
        error:
          'ガチャ設定の変更は景品（当選クーポン）に影響するため、主催者の確認が必要です。変更内容を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        changes,
        proposed: next,
        summary: changes.join('／'),
      },
      { status: 409 },
    );
  }

  try {
    await updateEvent(eventId, next);
  } catch (error) {
    console.error('[ai/gacha] 保存に失敗:', error);
    return NextResponse.json(
      { error: 'ガチャ設定の保存に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const summary =
    changes.length > 0
      ? changes.join('／')
      : 'ガチャ設定に変更はありませんでした';
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'gacha',
    summary,
  });
  return NextResponse.json({ ...next, summary });
}
