// lib/event-auth-exhibitor.test.ts
// requireExhibitorAiKey（参加店・協賛の自分専用キーの認証ガード）の検証:
// - キー不一致・失効=401、本人が削除済み=401、レート制限超過=429
// - 正常時はキーが指す本人だけが返る（他店には触れない）
// - 主催者のAI編集キーは別のコレクションで引くため、このガードでは通らない
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  findExhibitorAiKey: vi.fn(),
  consumeExhibitorAiKeyQuota: vi.fn(),
  getExhibitor: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({
  db: {},
  authAdmin: { verifyIdToken: vi.fn() },
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  verifyAiEditKey: vi.fn(),
  consumeAiEditQuota: vi.fn(),
}));
vi.mock('@/lib/exhibitor-ai-key', () => ({
  findExhibitorAiKey: mocks.findExhibitorAiKey,
  consumeExhibitorAiKeyQuota: mocks.consumeExhibitorAiKeyQuota,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: vi.fn(),
  shouldBlockForPasswordChange: vi.fn(),
}));

import { requireExhibitorAiKey } from './event-auth';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';
const EVENT = { id: EVENT_ID, ownerUid: 'owner-1', name: 'テストプロジェクト' };
const EXHIBITOR = {
  id: EXHIBITOR_ID,
  kind: 'advertiser',
  name: '協賛社A',
};

function requestWithKey(key?: string) {
  return new Request('http://localhost/api/ai/v1/me', {
    headers: key ? { 'X-AI-Key': key } : {},
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getEvent.mockResolvedValue(EVENT);
  mocks.findExhibitorAiKey.mockResolvedValue({
    keyId: 'exkey_1',
    label: '自分のClaude',
    eventId: EVENT_ID,
    exhibitorId: EXHIBITOR_ID,
  });
  mocks.consumeExhibitorAiKeyQuota.mockResolvedValue({ allowed: true });
  mocks.getExhibitor.mockResolvedValue(EXHIBITOR);
});

describe('requireExhibitorAiKey', () => {
  it('正常時はキー・プロジェクト・本人を返す', async () => {
    const result = await requireExhibitorAiKey(requestWithKey('secret'));
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.keyId).toBe('exkey_1');
      expect(result.eventId).toBe(EVENT_ID);
      expect(result.exhibitor.id).toBe(EXHIBITOR_ID);
    }
    // 本人の取得は、キーが指す eventId / exhibitorId の組だけで行う
    expect(mocks.getExhibitor).toHaveBeenCalledWith(EVENT_ID, EXHIBITOR_ID);
  });

  it('キーが無い・一致しない場合は 401', async () => {
    mocks.findExhibitorAiKey.mockResolvedValue(null);
    const result = await requireExhibitorAiKey(requestWithKey('wrong'));
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.status).toBe(401);
    }
    expect(mocks.getExhibitor).not.toHaveBeenCalled();
  });

  it('主催者のAI編集キーは自分専用キーとしては通らない', async () => {
    // 主催者キーは exhibitorAiKeys コレクションに無いため lookup が null になる
    mocks.findExhibitorAiKey.mockResolvedValue(null);
    const result = await requireExhibitorAiKey(
      requestWithKey('organizer-key'),
    );
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.status).toBe(401);
    }
  });

  it('本人が削除済みなら 401', async () => {
    mocks.getExhibitor.mockResolvedValue(null);
    const result = await requireExhibitorAiKey(requestWithKey('secret'));
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.status).toBe(401);
    }
  });

  it('レート制限を超えたら 429', async () => {
    mocks.consumeExhibitorAiKeyQuota.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 30,
    });
    const result = await requireExhibitorAiKey(requestWithKey('secret'));
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.status).toBe(429);
    }
  });
});
