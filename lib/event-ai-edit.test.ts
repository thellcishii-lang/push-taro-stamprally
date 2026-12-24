// lib/event-ai-edit.test.ts
// AI編集基盤のテスト:
// - キー素材の生成・ラベルの検証（純粋関数）
// - レート制限の判定（純粋関数）
// - サイト設定の差分要約（純粋関数）
// - キーの発行・照合・失効と編集履歴（フェイク Firestore）
import { describe, expect, it } from 'vitest';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  AI_EDIT_RATE_LIMIT_PER_DAY,
  AI_EDIT_RATE_LIMIT_PER_MINUTE,
  consumeAiEditQuota,
  emptyAiEditQuotaState,
  evaluateAiEditQuota,
  findAiEditKeyEvent,
  generateAiEditKeyMaterial,
  isAiEditKeyExpired,
  issueAiEditKey,
  jstDayKey,
  listAiEditKeys,
  listAiEditLogs,
  parseAiEditKeyLabel,
  pickAiSiteSeo,
  pickAiSiteSettings,
  recordAiEditLog,
  revokeAiEditKey,
  summarizeGachaSettingsDiff,
  summarizeSiteSeoDiff,
  summarizeSiteSettingsDiff,
  verifyAiEditKey,
} from './event-ai-edit';
import { emptySiteChatSettings, type SiteSettings } from './event-site';

// ---- フェイク Firestore（参照チェーンつき） ----

interface DocEntry {
  data: Record<string, unknown>;
}

