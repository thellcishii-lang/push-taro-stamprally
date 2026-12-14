// app/api/ai/v1/me/images/route.ts
// 参加店・協賛の自分専用キー: 画像ファイルそのもののアップロード。
// 保存先のプロジェクトはキーから特定する（自分のプロジェクトにだけ
// 保存できる）。返した URL を、店舗プロフィールの coverImageUrl・
// photoUrls・freeDish / loginReward の photoUrl、広告主ページの
// imageUrl、広告の下書きの imageUrl にそのまま設定する
// （画像は URL 参照で、コードに焼き込まない）。
// 保存先: events/{eventId}/ai-uploads/{uuid}.{ext}
// 検証（jpg/png/webp、1枚5MBまで）は lib/event-review.ts の
// validateAiUploadPhoto（レビュー写真・店舗写真と同じ規則）。
// 形式は multipart/form-data（フィールド名 file）で、アプリ内の
// 既存のアップロード API と同じ形。
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import { db } from '@/lib/firebase-admin';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import { aiUploadStoragePath, validateAiUploadPhoto } from '@/lib/event-review';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId } = guard;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        error:
          'リクエスト形式が不正です。multipart/form-data で、file フィールドに画像を入れて送ってください。',
      },
      { status: 400 },
    );
  }
  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json(
      {
        error:
          '画像ファイルが必要です。multipart/form-data の file フィールドで送ってください。',
      },
      { status: 400 },
    );
  }

  const validation = validateAiUploadPhoto({
    contentType: file.type,
    size: file.size,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const storagePath = aiUploadStoragePath(
    eventId,
    `${randomUUID()}.${validation.extension}`,
  );
  try {
    const bucket = getStorage().bucket();
    const storedFile = bucket.file(storagePath);
    const buffer = Buffer.from(await file.arrayBuffer());
    await storedFile.save(buffer, {
      metadata: { contentType: file.type },
    });
    await storedFile.makePublic();
    const url = `https://storage.googleapis.com/${bucket.name}/${storagePath}`;
    const summary = `画像をアップロードしました。この URL を、設定したい項目（店舗プロフィールの coverImageUrl・photoUrls、広告主ページの imageUrl、広告の下書きの imageUrl など）にそのまま設定してください。`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'upload',
      target: `images/${storagePath}`,
      summary: `画像をアップロードしました（${storagePath}）`,
    });
    return NextResponse.json({ url, storagePath, summary });
  } catch (error) {
    console.error('[ai/me/images] Storage 保存に失敗:', error);
    return NextResponse.json(
      {
        error:
          '画像のアップロードに失敗しました。時間をおいて再試行してください。',
      },
      { status: 500 },
    );
  }
}
