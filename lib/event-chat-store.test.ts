// lib/event-chat-store.test.ts
// チャット投稿時の翻訳保存:
// - テキスト発言は投稿時に translateText（プッシュと同じ翻訳ヘルパー）
//   で全言語へ訳し、発言ドキュメントの translations に一緒に保存する
// - 画像だけの発言は翻訳しない（translations は空）
// - 翻訳が空（失敗）でも投稿自体は保存される
// Firestore はフェイク、翻訳はモックで置き換える。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => {
  const docs = new Map<string, Record<string, unknown>>();
  let counter = 0;

  function docRef(path: string, id: string): Record<string, unknown> {
    return {
      id,
      path,
      collection: (name: string) => collectionRef(`${path}/${name}`),
      get: async () => {
        const data = docs.get(path);
        return { exists: data !== undefined, id, data: () => data };
      },
      set: async (data: Record<string, unknown>) => {
        docs.set(path, { ...data });
      },
      update: async (patch: Record<string, unknown>) => {
        docs.set(path, { ...(docs.get(path) ?? {}), ...patch });
      },
    };
  }

  function collectionRef(path: string): Record<string, unknown> {
    return {
      doc: (id?: string) => {
        const docId = id ?? `auto-${++counter}`;
        return docRef(`${path}/${docId}`, docId);
      },
    };
  }

  const db = {
    collection: (name: string) => collectionRef(name),
    batch: () => ({
      set: (
        ref: { path: string },
        data: Record<string, unknown>,
      ) => {
        docs.set(ref.path, { ...data });
      },
      update: (
        ref: { path: string },
        patch: Record<string, unknown>,
      ) => {
        docs.set(ref.path, { ...(docs.get(ref.path) ?? {}), ...patch });
      },
      commit: async () => {},
    }),
  };

  return { docs, db, translateText: vi.fn() };
});

vi.mock('./firebase-admin', () => ({
  db: harness.db,
  messaging: {},
  authAdmin: {},
  getAdminAccessToken: async () => 'token',
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => '2027-01-01T00:00:00.000Z',
    increment: (n: number) => n,
  },
}));

vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({ bucket: () => ({}) }),
}));

vi.mock('./translate', () => ({
  translateText: harness.translateText,
  translateToLocale: async () => null,
  translateIntoLocales: async () => ({}),
  translateIntoLocale: async () => null,
}));

import {
  appendChatMessage,
  isChatShopListed,
  postOpenChatMessage,
} from './event-chat-store';
import type { ChatThread } from './event-chat';

const EVENT_ID = 'event-1';

const THREAD: ChatThread = {
  id: 'thread-1',
  pairType: 'member-organizer',
  memberId: 'member-1',
  memberName: '',
  exhibitorId: null,
  status: 'open',
  lastMessageText: '',
  lastSender: '',
  lastMessageAt: '',
  unreadForMember: 0,
  unreadForOrganizer: 0,
  unreadForExhibitor: 0,
  createdAt: '2026-12-31T09:00:00.000Z',
  updatedAt: '2026-12-31T09:00:00.000Z',
};

const TRANSLATIONS = {
  ja: 'あけましておめでとうございます',
  en: 'Happy New Year',
  zh: '新年快乐',
  ko: '새해 복 많이 받으세요',
};

beforeEach(() => {
  harness.docs.clear();
  harness.translateText.mockReset();
  harness.translateText.mockResolvedValue(TRANSLATIONS);
});

describe('appendChatMessage（スレッド発言の投稿時翻訳）', () => {
  it('テキスト発言は翻訳を発言と一緒に保存する', async () => {
    const message = await appendChatMessage(EVENT_ID, THREAD, {
      sender: 'member',
      text: 'あけましておめでとうございます',
    });
    expect(harness.translateText).toHaveBeenCalledTimes(1);
    expect(harness.translateText).toHaveBeenCalledWith(
      'あけましておめでとうございます',
    );
    expect(message.translations).toEqual(TRANSLATIONS);
    const stored = [...harness.docs.values()].find(
      (doc) => doc.sender === 'member',
    );
    expect(stored?.translations).toEqual(TRANSLATIONS);
  });

  it('画像だけの発言は翻訳せず、translations は空で保存する', async () => {
    const message = await appendChatMessage(EVENT_ID, THREAD, {
      sender: 'member',
      text: '',
      imageUrl: 'https://example.com/chat.jpg',
    });
    expect(harness.translateText).not.toHaveBeenCalled();
    expect(message.translations).toEqual({});
  });

  it('翻訳が空（失敗）でも投稿は保存される', async () => {
    harness.translateText.mockResolvedValue({});
    const message = await appendChatMessage(EVENT_ID, THREAD, {
      sender: 'organizer',
      text: '受付は9時からです',
    });
    expect(message.text).toBe('受付は9時からです');
    expect(message.translations).toEqual({});
  });
});

describe('postOpenChatMessage（オープンチャットの投稿時翻訳）', () => {
  it('テキスト発言は翻訳を発言と一緒に保存する', async () => {
    const message = await postOpenChatMessage(EVENT_ID, {
      roomId: 'site',
      memberId: 'member-1',
      name: 'はなこ',
      text: 'あけましておめでとうございます',
    });
    expect(harness.translateText).toHaveBeenCalledTimes(1);
    expect(message.translations).toEqual(TRANSLATIONS);
    const stored = [...harness.docs.values()].find(
      (doc) => doc.roomId === 'site',
    );
    expect(stored?.translations).toEqual(TRANSLATIONS);
  });

  it('画像だけの発言は翻訳しない', async () => {
    const message = await postOpenChatMessage(EVENT_ID, {
      roomId: 'site',
      memberId: 'member-1',
      name: '',
      text: '',
      imageUrl: 'https://example.com/chat.jpg',
    });
    expect(harness.translateText).not.toHaveBeenCalled();
    expect(message.translations).toEqual({});
  });
});

describe('isChatShopListed（参加者向けチャットの相手判定）', () => {
  function seedShop(id: string, data: Record<string, unknown>) {
    harness.docs.set(`events/${EVENT_ID}/exhibitors/${id}`, data);
  }

  it('掲載中の参加店だけを相手として認める', async () => {
    seedShop('shop-ok', { kind: 'shop', profile: { published: true } });
    seedShop('shop-legacy', {});
    seedShop('advertiser-1', { kind: 'advertiser' });
    seedShop('shop-closed', { kind: 'shop', closedAt: '2027-01-01T00:00:00.000Z' });
    seedShop('shop-delisted', {
      kind: 'shop',
      delistedAt: '2027-01-01T00:00:00.000Z',
    });
    seedShop('shop-suspended', { kind: 'shop', billingSuspended: true });
    seedShop('shop-unpublished', {
      kind: 'shop',
      profile: { published: false },
    });

    await expect(isChatShopListed(EVENT_ID, 'shop-ok')).resolves.toBe(true);
    await expect(isChatShopListed(EVENT_ID, 'shop-legacy')).resolves.toBe(true);
    await expect(isChatShopListed(EVENT_ID, 'advertiser-1')).resolves.toBe(false);
    await expect(isChatShopListed(EVENT_ID, 'shop-closed')).resolves.toBe(false);
    await expect(isChatShopListed(EVENT_ID, 'shop-delisted')).resolves.toBe(false);
    await expect(isChatShopListed(EVENT_ID, 'shop-suspended')).resolves.toBe(false);
    await expect(isChatShopListed(EVENT_ID, 'shop-unpublished')).resolves.toBe(false);
    await expect(isChatShopListed(EVENT_ID, 'missing')).resolves.toBe(false);
  });
});