function createFakeDb(seed: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, DocEntry>(
    Object.entries(seed).map(([path, data]) => [path, { data: { ...data } }]),
  );
  let autoId = 0;

  // FieldValue.serverTimestamp() は、本番では読み戻し時に Timestamp
  // （toDate を持つ）になる。フェイクでも同じ形に倒す。
  const convert = (data: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      out[key] =
        value instanceof FieldValue
          ? { toDate: () => new Date() }
          : value;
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
      doc: (id?: string) =>
        docRef(`${path}/${id ?? `auto-${++autoId}`}`),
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

const EVENT_ID = 'event-1';
const keysPath = (keyId: string) =>
  `events/${EVENT_ID}/aiEditKeys/${keyId}`;

// ---- 純粋関数 ----

describe('generateAiEditKeyMaterial（キー素材）', () => {
  it('aikey_ 形式のIDと平文キーを生成し、毎回異なる', () => {
    const a = generateAiEditKeyMaterial();
    const b = generateAiEditKeyMaterial();
    expect(a.keyId).toMatch(/^aikey_[0-9a-f]{18}$/);
    expect(a.key.length).toBeGreaterThanOrEqual(40);
    expect(a.keyId).not.toBe(b.keyId);
    expect(a.key).not.toBe(b.key);
  });
});

describe('parseAiEditKeyLabel（ラベル検証）', () => {
  it('未指定は「AI」に倒す', () => {
    expect(parseAiEditKeyLabel(undefined)).toEqual({ ok: true, label: 'AI' });
    expect(parseAiEditKeyLabel('  ')).toEqual({ ok: true, label: 'AI' });
  });
  it('前後の空白を取り除く', () => {
    expect(parseAiEditKeyLabel(' 自宅のClaude ')).toEqual({
      ok: true,
      label: '自宅のClaude',
    });
  });
  it('長すぎるラベルと文字列以外は弾く', () => {
    expect(parseAiEditKeyLabel('x'.repeat(51)).ok).toBe(false);
    expect(parseAiEditKeyLabel(123).ok).toBe(false);
  });
});

describe('jstDayKey', () => {
  it('JST の日付を返す（UTC 15時 = JST 翌0時）', () => {
    expect(jstDayKey(new Date('2026-12-01T14:59:59Z'))).toBe('2026-12-01');
    expect(jstDayKey(new Date('2026-12-01T15:00:00Z'))).toBe('2026-12-02');
  });
});

describe('evaluateAiEditQuota（レート制限）', () => {
  const now = new Date('2026-12-01T10:30:00Z');

  it('範囲内なら消費して数える', () => {
    const result = evaluateAiEditQuota(emptyAiEditQuotaState(now), now);
    expect(result.allowed).toBe(true);
    expect(result.state.minuteCount).toBe(1);
    expect(result.state.dayCount).toBe(1);
  });

  it('1分の上限に達したら拒否し、消費しない', () => {
    const state = {
      ...emptyAiEditQuotaState(now),
      minuteCount: AI_EDIT_RATE_LIMIT_PER_MINUTE,
      dayCount: 10,
    };
    const result = evaluateAiEditQuota(state, now);
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(result.state.minuteCount).toBe(AI_EDIT_RATE_LIMIT_PER_MINUTE);
    }
  });

  it('1日の上限に達したら拒否する', () => {
    const state = {
      ...emptyAiEditQuotaState(now),
      dayCount: AI_EDIT_RATE_LIMIT_PER_DAY,
    };
    expect(evaluateAiEditQuota(state, now).allowed).toBe(false);
  });

  it('ウィンドウが変われば数え直す', () => {
    const state = {
      minuteKey: 0,
      minuteCount: AI_EDIT_RATE_LIMIT_PER_MINUTE,
      dayKey: '2026-11-30',
      dayCount: AI_EDIT_RATE_LIMIT_PER_DAY,
    };
    const result = evaluateAiEditQuota(state, now);
    expect(result.allowed).toBe(true);
    expect(result.state.minuteCount).toBe(1);
    expect(result.state.dayCount).toBe(1);
  });
});

describe('summarizeSiteSettingsDiff（差分要約）', () => {
  const base: SiteSettings = {
    siteDescription: '',
    gourmetDefinition: '',
    heroImageUrl: null,
    topVisual: null,
    siteIconUrl: null,
    themeColor: null,
    siteNotes: [],
    topBlocks: [],
    chat: emptySiteChatSettings(),
  };

  it('変更が無ければ空', () => {
    expect(summarizeSiteSettingsDiff(base, base)).toEqual([]);
  });

  it('テーマカラーとお知らせの変更を要約する', () => {
    const after: SiteSettings = {
      ...base,
      themeColor: '#123abc',
      siteNotes: [{ title: '集合場所', body: '駅前に集合してください' }],
    };
    const lines = summarizeSiteSettingsDiff(base, after);
    expect(lines).toContain('テーマカラーを #123abc に変更しました');
    expect(lines).toContain('お知らせ（追加事項）を 1 件に変更しました');
  });

  it('スクラブへの変更を要約する', () => {
    const after: SiteSettings = {
      ...base,
      topVisual: {
        mode: 'scrub',
        images: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
      },
    };
    expect(summarizeSiteSettingsDiff(base, after)).toEqual([
      'トップ画像をスクラブ（2枚）に変更しました',
    ]);
  });

  it('pickAiSiteSettings は表示内容の9項目だけを取り出す（チャットは読み取りだけ）', () => {
    const picked = pickAiSiteSettings(base);
    expect(picked).toEqual(base);
    expect(Object.keys(picked)).toHaveLength(9);
  });
});

describe('SEO設定（pickAiSiteSeo / summarizeSiteSeoDiff）', () => {
  it('pickAiSiteSeo は保存値をそのまま取り出す（null は自動生成の印）', () => {
    expect(
      pickAiSiteSeo({
        siteSeoTitle: '独自タイトル',
        siteSeoDescription: null,
        siteSeoKeywords: 'a,b',
      }),
    ).toEqual({
      title: '独自タイトル',
      description: null,
      keywords: 'a,b',
    });
  });

  it('変更が無ければ空', () => {
    const seo = { title: null, description: null, keywords: null };
    expect(summarizeSiteSeoDiff(seo, seo)).toEqual([]);
  });

  it('設定と自動への復帰を要約する', () => {
    const before = { title: null, description: '旧説明文', keywords: null };
    const after = { title: '新タイトル', description: null, keywords: null };
    expect(summarizeSiteSeoDiff(before, after)).toEqual([
      'SEOタイトルを変更しました',
      'SEOの説明文を自動生成に戻しました',
    ]);
  });

});

// ---- Firestore 連携 ----

describe('AI編集キー（発行・照合・失効）', () => {
  it('発行したキーで照合でき、平文は保存されない', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, '自宅のClaude');
    const saved = store.get(keysPath(material.keyId))?.data;
    expect(saved?.keyHash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(saved)).not.toContain(material.key);
    expect(saved?.label).toBe('自宅のClaude');

    const verified = await verifyAiEditKey(db, EVENT_ID, material.key);
    expect(verified).toEqual({
      keyId: material.keyId,
      label: '自宅のClaude',
    });
  });

  it('違うキー・空のキーは通らない', async () => {
    const { db } = createFakeDb();
    await issueAiEditKey(db, EVENT_ID, 'AI');
    expect(await verifyAiEditKey(db, EVENT_ID, 'wrong-key')).toBeNull();
    expect(await verifyAiEditKey(db, EVENT_ID, '')).toBeNull();
    expect(await verifyAiEditKey(db, EVENT_ID, null)).toBeNull();
  });

  it('キーが1件も無いイベントでは通らない', async () => {
    const { db } = createFakeDb();
    expect(await verifyAiEditKey(db, EVENT_ID, 'anything')).toBeNull();
  });

  it('他のイベントのキーでは通らない', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, 'event-2', 'AI');
    expect(await verifyAiEditKey(db, EVENT_ID, material.key)).toBeNull();
  });

  it('失効したキーは通らなくなり、一覧にも失効として出る', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, 'AI');
    expect(await revokeAiEditKey(db, EVENT_ID, material.keyId)).toBe(true);
    expect(await verifyAiEditKey(db, EVENT_ID, material.key)).toBeNull();

    const keys = await listAiEditKeys(db, EVENT_ID);
    expect(keys).toHaveLength(1);
    expect(keys[0].revoked).toBe(true);
    // ハッシュや平文は一覧に出ない
    expect(JSON.stringify(keys)).not.toContain('scrypt$');
    expect(JSON.stringify(keys)).not.toContain(material.key);
  });

  it('無いキーの失効は false', async () => {
    const { db } = createFakeDb();
    expect(await revokeAiEditKey(db, EVENT_ID, 'aikey_missing')).toBe(false);
  });
});

