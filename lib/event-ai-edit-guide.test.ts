// lib/event-ai-edit-guide.test.ts
// 接続ガイドの組み立て（lib/event-ai-edit-guide.ts）の検証:
// - 主催者向けガイドに、参加店・協賛の自分専用キー向けの章が付く
// - 自分専用キーの章は /me 配下のエンドポイントと確認ルールを案内する
// - 接続メッセージはガイドURL・発見入口・キーを含む
import { describe, expect, it } from 'vitest';
import {
  aiEditEndpoints,
  buildAiEditGuide,
  buildExhibitorAiConnectionMessage,
  buildExhibitorAiGuideSection,
} from './event-ai-edit-guide';

describe('buildAiEditGuide', () => {
  it('主催者向けの章の後半に自分専用キーの章が付く', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('参加店・協賛の自分専用キーで接続した AI へ');
    expect(guide).toContain('https://example.com/api/ai/v1/me');
    // 主催者向けの章でも自分専用キーの存在に触れる
    expect(guide).toContain('参加店・協賛の自分専用キーについて');
  });
});

describe('buildExhibitorAiGuideSection', () => {
  it('/me 配下のエンドポイントを案内する', () => {
    const section = buildExhibitorAiGuideSection('https://example.com/');
    expect(section).toContain('GET https://example.com/api/ai/v1/me');
    expect(section).toContain('POST https://example.com/api/ai/v1/me/images');
    expect(section).toContain('PATCH https://example.com/api/ai/v1/me/profile');
    expect(section).toContain('PUT https://example.com/api/ai/v1/me/ad');
    expect(section).toContain('https://example.com/api/ai/v1/me/coupons');
  });

  it('確認ルール（有料作成と削除の confirmed: true、広告下書きは対象外）を案内する', () => {
    const section = buildExhibitorAiGuideSection('https://example.com');
    expect(section).toContain('confirmed: true');
    expect(section).toContain('確認カード必須（confirmed: true）の対象にはしていません');
  });

  it('クーポン投稿方式（課金で未入金は作れない）を案内する', () => {
    const section = buildExhibitorAiGuideSection('https://example.com');
    expect(section).toContain('未入金の参加店は作成できません');
  });

  it('クーポンの取得・使用期間（claimFrom/useFrom 等）を案内する', () => {
    const section = buildExhibitorAiGuideSection('https://example.com');
    expect(section).toContain('claimFrom');
    expect(section).toContain('useUntil');
  });
});

describe('buildExhibitorAiConnectionMessage', () => {
  it('ガイドURL・発見入口・キーを含む', () => {
    const message = buildExhibitorAiConnectionMessage({
      origin: 'https://example.com',
      kind: 'shop',
      key: 'test-key',
    });
    expect(message).toContain('https://example.com/ai-edit-guide');
    expect(message).toContain('https://example.com/api/ai/v1/me');
    expect(message).toContain('X-AI-Key: test-key');
    expect(message).toContain('私のお店');
  });

  it('協賛向けは広告の文面になる', () => {
    const message = buildExhibitorAiConnectionMessage({
      origin: 'https://example.com',
      kind: 'advertiser',
      key: null,
    });
    expect(message).toContain('私の広告');
    expect(message).toContain('＜自分の画面で発行したキー＞');
  });
});

describe('問い合わせチャットの自動返信エンドポイント', () => {
  it('chat のエンドポイントを案内する', () => {
    expect(aiEditEndpoints('https://example.com/', 'event-1')).toMatchObject({
      chatThreads: 'https://example.com/api/ai/v1/events/event-1/chat/threads',
      chatThread:
        'https://example.com/api/ai/v1/events/event-1/chat/threads/{threadId}',
      chatReply:
        'https://example.com/api/ai/v1/events/event-1/chat/threads/{threadId}/reply',
    });
  });

  it('includes the gacha settings endpoint and confirmation rule', () => {
    expect(aiEditEndpoints('https://example.com/', 'event-1')).toMatchObject({
      gacha: 'https://example.com/api/ai/v1/events/event-1/gacha',
    });
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('ガチャ設定（gacha）');
    expect(guide).toContain('confirmed: true');
    expect(guide).toContain('スタンプ達成の無料クーポンとは別');
  });

  it('guides the AI to escalate questions it cannot answer from site data', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('問い合わせチャットの自動返信');
    expect(guide).toContain('推測で答えないでください');
  });
});
