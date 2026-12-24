// app/api/events/[eventId]/exhibitor-ai-keys/route.test.ts
// 参加店・協賛の自分専用AIキーの発行応答: 連携URL用トークンだけが
// 返り、キー平文は応答に入らない（発行画面はURLだけ）。トークン
// 発行には発行したキーと参加店・協賛の区別が渡る（連携URLで
// 受け取るキーを発行したキーと同一にし、接続メッセージの文面を
// 決めるため）。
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
    exhibitor: { id: 'shop-1', kind: 'advertiser' },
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
  it('連携URL用トークンだけが返り、キー平文は入らない', async () => {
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
      connectToken: 'token-123',
    });
    expect(body.key).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('issued-key-123');
    expect(mocks.issueAiConnectToken).toHaveBeenCalledWith(
      {},
      {
        eventId: 'event-1',
        kind: 'exhibitor',
        keyId: 'aikey_2',
        key: 'issued-key-123',
        exhibitorId: 'shop-1',
        exhibitorKind: 'advertiser',
      },
    );
  });
});
