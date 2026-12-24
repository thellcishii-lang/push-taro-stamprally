// lib/ai-connect-token.test.ts
// AI連携URLのワンタイムトークンのテスト（フェイク Firestore）:
// - 発行したトークンは1度だけ消費でき、消費で受け取るキーは
//   発行したキーと同一（消費後もそのまま効く）
// - 暗号文を持たない旧トークンは、従来どおり消費時にキーが差し替わる
// - 2回目・24時間経過後・キー失効後は消費できない（null）
// - トークン平文・キー平文は保存されない（ハッシュと暗号文のみ。
//   消費したら暗号文も消える）
import { describe, expect, it } from 'vitest';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  AI_CONNECT_TOKEN_TTL_MS,
  aiConnectTokenHash,
  consumeAiConnectToken,
  issueAiConnectToken,
} from './ai-connect-token';
import { findAiEditKeyEvent, issueAiEditKey, revokeAiEditKey } from './event-ai-edit';
import { findExhibitorAiKey, issueExhibitorAiKey } from './exhibitor-ai-key';

// ---- フェイク Firestore（参照チェーンつき） ----

function createFakeDb() {
  const store = new Map<string, { data: Record<string, unknown> }>();
  const convert = (data: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      out[key] =
        value instanceof FieldValue ? { toDate: () => new Date() } : value;
    }
    return out;
  };
  function docRef(path: string): any {
    const id = path.split('/').pop() ?? path;
    return {
      id,
      path,
      parent: {
        parent: path.includes('/')
          ? docRef(path.split('/').slice(0, -2).join('/'))
          : null,
      },
      get: async () => {
        const entry = store.get(path);
        return {
          exists: Boolean(entry),
          id,
          data: () => (entry ? { ...entry.data } : undefined),
        };
      },
      set: async (data: Record<string, unknown>) => {
        store.set(path, { data: convert(data) });
      },
      update: async (data: Record<string, unknown>) => {
        const existing = store.get(path)?.data ?? {};
        store.set(path, { data: { ...existing, ...convert(data) } });
      },
      collection: (name: string) => collectionRef(`${path}/${name}`),
    };
  }
  function collectionRef(path: string) {
    return {
      doc: (id: string) => docRef(`${path}/${id}`),
      get: async () => {
        const prefix = `${path}/`;
        const docs: { id: string; data: () => Record<string, unknown> }[] = [];
        for (const [docPath, entry] of store) {
          if (!docPath.startsWith(prefix)) continue;
          const rest = docPath.slice(prefix.length);
          if (rest.includes('/')) continue;
          docs.push({ id: rest, data: () => ({ ...entry.data }) });
        }
        return { docs };
      },
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => {
          const docs: any[] = [];
          for (const [docPath, entry] of store) {
            if (!docPath.startsWith(`${path}/`)) continue;
            if (entry.data[field] !== value) continue;
            docs.push({
              id: docPath.split('/').pop(),
              ref: docRef(docPath),
              data: () => ({ ...entry.data }),
            });
          }
          return { docs };
        },
      }),
    };
  }
  type DocRef = ReturnType<typeof docRef>;
  const db = {
    collection: (name: string) => collectionRef(name),
    collectionGroup: (name: string) => ({
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => {
          const docs: any[] = [];
          for (const [docPath, entry] of store) {
            const parts = docPath.split('/');
            if (parts[parts.length - 2] !== name) continue;
            if (entry.data[field] !== value) continue;
            docs.push({
              id: parts[parts.length - 1],
              ref: docRef(docPath),
              data: () => ({ ...entry.data }),
            });
          }
          return { docs };
        },
      }),
    }),
    runTransaction: async (
      updateFunction: (transaction: {
        get: (ref: DocRef) => Promise<unknown>;
        update: (ref: DocRef, data: Record<string, unknown>) => void;
      }) => Promise<unknown>,
    ) => {
      const pending: Array<() => Promise<void>> = [];
      const transaction = {
        get: (ref: DocRef) => ref.get(),
        update: (ref: DocRef, data: Record<string, unknown>) => {
          pending.push(() => ref.update(data));
        },
      };
      const result = await updateFunction(transaction);
      for (const op of pending) await op();
      return result;
    },
  };
  return { db: db as unknown as Firestore, store };
}

const NOW = new Date('2026-12-24T03:00:00.000Z');

