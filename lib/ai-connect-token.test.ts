// lib/ai-connect-token.test.ts
// AI連携URLのトークンのテスト（フェイク Firestore。DX-taro形）:
// - 発行したトークンは何度でも開け、受け取るキーは発行したキーと
//   同一（ベースURLでの接続が失効まで使える）
// - 本文表示猶予は最初に開いてから30分。過ぎても開けるが
//   bodyVisible は false。未開封のまま24時間経過後は開けない
// - 暗号文を持たない旧トークンは、最初に開いたときに1回だけキーが
//   差し替わり、以後は同じキーが返る
// - キー失効後は開けない（失効時の暗号文削除でも止まる）
// - トークン平文・キー平文は保存されない（ハッシュと暗号文のみ）
import { describe, expect, it } from 'vitest';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  AI_CONNECT_PAGE_WINDOW_MS,
  AI_CONNECT_TOKEN_TTL_MS,
  aiConnectTokenHash,
  invalidateAiConnectTokensForKey,
  issueAiConnectToken,
  openAiConnectToken,
  parseAiConnectToken,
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

describe('ai-connect-token（DX-taro形・30分猶予）', () => {
  it('主催者: 何度でも開け、発行したキーと同じキーが返って効き続ける', async () => {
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

    // トークンはドットの無い1文字列
    expect(issued.token).not.toContain('.');
    expect(parseAiConnectToken(issued.token)).toBe(issued.token);
    const opened = await openAiConnectToken(db, issued.token, NOW);
    expect(opened?.kind).toBe('organizer');
    expect(opened?.eventId).toBe('event-1');
    // 発行したキーと同一が返る
    expect(opened?.key).toBe(material.key);
    expect(opened?.exhibitorKind).toBeNull();
    expect(opened?.bodyVisible).toBe(true);
    expect(opened?.openedAt.getTime()).toBe(NOW.getTime());
    expect(
      (await findAiEditKeyEvent(db, material.key))?.eventId,
    ).toBe('event-1');
    // 開いても暗号文は消えない（ベースURL中継で失効まで使う）
    const afterDoc = store.get(
      `aiConnectTokens/${aiConnectTokenHash(issued.token)}`,
    );
    expect(afterDoc?.data.keyCiphertext).toBeTruthy();
    // 30分以内なら何度でも本文表示可で開ける
    const within = new Date(NOW.getTime() + AI_CONNECT_PAGE_WINDOW_MS - 1000);
    const reopened = await openAiConnectToken(db, issued.token, within);
    expect(reopened?.key).toBe(material.key);
    expect(reopened?.bodyVisible).toBe(true);
    // 30分を過ぎると本文は出せないが、ベースURL接続用には開ける
    const after30 = new Date(NOW.getTime() + AI_CONNECT_PAGE_WINDOW_MS + 1000);
    const late = await openAiConnectToken(db, issued.token, after30);
    expect(late?.key).toBe(material.key);
    expect(late?.bodyVisible).toBe(false);
    // 発行から24時間を過ぎても、一度開いていれば失効まで使える
    const after24 = new Date(NOW.getTime() + AI_CONNECT_TOKEN_TTL_MS + 1000);
    expect((await openAiConnectToken(db, issued.token, after24))?.key).toBe(
      material.key,
    );
  });

  it('旧トークン（暗号文なし）は最初に開いたとき1回だけキーが差し替わり、以後は同じキーが返る', async () => {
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
    const opened = await openAiConnectToken(db, issued.token, NOW);
    expect(opened?.key).toBeTruthy();
    expect(opened?.key).not.toBe(material.key);
    expect(
      (await findAiEditKeyEvent(db, opened?.key))?.eventId,
    ).toBe('event-1');
    expect(await findAiEditKeyEvent(db, material.key)).toBeNull();
    // 2回目以降も差し替え後の同じキーが返る（ベースURLが使える）
    const again = await openAiConnectToken(
      db,
      issued.token,
      new Date(NOW.getTime() + AI_CONNECT_PAGE_WINDOW_MS + 1000),
    );
    expect(again?.key).toBe(opened?.key);
    expect(again?.bodyVisible).toBe(false);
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
    const opened = await openAiConnectToken(db, issued.token, NOW);
    expect(opened?.kind).toBe('exhibitor');
    expect(opened?.exhibitorId).toBe('shop-1');
    expect(opened?.exhibitorKind).toBe('advertiser');
    expect(opened?.key).toBe(material.key);
    expect(
      (await findExhibitorAiKey(db, material.key))?.exhibitorId,
    ).toBe('shop-1');
    // 何度でも開ける（同じキー）
    expect((await openAiConnectToken(db, issued.token, NOW))?.key).toBe(
      material.key,
    );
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
    const opened = await openAiConnectToken(db, issued.token, NOW);
    expect(opened?.exhibitorKind).toBe('advertiser');
    expect(opened?.key).toBe(material.key);
  });

  it('未開封のまま24時間を過ぎたら開けない', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      { eventId: 'event-1', kind: 'organizer', keyId: material.keyId, key: material.key },
      NOW,
    );
    const after = new Date(NOW.getTime() + AI_CONNECT_TOKEN_TTL_MS + 1000);
    expect(await openAiConnectToken(db, issued.token, after)).toBeNull();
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
    expect(await openAiConnectToken(db, issued.token, NOW)).toBeNull();
  });

  it('存在しない・形の違うトークンは開けない', async () => {
    const { db } = createFakeDb();
    expect(await openAiConnectToken(db, 'no-such-token', NOW)).toBeNull();
    expect(await openAiConnectToken(db, 'a b', NOW)).toBeNull();
    expect(await openAiConnectToken(db, '', NOW)).toBeNull();
    expect(parseAiConnectToken('a.b.c')).toBeNull();
  });

  it('失効時の暗号文削除でベースURL接続も止まる', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      { eventId: 'event-1', kind: 'organizer', keyId: material.keyId, key: material.key },
      NOW,
    );
    expect((await openAiConnectToken(db, issued.token, NOW))?.key).toBe(
      material.key,
    );
    await invalidateAiConnectTokensForKey(db, {
      eventId: 'event-1',
      kind: 'organizer',
      keyId: material.keyId,
    });
    const doc = store.get(
      `aiConnectTokens/${aiConnectTokenHash(issued.token)}`,
    );
    expect(doc?.data.keyCiphertext).toBeNull();
    expect(await openAiConnectToken(db, issued.token, NOW)).toBeNull();
  });

  it('旧仕様で消費済みのトークンは開けない', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-1', 'AI');
    const issued = await issueAiConnectToken(
      db,
      { eventId: 'event-1', kind: 'organizer', keyId: material.keyId, key: material.key },
      NOW,
    );
    const doc = store.get(
      `aiConnectTokens/${aiConnectTokenHash(issued.token)}`,
    );
    if (doc) {
      doc.data.consumedAt = NOW;
      doc.data.keyCiphertext = null;
    }
    expect(await openAiConnectToken(db, issued.token, NOW)).toBeNull();
  });
});
