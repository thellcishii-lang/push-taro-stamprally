// app/api/ai/v1/events/[eventId]/visitor-settings/route.ts
// AI編集: 参加者画面設定（帯の表示名・ホーム画面アイコン）の
// 取得・更新。管理画面の設定画面「参加者画面設定」とまったく同じ
// 検証（lib/event.ts の normalizeBandDisplayName /
// normalizeAppIconUrl → updateEvent）を通す。
// - bandDisplayName: 参加者トップの帯に出る名前。省略で現在値を
//   維持し、null で未設定（ラリー名表示）に戻す。
// - appIconUrl: ホーム画面に追加したときのアイコン画像URL
//   （https のみ）。省略で現在値を維持し、null で既定アイコンに戻す。
//   画像のアップロード自体は AI の画像入口（/me/images ではなく
//   サイト画像の経路）ではなく、管理画面のアップロードか、既に
//   公開されている https URL の指定でまかなう。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  normalizeAppIconUrl,
  normalizeBandDisplayName,
} from '@/lib/event';
import { updateEvent } from '@/lib/event-store';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json({
    visitorSettings: {
      bandDisplayName: guard.event.bandDisplayName,
      appIconUrl: guard.event.appIconUrl,
    },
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

  let bandDisplayName = guard.event.bandDisplayName;
  let appIconUrl = guard.event.appIconUrl;
  try {
    if (body.bandDisplayName !== undefined) {
      bandDisplayName = normalizeBandDisplayName(body.bandDisplayName);
    }
    if (body.appIconUrl !== undefined) {
      appIconUrl = normalizeAppIconUrl(body.appIconUrl);
    }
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

  const changes: string[] = [];
  if (guard.event.bandDisplayName !== bandDisplayName) {
    changes.push(
      bandDisplayName
        ? `参加者トップの表示名を「${bandDisplayName}」に変更しました`
        : '参加者トップの表示名を未設定（ラリー名表示）に戻しました',
    );
  }
  if (guard.event.appIconUrl !== appIconUrl) {
    changes.push(
      appIconUrl
        ? 'ホーム画面アイコンを変更しました'
        : 'ホーム画面アイコンを既定に戻しました',
    );
  }

  try {
    await updateEvent(eventId, { bandDisplayName, appIconUrl });
  } catch (error) {
    console.error('[ai/visitor-settings] 保存に失敗:', error);
    return NextResponse.json(
      { error: '参加者画面設定の保存に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const summary =
    changes.length > 0
      ? changes.join('／')
      : '参加者画面設定に変更はありませんでした';
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'visitor-settings',
    summary,
  });
  return NextResponse.json({
    visitorSettings: { bandDisplayName, appIconUrl },
    summary,
  });
}
