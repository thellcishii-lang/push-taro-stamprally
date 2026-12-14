// app/api/ai/v1/me/images/route.test.ts
// 自分専用キーの画像アップロード:
// - 認証（キー）が通らないと保存されない
// - 検証（jpg/png/webp、5MBまで。validateAiUploadPhoto の実物）に
//   通らないファイルは 400 で保存されない
// - 保存先はキーのプロジェクトの ai-uploads 配下だけ
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  recordAiEditLog: vi.fn(),
  save: vi.fn(),
  makePublic: vi.fn(),
  bucketName: 'test-bucket',
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({
      name: mocks.bucketName,
      file: (path: string) => ({
        save: (buffer: Buffer, opts: unknown) => mocks.save(path, buffer, opts),
        makePublic: () => mocks.makePublic(path),
      }),
    }),
  }),
}));

import { POST } from './route';

function guard() {
  return {
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: 'event-1',
    event: { id: 'event-1', ownerUid: 'owner-1' },
    exhibitor: { id: 'exhibitor-1', kind: 'shop', name: 'テスト食堂' },
  };
}

function uploadRequest(file: File | null) {
  const form = new FormData();
  if (file) form.set('file', file);
  return new Request('http://localhost/api/ai/v1/me/images', {
    method: 'POST',
    headers: { 'X-AI-Key': 'secret' },
    body: form,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireExhibitorAiKey.mockResolvedValue(guard());
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.save.mockResolvedValue(undefined);
  mocks.makePublic.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/me/images', () => {
  it('画像を自分のプロジェクトの ai-uploads に保存して URL を返す', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'hero.png', {
      type: 'image/png',
    });
    const response = await POST(uploadRequest(file));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.storagePath).toMatch(/^events\/event-1\/ai-uploads\/.+\.png$/);
    expect(body.url).toBe(
      `https://storage.googleapis.com/test-bucket/${body.storagePath}`,
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.makePublic).toHaveBeenCalledTimes(1);
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      'event-1',
      expect.objectContaining({ action: 'upload' }),
    );
  });

  it('キーが不正なら 401 で保存されない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue({
      error: NextResponse.json(
        { error: 'キーが正しくありません。' },
        { status: 401 },
      ),
    });
    const file = new File([new Uint8Array([1])], 'hero.png', {
      type: 'image/png',
    });
    const response = await POST(uploadRequest(file));
    expect(response.status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('対応していない形式（gif）は 400 で保存されない', async () => {
    const file = new File([new Uint8Array([1])], 'anim.gif', {
      type: 'image/gif',
    });
    const response = await POST(uploadRequest(file));
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('5MBを超えるファイルは 400 で保存されない', async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    const file = new File([big], 'big.jpg', { type: 'image/jpeg' });
    const response = await POST(uploadRequest(file));
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('file フィールドが無ければ 400', async () => {
    const response = await POST(uploadRequest(null));
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
