// lib/exhibitor-session-uid.test.ts
import { describe, expect, it } from 'vitest';
import { exhibitorSessionUid as exhibitorSessionUidFromAccess } from './exhibitor-access';
import {
  exhibitorSessionScope,
  exhibitorSessionUid,
  parseExhibitorSessionUid,
} from './exhibitor-session-uid';

describe('exhibitorSessionUid', () => {
  it('合成 uid を組み立てる（サーバー側の再公開と一致する）', () => {
    expect(exhibitorSessionUid('event-1', 'exhibitor-1')).toBe(
      'exhibitor:event-1:exhibitor-1',
    );
    expect(exhibitorSessionUidFromAccess('event-1', 'exhibitor-1')).toBe(
      exhibitorSessionUid('event-1', 'exhibitor-1'),
    );
  });
});

describe('parseExhibitorSessionUid', () => {
  it('組み立てた uid を分解できる', () => {
    expect(parseExhibitorSessionUid('exhibitor:event-1:exhibitor-1')).toEqual({
      eventId: 'event-1',
      exhibitorId: 'exhibitor-1',
    });
  });

  it('参加店セッションでない uid は null', () => {
    expect(parseExhibitorSessionUid(null)).toBeNull();
    expect(parseExhibitorSessionUid(undefined)).toBeNull();
    expect(parseExhibitorSessionUid('')).toBeNull();
    expect(parseExhibitorSessionUid('organizer-uid-123')).toBeNull();
    expect(parseExhibitorSessionUid('exhibitor:')).toBeNull();
    expect(parseExhibitorSessionUid('exhibitor:event-1')).toBeNull();
    expect(parseExhibitorSessionUid('exhibitor::exhibitor-1')).toBeNull();
    expect(parseExhibitorSessionUid('exhibitor:event-1:')).toBeNull();
  });
});

describe('exhibitorSessionScope', () => {
  it('自プロジェクトなら own、別プロジェクトなら foreign、それ以外は none', () => {
    expect(exhibitorSessionScope('exhibitor:event-1:exhibitor-1', 'event-1')).toBe('own');
    expect(exhibitorSessionScope('exhibitor:event-2:exhibitor-1', 'event-1')).toBe(
      'foreign',
    );
    expect(exhibitorSessionScope('anonymous-uid', 'event-1')).toBe('none');
    expect(exhibitorSessionScope(null, 'event-1')).toBe('none');
    expect(exhibitorSessionScope(undefined, 'event-1')).toBe('none');
  });
});
