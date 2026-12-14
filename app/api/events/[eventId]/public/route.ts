// app/api/events/[eventId]/public/route.ts
// 参加者向けの公開情報。登録前の参加者が見るため認証なしで返すが、
//返すのは表示に必要な最小項目だけ（所有者uidなどは出さない）。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';
import { getEventSmsAuthEnabled } from '@/lib/event-member-auth';
import { listSitePages } from '@/lib/event-site-pages';
import { buildSiteLegal } from '@/lib/event-site-legal';
import { buildSiteSeo } from '@/lib/event-site-seo';
import { appChatVisible, siteChatVisible } from '@/lib/event-site';
import {
  MAX_PUBLIC_OPEN_CHAT_MESSAGES,
  SITE_OPEN_ROOM_ID,
} from '@/lib/event-chat';
import { listOpenChatMessages } from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json({ error: 'イベントが見つかりません' }, { status: 404 });
  }
  // 登録の本人確認方式（契約のデータ上のスイッチ）。参加者画面は
  // これで電話入力フローと端末認証フローを出し分ける。画面に
  // 切り替え UI は無く、契約レコードの値がそのまま効く。
  const smsAuthEnabled = await getEventSmsAuthEnabled(event);
  // 説明ページ（ルールページ等）は公開済みのものだけを、タグ表示の
  // 可否つきで返す。本文は /api/events/{eventId}/site/pages/{pageId} で返す。
  const sitePages = await listSitePages(eventId, { publishedOnly: true });
  // オープンチャット枠（特設サイトのトップ表示用）。サイト全体
  // ルーム（'site'）の発言だけを出す。参加店ルームの発言は混ぜない。
  // 有効判定はアプリ側ルームの利用可否（マスター＋オープンチャット）
  // に、特設サイトの表示トグル（displaySite）を重ねたもの:
  // サイトに出さない設定なら発言そのものを公開データに載せない。
  const chat = event.chat;
  const openChatEnabled =
    chat.enabled && chat.displaySite && chat.openEnabled;
  const openChatMessages = openChatEnabled
    ? await listOpenChatMessages(eventId, SITE_OPEN_ROOM_ID, {
        limit: MAX_PUBLIC_OPEN_CHAT_MESSAGES,
      })
    : [];
  return NextResponse.json({
    event: {
      name: event.name,
      startDate: event.startDate,
      endDate: event.endDate,
      status: event.status,
      resetMode: event.resetMode,
      defaultLocale: event.defaultLocale,
      smsAuthEnabled,
      // 入場用QRの取り込みが有効かどうか（参加者画面の表示制御に使う）
      admissionQrEnabled: event.admissionQrEnabled,
      // スタンプ達成特典の種類と内容（特設サイトの達成特典の表示に使う。
      // 未設定のプロジェクトでは 'free-dish' / '' になる）
      stampRewardType: event.stampRewardType,
      stampBenefitText: event.stampBenefitText,
      // レビューの項目別評価の項目（参加者画面の書き込みフォームに使う。
      // 未設定のプロジェクトでは既定の4項目（味・接客・雰囲気・盛り付け）になる）
      reviewCategories: event.reviewCategories,
      // 主催者リンク（最大3件、タイトル付きで参加者画面に表示する）
      links: event.links,
      // 参加者トップの表示名（未設定は null で、参加者画面は
      // ラリー名に倒す。帯が空になることはない）
      bandDisplayName: event.bandDisplayName,
      // ホーム画面アイコンの画像URL（未設定は null で既定アイコン。
      // 参加者画面の apple-touch-icon 差し替えに使う）
      appIconUrl: event.appIconUrl,
      // 特設サイト（本家）の表示内容。読み取り時に正規化済みの値を返す
      // （未設定のプロジェクトでは '' / null / [] になる）
      siteDescription: event.siteDescription,
      // ご当地グルメの定義（未設定は空文字）
      gourmetDefinition: event.gourmetDefinition,
      heroImageUrl: event.heroImageUrl,
      // トップ画像の出し方（1枚／スクラブ・最大7枚）。未設定は null で、
      // その間は heroImageUrl が従来どおり表示される。設定されている間は
      // heroImageUrl より優先される（読み取り時に正規化済みの値）
      topVisual: event.topVisual,
      // ヘッダーに表示する正方形アイコン（未設定は null）
      siteIconUrl: event.siteIconUrl,
      // テーマカラー（#rrggbb、未設定は null で表示側の既定色）
      themeColor: event.themeColor,
      siteNotes: event.siteNotes,
      // トップの説明エリアに出すブロック列（リンクブロックを含む。
      // 未設定のプロジェクトでは空配列で、トップは従来表示のまま）
      topBlocks: event.topBlocks,
      // 説明ページの一覧（公開済みのみ）。showTag が true のページは
      // 特設サイトのトップにタグ（リンク）が出る
      sitePages: sitePages.map((page) => ({
        id: page.id,
        title: page.title,
        showTag: page.showTag,
      })),
      // トップ掲載（先頭5枠）課金の設定。本家は enabled が false の間は
      // 各店の topFeatured を無視し、true の間は優先表示に使う。
      // 料金は店舗ページの申込表示にも使う（未設定は null）。
      // 料金 0 は無料: topFeatured は参加表明ベースで算出済みのため、
      // 本家は従来どおり topFeatured だけを見ればよい。
      topPlacementEnabled: event.topPlacementEnabled,
      topPlacementPrice: event.topPlacementPrice,
      // 毎日ログインボーナスの設定（特設サイトの案内表示に使う。
      // 未設定のプロジェクトでは false / 7 になる）
      loginBonusEnabled: event.loginBonusEnabled,
      loginBonusDays: event.loginBonusDays,
      // ガチャが有効かどうか（参加者画面のタイル表示制御に使う。
      // 等位・確率は出さない）
      gachaEnabled: event.gachaEnabled,
      // 特設サイトの広告ページの設定。広告そのものは
      // /api/events/{eventId}/ads/public が返す（枠数まで・承認順）。
      // 料金 0 は無料（承認だけで掲載される。未設定は null）。
      adsEnabled: event.adsEnabled,
      adsSlots: event.adsSlots,
      adsPrice: event.adsPrice,
      // 公開の広告申込フォームを出すかどうか。特設サイト（本家）は
      // これが true の間だけ「広告掲載について」ボタンを出す
      // （申込先は /e/{eventId}/ad-apply）。
      adsApplicationEnabled: event.adsApplicationEnabled,
      // 法務ページ（利用規約・プライバシーポリシー・FAQ・特商法表記）。
      // 主催者が保存した値だけを出し、未設定（null）の項目は本家が
      // デフォルトで表示する（null = 本家デフォルトを使う、が契約。
      // 特商法は主催者名義で、必須項目が揃った値だけが保存されている）
      siteLegal: buildSiteLegal(event),
      // SEO 設定（タイトル・説明文・キーワード）。主催者が保存した値を
      // そのまま出し、未設定（null）の項目は本家が自前の自動生成で
      // 表示する（null = 自動生成、が契約）
      siteSeo: buildSiteSeo(event),
      // チャットの出し方（マスター・表示・機能オンオフ）。
      // 参加者アプリは visible（アプリ表示）の間だけチャット
      // タイルとフローティングボタンを出し、特設サイト（本家）は
      // siteVisible の間だけチャットの入口を出す。会話の取得・投稿は
      // /api/events/{eventId}/chat 配下で行う。
      chat: {
        visible: appChatVisible(chat),
        siteVisible: siteChatVisible(chat),
        enabled: chat.enabled,
        displayApp: chat.displayApp,
        displaySite: chat.displaySite,
        inquiryEnabled: chat.inquiryEnabled,
        openEnabled: chat.openEnabled,
        shopMode: chat.shopMode,
        shopOpenEnabled: chat.shopOpenEnabled,
        organizerShopEnabled: chat.organizerShopEnabled,
      },
      // オープンチャット枠の表示データ（特設サイトのトップ表示用）。
      // - enabled: サイト全体のオープンチャットをサイトに出せるか
      //   （チャットのマスター＋特設サイト表示＋オープンチャット機能）。
      // - messages: サイト全体ルームの発言（非表示を除く・新しい順・
      //   最大50件）。name は投稿時の表示名（空なら本家側が
      //   「参加者」に倒す）。発言の画像はアプリ側では imageUrl
      //   （単一）で持つため、公開契約の photoUrls（配列）には
      //   その1枚を詰める。画像の無い発言は空配列。
      //   memberId など身元に繋がる項目は出さない。
      //   enabled が false のときは空配列で、発言は取得もしない。
      openChat: {
        enabled: openChatEnabled,
        messages: openChatMessages.map((message) => ({
          id: message.id,
          name: message.name,
          // 投稿者のチャットアイコン（公開表示用に本人が設定した画像）
          posterIconUrl: message.posterIconUrl,
          text: message.text,
          // 投稿時に保存された言語別翻訳（本家側が閲覧者の言語で出すため）
          translations: message.translations,
          photoUrls: message.imageUrl ? [message.imageUrl] : [],
          createdAt: message.createdAt,
        })),
      },
    },
  });
}
