// lib/event-ai-edit-guide.test.ts
// 接続ガイドの組み立て（lib/event-ai-edit-guide.ts）の検証:
// - 主催者向けガイドに、参加店・協賛の自分専用キー向けの章が付く
// - 自分専用キーの章は /me 配下のエンドポイントと確認ルールを案内する
// - 接続メッセージはガイドURL・発見入口・キーを含む
import { describe, expect, it } from 'vitest';
import {
  aiEditEndpoints,
  buildAiConnectUrl,
  buildAiConnectionMessage,
  buildAiEditGuide,
  buildExhibitorAiConnectionMessage,
  buildExhibitorAiGuideSection,
} from './event-ai-edit-guide';

describe('buildAiEditGuide', () => {
  it('ガイド付きセットアップの章があり、画像の受け渡しまで書かれている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.setupStatus).toBe(
      'https://example.com/api/ai/v1/events/evt-1/setup-status',
    );
    expect(endpoints.images).toBe(
      'https://example.com/api/ai/v1/events/evt-1/images',
    );
    expect(guide).toContain('はじめの進め方（ガイド付きセットアップ）');
    expect(guide).toContain('/setup-status');
    expect(guide).toContain('質問に答えること');
    expect(guide).toContain('画像を渡すこと');
    expect(guide).toContain('このチャットに送ってください');
    expect(guide).toContain('残りは');
    expect(guide).toContain('コンシェルジュ');
    expect(guide).toContain('この案でどうですか');
    expect(guide).toContain('特設サイトづくりも同じ進め方');
    expect(guide).toContain('申し込み');
  });

  it('LP風ページのスロットの章があり、必須項目とゲートが書かれている', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('LP風ページのスロット（lpPage）');
    expect(guide).toContain('lpMissing');
    expect(guide).toContain('メニュー');
    expect(guide).toContain('営業時間');
    expect(guide).toContain('お店の場所');
    expect(guide).toContain('料金プラン');
    expect(guide).toContain('推測で作らず');
    expect(guide).toContain('本人がベーシックとLP風のどちらを望むか確認');
    expect(guide).toContain('主写真');
    expect(guide).toContain('チェックポイント（spot）はLPページを持ちません');
  });

  it('主催者向けの章の後半に自分専用キーの章が付く', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('参加店・協賛の自分専用キーで接続した AI へ');
    expect(guide).toContain('https://example.com/api/ai/v1/me');
    // 主催者向けの章でも自分専用キーの存在に触れる
    expect(guide).toContain('参加店・協賛の自分専用キーについて');
    // 冒頭で参加店・協賛のAIを後半の章へ誘導し、発行はURLだけと明記する
    expect(guide).toContain('最初の一手は連携URL + `/me` です');
    expect(guide).toContain('「AI連携URLを発行する」から連携URLを発行');
    expect(guide).not.toContain('「自分専用キー」を発行し');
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

describe('buildAiConnectionMessage（主催者向け接続メッセージ）', () => {
  it('ガイドURL・ベースURL・キー・setup-status の案内を含む', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com/',
      eventId: 'evt-1',
      key: 'test-key',
    });
    expect(message).toContain('https://example.com/ai-edit-guide');
    expect(message).toContain('- プロジェクトID: evt-1');
    expect(message).toContain(
      '- APIのベースURL: https://example.com/api/ai/v1/events/evt-1',
    );
    expect(message).toContain(
      '- セットアップ状況（最初に取得）: https://example.com/api/ai/v1/events/evt-1/setup-status',
    );
    expect(message).toContain('- AI編集キー: test-key');
    expect(message).toContain('- 認証ヘッダ: X-AI-Key: test-key');
    expect(message).toContain('はじめの進め方（ガイド付きセットアップ）');
    expect(message).toContain('質問に答えることと画像を渡すことだけ');
  });

  it('キー未指定はプレースホルダになる', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'evt-1',
      key: null,
    });
    expect(message).toContain('＜管理画面で発行したAI編集キー＞');
  });

  it('ガイドは発見エンドポイントを案内し、プロジェクトIDを主催者に聞かせない', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('GET https://example.com/api/ai/v1/events');
    expect(guide).not.toContain('主催者に確認してください');
    // 発行画面に出るのは連携URLだけ（接続メッセージを貼らせる案内は無い）
    expect(guide).not.toContain('接続メッセージを貼');
    expect(guide).not.toContain('飯能');
  });
});

