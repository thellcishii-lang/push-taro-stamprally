// app/api/ai/v1/events/[eventId]/images/route.ts
// AI編集: 画像アップロード。主催者が AI とのチャットで渡した画像を
// AI が受け取り、ここへアップロードして返った URL を対象の項目
// （topVisual・説明ページの画像・クーポンや参加店の画像など）に置く。
// 保存先・検証は主催者本人の site-image と同じ作法
// （events/{eventId}/site-images/{uuid}.{ext}、jpg/png/webp・1枚5MBまで）。
// アップロードしただけでは表示は変わらない（URL を各項目へ保存して初めて出る）。
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import { requireAiEditKey } from '@/lib/event-auth';
import { validateAiUploadPhoto } from '@/lib/event-review';
import { siteImageStoragePath } from '@/lib/event-site';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'file が必要です' }, { status: 400 });
  }

  const validation = validateAiUploadPhoto({
    contentType: file.type,
    size: file.size,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const storagePath = siteImageStoragePath(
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
    return NextResponse.json({
      url,
      storagePath,
      summary: '画像をアップロードしました。返った URL を対象の項目に設定してください。',
    });
  } catch (error) {
    console.error('[ai/images] Storage 保存に失敗:', error);
    return NextResponse.json(
      { error: '画像のアップロードに失敗しました' },
      { status: 500 },
    );
  }
}
