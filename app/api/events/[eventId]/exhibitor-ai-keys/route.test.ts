// app/api/events/[eventId]/exhibitor-ai-keys/route.test.ts
// 参加店・協賛の自分専用AIキーの発行応答: 連携URL用トークンと、
// 接続メッセージ用のキー平文・参加店IDが返り、トークン発行には
// 同じキーが渡る（連携URLで受け取るキーとメッセージのキーを
// 同一にするため）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventExhibitor: vi.fn(),
  issueExhibitorAiKey: vi.fn(),
  issueAiConnectToken: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireEventExhibitor: mocks.requireEventExhibitor,
}));
vi.mock('@/lib/ai-connect-token', () => ({
  issueAiConnectToken: mocks.issueAiConnectToken,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  parseAiEditKeyLabel: (label: unknown) => ({
    ok: true,
    label: typeof label === 'string' ? label : '',
  }),
}));
vi.mock('@/lib/exhibitor-ai-key', () => ({
  issueExhibitorAiKey: mocks.issueExhibitorAiKey,
  listExhibitorAiKeys: vi.fn(async () => []),
}));

import { POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventExhibitor.mockResolvedValue({
    exhibitor: { id: 'shop-1' },
  });
  mocks.issueExhibitorAiKey.mockResolvedValue({
    keyId: 'aikey_2',
    key: 'issued-key-123',
  });
  mocks.issueAiConnectToken.mockResolvedValue({
    token: 'token-123',
    expiresAt: '2026-12-25T03:00:00.000Z',
  });
});

describe('POST /api/events/[eventId]/exhibitor-ai-keys', () => {
  it('連携URL用トークンと接続メッセージ用キー・参加店IDが返る', async () => {
    const res = await POST(
      new Request(
        'https://example.com/api/events/event-1/exhibitor-ai-keys',
        {
          method: 'POST',
          body: JSON.stringify({ label: '自分のAI' }),
        },
      ),
      { params: Promise.resolve({ eventId: 'event-1' }) },
    );
    const body = await res.json();
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      keyId: 'aikey_2',
      key: 'issued-key-123',
      exhibitorId: 'shop-1',
      connectToken: 'token-123',
    });
    expect(mocks.issueAiConnectToken).toHaveBeenCalledWith(
      {},
      {
        eventId: 'event-1',
        kind: 'exhibitor',
        keyId: 'aikey_2',
        key: 'issued-key-123',
        exhibitorId: 'shop-1',
      },
    );
  });
});