describe('ai-connect-token（ワンタイム・24時間）', () => {
  it('主催者: 1度だけ消費でき、発行したキーと同じキーが返って消費後も効く', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-1', '自宅のClaude');
    const issued = await issueAiConnectToken(
      db,
      {
        eventId: 'event-1',
        kind: 'organizer',
        keyId: material.keyId,
        key: material.key,
      },
      NOW,
    );
    // 期限は発行から24時間
    expect(new Date(issued.expiresAt).getTime() - NOW.getTime()).toBe(
      AI_CONNECT_TOKEN_TTL_MS,
    );
    // トークン平文・キー平文は保存されていない
    const tokenDoc = store.get(
      `aiConnectTokens/${aiConnectTokenHash(issued.token)}`,
    );
    expect(tokenDoc).toBeDefined();
    expect(JSON.stringify(tokenDoc?.data)).not.toContain(issued.token);
    expect(JSON.stringify(tokenDoc?.data)).not.toContain(material.key);

    const consumed = await consumeAiConnectToken(db, issued.token, NOW);
    expect(consumed?.kind).toBe('organizer');
    expect(consumed?.eventId).toBe('event-1');
    // 発行したキーと同一が返る
    expect(consumed?.key).toBe(material.key);
    expect(consumed?.exhibitorKind).toBeNull();
    // 消費後もそのキーでそのまま接続できる
    expect(
      (await findAiEditKeyEvent(db, material.key))?.eventId,
    ).toBe('event-1');
    // 消費したら暗号文は消えている
    const afterDoc = store.get(
      `aiConnectTokens/${aiConnectTokenHash(issued.token)}`,
    );
    expect(afterDoc?.data.keyCiphertext).toBeNull();
    // 2回目は開けない
    expect(await consumeAiConnectToken(db, issued.token, NOW)).toBeNull();
    // 2回目を開けなくても、キーは効いたまま
    expect(
      (await findAiEditKeyEvent(db, material.key))?.eventId,
    ).toBe('event-1');
  });

  it('旧トークン（暗号文なし）は従来どおり消費時にキーが差し替わる', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      {
        eventId: 'event-1',
        kind: 'organizer',
        keyId: material.keyId,
        key: material.key,
      },
      NOW,
    );
    // この変更前に発行されたトークンを再現する（暗号文を持たない）
    const tokenDoc = store.get(
      `aiConnectTokens/${aiConnectTokenHash(issued.token)}`,
    );
    if (tokenDoc) delete tokenDoc.data.keyCiphertext;
    const consumed = await consumeAiConnectToken(db, issued.token, NOW);
    expect(consumed?.key).toBeTruthy();
    expect(consumed?.key).not.toBe(material.key);
    expect(
      (await findAiEditKeyEvent(db, consumed?.key))?.eventId,
    ).toBe('event-1');
    expect(await findAiEditKeyEvent(db, material.key)).toBeNull();
  });

  it('参加店・協賛: 発行したキーと同じキーが返り、区別も返る', async () => {
    const { db } = createFakeDb();
    const material = await issueExhibitorAiKey(db, 'event-1', 'shop-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      {
        eventId: 'event-1',
        kind: 'exhibitor',
        keyId: material.keyId,
        key: material.key,
        exhibitorId: 'shop-1',
        exhibitorKind: 'advertiser',
      },
      NOW,
    );
    const consumed = await consumeAiConnectToken(db, issued.token, NOW);
    expect(consumed?.kind).toBe('exhibitor');
    expect(consumed?.exhibitorId).toBe('shop-1');
    expect(consumed?.exhibitorKind).toBe('advertiser');
    expect(consumed?.key).toBe(material.key);
    expect(
      (await findExhibitorAiKey(db, material.key))?.exhibitorId,
    ).toBe('shop-1');
    expect(await consumeAiConnectToken(db, issued.token, NOW)).toBeNull();
  });

  it('区別を持たない旧トークンは参加店レコードから区別を引く', async () => {
    const { db, store } = createFakeDb();
    const material = await issueExhibitorAiKey(db, 'event-1', 'shop-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      {
        eventId: 'event-1',
        kind: 'exhibitor',
        keyId: material.keyId,
        key: material.key,
        exhibitorId: 'shop-1',
      },
      NOW,
    );
    // この変更前に発行されたトークンを再現する（区別を持たない）
    const tokenDoc = store.get(
      `aiConnectTokens/${aiConnectTokenHash(issued.token)}`,
    );
    if (tokenDoc) delete tokenDoc.data.exhibitorKind;
    store.set('events/event-1/exhibitors/shop-1', {
      data: { kind: 'advertiser' },
    });
    const consumed = await consumeAiConnectToken(db, issued.token, NOW);
    expect(consumed?.exhibitorKind).toBe('advertiser');
    expect(consumed?.key).toBe(material.key);
  });

  it('24時間を過ぎたら開けない', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      { eventId: 'event-1', kind: 'organizer', keyId: material.keyId, key: material.key },
      NOW,
    );
    const after = new Date(NOW.getTime() + AI_CONNECT_TOKEN_TTL_MS + 1000);
    expect(await consumeAiConnectToken(db, issued.token, after)).toBeNull();
  });

  it('キーが失効していたら開けない', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      { eventId: 'event-1', kind: 'organizer', keyId: material.keyId, key: material.key },
      NOW,
    );
    await revokeAiEditKey(db, 'event-1', material.keyId);
    expect(await consumeAiConnectToken(db, issued.token, NOW)).toBeNull();
  });

  it('存在しない・形の違うトークンは開けない', async () => {
    const { db } = createFakeDb();
    expect(await consumeAiConnectToken(db, 'no-such-token', NOW)).toBeNull();
    expect(await consumeAiConnectToken(db, 'a b', NOW)).toBeNull();
    expect(await consumeAiConnectToken(db, '', NOW)).toBeNull();
  });
});
