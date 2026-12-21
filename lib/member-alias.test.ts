// lib/member-alias.test.ts
// 端末キー → 本人キーの別名付けの検証（インメモリ Firestore フェイク）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const store = new Map<string, Record<string, any>>();
  function makeDocRef(path: string): any {
    return {
      id: path.split('/').pop(),
      get: async () => ({
        exists: store.has(path),
        data: () => store.get(path),
      }),
      set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
        store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...data } : data);
      },
      update: async (data: Record<string, any>) => {
        store.set(path, { ...(store.get(path) || {}), ...data });
      },
      ref: null as any,
    };
  }
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => makeDocRef(`${name}/${id}`),
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => ({
          docs: [...store.entries()]
            .filter(([p, d]) => p.startsWith(`${name}/`) && d[field] === value)
            .map(([p, d]) => {
              const ref = makeDocRef(p);
              return { id: p.split('/').pop(), data: () => d, ref };
            }),
        }),
      }),
    }),
  };
  return { store, db };
});

vi.mock('@/lib/firebase-admin', () => ({
  db: fake.db,
  authAdmin: {},
  messaging: {},
}));

import {
  getMemberAlias,
  repointMemberAliases,
  setMemberAlias,
} from './member-alias';

beforeEach(() => {
  fake.store.clear();
});

describe('member-alias', () => {
  it('別名を付けて引ける', async () => {
    await setMemberAlias('base-1', 'member-1', 'portal-handoff');
    await expect(getMemberAlias('base-1')).resolves.toBe('member-1');
  });

  it('別名が無ければ null', async () => {
    await expect(getMemberAlias('base-none')).resolves.toBeNull();
  });

  it('同じキー同士は付けない', async () => {
    await setMemberAlias('member-1', 'member-1', 'portal-handoff');
    await expect(getMemberAlias('member-1')).resolves.toBeNull();
  });

  it('引き継ぎで旧 memberId を指す別名を新 memberId へ付け替える', async () => {
    await setMemberAlias('base-1', 'member-old', 'portal-handoff');
    await setMemberAlias('base-2', 'member-old', 'portal-handoff');
    await setMemberAlias('base-3', 'member-other', 'portal-handoff');
    await expect(repointMemberAliases('member-old', 'member-new')).resolves.toBe(2);
    await expect(getMemberAlias('base-1')).resolves.toBe('member-new');
    await expect(getMemberAlias('base-2')).resolves.toBe('member-new');
    await expect(getMemberAlias('base-3')).resolves.toBe('member-other');
  });
});