describe('buildExhibitorAiConnectionMessage', () => {
  it('ガイドURL・発見入口・キーを含む', () => {
    const message = buildExhibitorAiConnectionMessage({
      origin: 'https://example.com',
      kind: 'shop',
      key: 'test-key',
      eventId: 'evt-1',
      exhibitorId: 'shop-1',
    });
    expect(message).toContain('https://example.com/ai-edit-guide');
    expect(message).toContain('- プロジェクトID: evt-1');
    expect(message).toContain('- 参加店・協賛ID: shop-1');
    expect(message).toContain(
      '- 最初のアクセス先: https://example.com/api/ai/v1/me',
    );
    expect(message).toContain('- 自分専用キー: test-key');
    expect(message).toContain('- 認証ヘッダ: X-AI-Key: test-key');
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

describe('AI編集拡張（S10）のエンドポイントと確認ルール', () => {
  it('push送信・参加店・店舗課金・参加者画面設定のエンドポイントを案内する', () => {
    expect(aiEditEndpoints('https://example.com/', 'event-1')).toMatchObject({
      pushSend: 'https://example.com/api/ai/v1/events/event-1/push/send',
      pushCampaign:
        'https://example.com/api/ai/v1/events/event-1/push/{campaignId}',
      exhibitors: 'https://example.com/api/ai/v1/events/event-1/exhibitors',
      exhibitor:
        'https://example.com/api/ai/v1/events/event-1/exhibitors/{exhibitorId}',
      shopBilling:
        'https://example.com/api/ai/v1/events/event-1/shop-billings/{exhibitorId}',
      shopBillingCancel:
        'https://example.com/api/ai/v1/events/event-1/shop-billings/{exhibitorId}/cancel',
      visitorSettings:
        'https://example.com/api/ai/v1/events/event-1/visitor-settings',
    });
  });

  it('確認必須操作と人間専用操作を案内し、旧文（即時送信不可・読み取り専用）を残さない', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('即時送信は POST');
    expect(guide).toContain('店舗課金の発行（確認必須）');
    expect(guide).toContain('参加店の取得・登録');
    expect(guide).toContain('参加者画面設定（visitor-settings）');
    expect(guide).toContain('チャット設定（');
    expect(guide).toContain('billing_option_required');
    expect(guide).toContain(
      '契約・オプションの申込・変更・解約・支払いと、Stripe のキー登録・接続は主催者本人だけの操作です',
    );
    expect(guide).not.toContain('即時送信はできません');
    expect(guide).not.toContain('店舗課金の状態確認（読み取り専用）');
    expect(guide).not.toContain('このAPIでは変更できません。サイト設定の GET');
    expect(guide).not.toContain('取り消しは管理画面でしかできません');
  });
});

describe('buildAiConnectUrl（連携URL形式）', () => {
  it('連携URLは {origin}/ai-connect/{token} で、トークンはURLエンコードされる', () => {
    expect(buildAiConnectUrl('https://example.com/', 'ai-key-123')).toBe(
      'https://example.com/ai-connect/ai-key-123',
    );
    expect(buildAiConnectUrl('https://example.com', 'a/b c')).toBe(
      'https://example.com/ai-connect/a%2Fb%20c',
    );
  });
});

describe('連携URL形式（DX-taro形）の接続メッセージとガイド', () => {
  it('主催者: 接続できています＋現在の状態＋ベースURL＋ヘッダー代替', () => {
    const connectUrl = 'https://example.com/ai-connect/token-abc';
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'evt-1',
      key: 'test-key',
      connectUrl,
      currentState: ['プロジェクト「春まつり」', '次に進める項目: トップ画像'],
    });
    expect(message.startsWith('接続できています。')).toBe(true);
    expect(message).toContain('現在の状態:');
    expect(message).toContain('- プロジェクト「春まつり」');
    expect(message).toContain('- 次に進める項目: トップ画像');
    expect(message).toContain('https://example.com/ai-edit-guide');
    expect(message).toContain(`- APIベースURL: ${connectUrl}`);
    expect(message).toContain(`まず GET ${connectUrl}/setup-status`);
    expect(message).toContain(`${connectUrl}/summary`);
    expect(message).toContain('認証ヘッダーは不要です');
    // ヘッダー形式の代替も併記
    expect(message).toContain(
      'https://example.com/api/ai/v1/events/evt-1',
    );
    expect(message).toContain('X-AI-Key: test-key');
    expect(message).toContain('最初に開いてから30分以内なら何度でも開けます');
    expect(message).not.toContain('1度だけ');
  });

  it('参加店・協賛: 接続できています＋現在の状態＋ベースURL/me＋ヘッダー代替', () => {
    const connectUrl = 'https://example.com/ai-connect/token-xyz';
    const message = buildExhibitorAiConnectionMessage({
      origin: 'https://example.com',
      kind: 'shop',
      key: 'shop-key',
      eventId: 'evt-1',
      exhibitorId: 'shop-1',
      connectUrl,
      currentState: ['参加店「まる八」として接続しています'],
    });
    expect(message.startsWith('接続できています。')).toBe(true);
    expect(message).toContain('- 参加店「まる八」として接続しています');
    expect(message).toContain(`- APIベースURL: ${connectUrl}`);
    expect(message).toContain(`まず GET ${connectUrl}/me`);
    expect(message).toContain('https://example.com/api/ai/v1/me');
    expect(message).toContain('X-AI-Key: shop-key');
    expect(message).toContain('最初に開いてから30分以内なら何度でも開けます');
  });

  it('ガイドの接続方法は連携URL形式とヘッダー形式の2形式', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('連携URL形式（基本）');
    expect(guide).toContain('ヘッダー形式');
    expect(guide).toContain('最初に開いてから30分以内なら何度でも開けます');
    expect(guide).not.toContain('1度だけ');
  });
});
