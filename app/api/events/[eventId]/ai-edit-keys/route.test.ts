// app/api/events/[eventId]/ai-edit-keys/route.test.ts
// 主催者AI編集キーの発行応答: 連携URL用トークンだけが返り、
// キー平文は応答に入らない（発行画面はURLだけ）。トークン発行には
// 発行したキーが渡る（連携URLで受け取るキーを発行したキーと
// 同一にするため）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  issueAiEditKey: vi.fn(),
  issueAiConnectToken: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/ai-connect-token', () => ({
  issueAiConnectToken: mocks.issueAiConnectToken,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  issueAiEditKey: mocks.issueAiEditKey,
  listAiEditKeys: vi.fn(async () => []),
  parseAiEditKeyLabel: (label: unknown) => ({
    ok: true,
    label: typeof label === 'string' ? label : '',
  }),
}));

import { POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({ user: { uid: 'owner-1' } });
  mocks.issueAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    key: 'issued-key-123',
  });
  mocks.issueAiConnectToken.mockResolvedValue({
    token: 'token-123',
    expiresAt: '2026-12-25T03:00:00.000Z',
  });
});

describe('POST /api/events/[eventId]/ai-edit-keys', () => {
  it('連携URL用トークンだけが返り、キー平文は入らない', async () => {
    const res = await POST(
      new Request('https://example.com/api/events/event-1/ai-edit-keys', {
        method: 'POST',
        body: JSON.stringify({ label: '自分のAI' }),
      }),
      { params: Promise.resolve({ eventId: 'event-1' }) },
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      keyId: 'aikey_1',
      connectToken: 'token-123',
    });
    expect(body.key).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('issued-key-123');
    expect(mocks.issueAiConnectToken).toHaveBeenCalledWith(
      {},
      {
        eventId: 'event-1',
        kind: 'organizer',
        keyId: 'aikey_1',
        key: 'issued-key-123',
      },
    );
  });
});
