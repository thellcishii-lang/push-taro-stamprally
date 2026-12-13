// lib/exhibitor-ai-key.test.ts
// 自分専用キーの発行・検索・失効（lib/exhibitor-ai-key.ts）の検証:
// - 発行したキーはキー単体から所属（プロジェクト・本人）を引ける
// - 失効したキーは引けない（401 の根拠）
// - 主催者のAI編集キー（aiEditKeys 側）は自分専用キーとして引けない
// - 他店のキーは失効できない（本人のキーだけ）
// Firestore はメモリ上の最小フェイクで代用し、ハッシュ化・照合は
// 実物（scrypt）を通す。
import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  findExhibitorAiKey,
  issueExhibitorAiKey,
  listExhibitorAiKeys,
  revokeExhibitorAiKey,
} from './exhibitor-ai-key';
import { hashQueueKey } from './event-social';
import { aiEditKeyLookupHash } from './event-ai-edit';

interface FakeDoc {
  id: string;
  data: Record<string, unknown>;
  ref: {
    parent: { parent: { id: string } };
    get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
    update: (patch: Record<string, unknown>) => Promise<void>;
  };
}

function createFakeDb() {
  // events/{eventId}/exhibitorAiKeys/{keyId}
  const store = new Map<string, Record<string, unknown>>();
  const docKey = (eventId: string, keyId: string) => `${eventId}/${keyId}`;

  function docRef(eventId: string, keyId: string) {
    return {
      parent: { parent: { id: eventId } },
      async get() {
        const data = store.get(docKey(eventId, keyId));
        return { exists: data !== undefined, data: () => data };
      },
      async set(data: Record<string, unknown>) {
        store.set(docKey(eventId, keyId), { ...data });
      },
      async update(patch: Record<string, unknown>) {
        const current = store.get(docKey(eventId, keyId));
        if (current) store.set(docKey(eventId, keyId), { ...current, ...patch });
      },
    };
  }

  const db = {
    collection: () => ({
      doc: (eventId: string) => ({
        collection: () => ({
          doc: (keyId: string) => docRef(eventId, keyId),
          where: (field: string, _op: string, value: unknown) => ({
            get: async () => ({
              docs: [...store.entries()]
                .filter(
                  ([key, data]) =>
                    key.startsWith(`${eventId}/`) && data[field] === value,
                )
                .map(([key, data]) => ({
                  id: key.split('/')[1],
                  data: () => data,
                  ref: docRef(eventId, key.split('/')[1]),
                })),
            }),
          }),
        }),
      }),
    }),
    collectionGroup: () => ({
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => ({
          docs: [...store.entries()]
            .filter(([, data]) => data[field] === value)
            .map(([key, data]) => {
              const [eventId, keyId] = key.split('/');
              return { id: keyId, data: () => data, ref: docRef(eventId, keyId) };
            }),
        }),
      }),
    }),
    // テスト用の直接投入（主催者キーの混入など）
    __put: (eventId: string, keyId: string, data: Record<string, unknown>) => {
      store.set(docKey(eventId, keyId), data);
    },
  };
  return db as unknown as Firestore & {
    __put: (eventId: string, keyId: string, data: Record<string, unknown>) => void;
  };
}

describe('exhibitor-ai-key', () => {
  it('発行したキーはキー単体から所属を引ける', async () => {
    const db = createFakeDb();
    const material = await issueExhibitorAiKey(db, 'event-1', 'shop-1', '自分のAI');
    const resolved = await findExhibitorAiKey(db, material.key);
    expect(resolved).toEqual({
      eventId: 'event-1',
      exhibitorId: 'shop-1',
      keyId: material.keyId,
      label: '自分のAI',
    });
  });

  it('失効したキーは引けない', async () => {
    const db = createFakeDb();
    const material = await issueExhibitorAiKey(db, 'event-1', 'shop-1', 'AI');
    const revoked = await revokeExhibitorAiKey(
      db,
      'event-1',
      'shop-1',
      material.keyId,
    );
    expect(revoked).toBe(true);
    expect(await findExhibitorAiKey(db, material.key)).toBeNull();
  });

  it('他店のキーは失効できず、キーも生き続ける', async () => {
    const db = createFakeDb();
    const material = await issueExhibitorAiKey(db, 'event-1', 'shop-1', 'AI');
    const revoked = await revokeExhibitorAiKey(
      db,
      'event-1',
      'shop-2',
      material.keyId,
    );
    expect(revoked).toBe(false);
    expect(await findExhibitorAiKey(db, material.key)).not.toBeNull();
  });

  it('主催者のAI編集キー（exhibitorId を持たない）は引けない', async () => {
    const db = createFakeDb();
    // 主催者キーの形（exhibitorAiKeys には本来入らないが、万一
    // 検索用ハッシュが一致しても exhibitorId が無ければ候補から外れる）
    const organizerKey = 'organizer-secret-key';
    db.__put('event-1', 'aikey_org', {
      keyHash: await hashQueueKey(organizerKey),
      keyLookupHash: aiEditKeyLookupHash(organizerKey),
      label: '主催者のAI',
      revokedAt: null,
    });
    expect(await findExhibitorAiKey(db, organizerKey)).toBeNull();
  });

  it('一覧は自分のキーだけを返す', async () => {
    const db = createFakeDb();
    await issueExhibitorAiKey(db, 'event-1', 'shop-1', 'A');
    await issueExhibitorAiKey(db, 'event-1', 'shop-2', 'B');
    const keys = await listExhibitorAiKeys(db, 'event-1', 'shop-1');
    expect(keys).toHaveLength(1);
    expect(keys[0].label).toBe('A');
    expect(keys[0].revoked).toBe(false);
  });

  it('空・不正なキーは引けない', async () => {
    const db = createFakeDb();
    expect(await findExhibitorAiKey(db, null)).toBeNull();
    expect(await findExhibitorAiKey(db, '')).toBeNull();
    expect(await findExhibitorAiKey(db, 'no-such-key')).toBeNull();
  });
});