describe('consumeAiEditQuota（レート制限の消費）', () => {
  it('消費でき、最終利用が記録される', async () => {
    const { db, store } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, 'AI');
    const now = new Date('2026-12-01T10:30:00Z');
    const result = await consumeAiEditQuota(db, EVENT_ID, material.keyId, now);
    expect(result).toEqual({ allowed: true });
    const saved = store.get(keysPath(material.keyId))?.data;
    expect(saved?.quotaMinuteCount).toBe(1);
    expect(saved?.quotaDayCount).toBe(1);
    expect(saved?.lastUsedAt).toBeDefined();
  });

  it('上限まで消費したら次は拒否する', async () => {
    const now = new Date('2026-12-01T10:30:00Z');
    const state = emptyAiEditQuotaState(now);
    const { db } = createFakeDb({
      [keysPath('aikey_test')]: {
        keyHash: 'scrypt$dummy',
        label: 'AI',
        quotaMinuteKey: state.minuteKey,
        quotaMinuteCount: AI_EDIT_RATE_LIMIT_PER_MINUTE,
        quotaDayKey: state.dayKey,
        quotaDayCount: 10,
      },
    });
    const result = await consumeAiEditQuota(db, EVENT_ID, 'aikey_test', now);
    expect(result.allowed).toBe(false);
  });
});

describe('編集履歴', () => {
  it('記録して新しい順に読める', async () => {
    const { db } = createFakeDb();
    await recordAiEditLog(db, EVENT_ID, {
      keyId: 'aikey_1',
      keyLabel: '自宅のClaude',
      action: 'create',
      target: 'notices',
      summary: 'お知らせを追加しました',
    });
    const logs = await listAiEditLogs(db, EVENT_ID);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      keyId: 'aikey_1',
      keyLabel: '自宅のClaude',
      action: 'create',
      target: 'notices',
      summary: 'お知らせを追加しました',
    });
  });
});

describe('ガチャ設定の差分要約', () => {
  it('変更が無ければその旨を返す', () => {
    const settings = {
      gachaEnabled: true,
      gachaPrizes: [{ rank: 1, name: 'お守り', probability: 10, stock: null }],
    };
    expect(summarizeGachaSettingsDiff(settings, { ...settings })).toEqual([]);
  });

  it('オンオフと等位の変更を日本語で要約する', () => {
    const diff = summarizeGachaSettingsDiff(
      { gachaEnabled: false, gachaPrizes: [] },
      {
        gachaEnabled: true,
        gachaPrizes: [
          { rank: 1, name: '500円引きクーポン', probability: 10, stock: 5 },
          { rank: 2, name: 'お菓子', probability: 20, stock: null },
        ],
      },
    );
    expect(diff.join('')).toContain('ガチャを有効にしました');
    expect(diff.join('')).toContain('1等「500円引きクーポン」');
    expect(diff.join('')).toContain('2等「お菓子」');
  });
});

describe('findAiEditKeyEvent（キーからのプロジェクト発見）', () => {
  it('キー単体で所属プロジェクトを特定し、失効・不一致は null', async () => {
    const { db } = createFakeDb();
    const material = await issueAiEditKey(db, EVENT_ID, '自宅のClaude');
    expect(await findAiEditKeyEvent(db, material.key)).toEqual({
      eventId: EVENT_ID,
      keyId: material.keyId,
      label: '自宅のClaude',
    });
    expect(await findAiEditKeyEvent(db, 'wrong-key')).toBeNull();
    expect(await findAiEditKeyEvent(db, '')).toBeNull();
    await revokeAiEditKey(db, EVENT_ID, material.keyId);
    expect(await findAiEditKeyEvent(db, material.key)).toBeNull();
  });
});

describe('isAiEditKeyExpired（期限切れ判定）', () => {
  it('expiresAt が無い・読めない場合は期限切れにしない', () => {
    expect(isAiEditKeyExpired(undefined)).toBe(false);
    expect(isAiEditKeyExpired({})).toBe(false);
    expect(isAiEditKeyExpired({ expiresAt: 'not-a-date' })).toBe(false);
  });

  it('過去の expiresAt は期限切れ、未来は有効（ISO文字列・Date・Timestamp）', () => {
    const now = new Date('2026-12-24T00:00:00.000Z');
    expect(
      isAiEditKeyExpired({ expiresAt: '2026-12-23T00:00:00.000Z' }, now),
    ).toBe(true);
    expect(
      isAiEditKeyExpired({ expiresAt: '2026-12-25T00:00:00.000Z' }, now),
    ).toBe(false);
    expect(
      isAiEditKeyExpired({ expiresAt: new Date('2026-12-23') }, now),
    ).toBe(true);
    expect(
      isAiEditKeyExpired(
        { expiresAt: { toDate: () => new Date('2026-12-23') } },
        now,
      ),
    ).toBe(true);
  });
});
