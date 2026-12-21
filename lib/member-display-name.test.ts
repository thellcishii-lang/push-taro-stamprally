// lib/member-display-name.test.ts
// 名前変更の反映（正本への書き戻しと表示時の解決）の確認。
// - 書き戻し: ポータルプロフィール・チャットプロフィール・
//   友達関係とスレッドの控えの全部へ新しい名前が届く
// - 解決: ポータルプロフィールが正で、無ければチャット
//   プロフィール名、それも無ければ控えへ倒れる
import { beforeEach, describe, expect, it, vi } from 'vitest';

const portalNames = new Map<string, string>();
const chatNames = new Map<string, string>();
const calls = vi.hoisted(() => ({
  setPortalProfileName: [] as [string, string][],
  setChatProfileName: [] as [string, string, string][],
  refreshMemberNameSnapshots: [] as [string, string][],
  refreshMemberThreadNames: [] as [string, string][],
}));

vi.mock('./portal', () => ({
  setPortalProfileName: async (memberId: string, name: string) => {
    calls.setPortalProfileName.push([memberId, name]);
    portalNames.set(memberId, name);
    return true;
  },
  getPortalProfileNames: async (memberIds: string[]) => {
    const result = new Map<string, string>();
    for (const id of memberIds) {
      const name = portalNames.get(id);
      if (name) result.set(id, name);
    }
    return result;
  },
}));

vi.mock('./event-chat-store', () => ({
  setChatProfileName: async (eventId: string, memberId: string, name: string) => {
    calls.setChatProfileName.push([eventId, memberId, name]);
    chatNames.set(memberId, name);
  },
  getChatProfileNames: async (_eventId: string, memberIds: string[]) => {
    const result = new Map<string, string>();
    for (const id of memberIds) {
      const name = chatNames.get(id);
      if (name) result.set(id, name);
    }
    return result;
  },
}));

vi.mock('./member-friend-store', () => ({
  refreshMemberNameSnapshots: async (memberId: string, name: string) => {
    calls.refreshMemberNameSnapshots.push([memberId, name]);
  },
}));

vi.mock('./member-chat-store', () => ({
  refreshMemberThreadNames: async (memberId: string, name: string) => {
    calls.refreshMemberThreadNames.push([memberId, name]);
  },
}));

import {
  recordMemberDisplayName,
  resolveMemberDisplayNames,
} from './member-display-name';

beforeEach(() => {
  portalNames.clear();
  chatNames.clear();
  calls.setPortalProfileName.length = 0;
  calls.setChatProfileName.length = 0;
  calls.refreshMemberNameSnapshots.length = 0;
  calls.refreshMemberThreadNames.length = 0;
});

describe('recordMemberDisplayName', () => {
  it('名前変更を正本と控えの全部へ書き戻す', async () => {
    await recordMemberDisplayName({
      eventId: 'event-1',
      memberId: 'member-1',
      name: '新しい名前',
    });
    expect(calls.setPortalProfileName).toEqual([['member-1', '新しい名前']]);
    expect(calls.setChatProfileName).toEqual([
      ['event-1', 'member-1', '新しい名前'],
    ]);
    expect(calls.refreshMemberNameSnapshots).toEqual([
      ['member-1', '新しい名前'],
    ]);
    expect(calls.refreshMemberThreadNames).toEqual([
      ['member-1', '新しい名前'],
    ]);
  });

  it('端末キーが別にある場合はポータルと控えは端末キーへ届ける', async () => {
    await recordMemberDisplayName({
      eventId: 'event-1',
      memberId: 'phone-hash-1',
      deviceMemberId: 'device-1',
      name: '新しい名前',
    });
    expect(calls.setPortalProfileName).toEqual([['device-1', '新しい名前']]);
    expect(calls.setChatProfileName).toEqual([
      ['event-1', 'phone-hash-1', '新しい名前'],
    ]);
    expect(calls.refreshMemberNameSnapshots).toEqual([
      ['device-1', '新しい名前'],
    ]);
    expect(calls.refreshMemberThreadNames).toEqual([
      ['device-1', '新しい名前'],
    ]);
  });

  it('空の名前では何もしない', async () => {
    await recordMemberDisplayName({
      eventId: 'event-1',
      memberId: 'member-1',
      name: '  ',
    });
    expect(calls.setPortalProfileName).toEqual([]);
    expect(calls.refreshMemberNameSnapshots).toEqual([]);
  });
});

describe('resolveMemberDisplayNames', () => {
  it('ポータルプロフィールの名前が正で、名前変更が解決に反映される', async () => {
    chatNames.set('member-1', '古い名前');
    await recordMemberDisplayName({
      eventId: 'event-1',
      memberId: 'member-1',
      name: '新しい名前',
    });
    const resolved = await resolveMemberDisplayNames('event-1', ['member-1']);
    expect(resolved.get('member-1')).toBe('新しい名前');
  });

  it('ポータル名が無ければチャットプロフィール名へ倒れる', async () => {
    chatNames.set('member-2', 'チャットの名前');
    const resolved = await resolveMemberDisplayNames('event-1', [
      'member-2',
      'member-3',
    ]);
    expect(resolved.get('member-2')).toBe('チャットの名前');
    expect(resolved.has('member-3')).toBe(false);
  });
});
