// lib/event-setup-status.ts
// ガイド付きセットアップ用の「セットアップ状況」導出（純粋関数）。
//
// 主催者が AI を連携した直後、AI が「まず何からやるか」を判断できるよう、
// プロジェクトの実データからセットアップ項目ごとの完了／未完了を導く。
// AI は未完了の項目を順に質問し、答えを既存の編集 API で書き込み、
// 画像はチャットで受け取って画像アップロード API 経由で置く。
// 項目の並びが、そのまま質問の順番になる。
//
// 初詣版（#140）との違い（スタンプラリーの実項目に合わせた適応）:
// - 会場・住所の項目は無い（スタンプラリーに住所項目が無い）ため、
//   紹介文とご当地グルメの定義を必須項目として置く。
// - 行事予定は無い（そのコレクションが無い）ため置かない。
// - スタンプ達成の設定をスタンプラリーの項目として追加する。
// - 出店者は参加店（shop）・チェックポイント（spot）・協賛（advertiser）
//   の3種で数える。チェックポイント設定自体は管理画面だけの操作。
// - ガチャは AI編集 API（/gacha）で設定できるため via は 'ai'。
// - おみくじは初詣のみのため無い。

import type { EventConfig } from './event';
import type { SiteBlock } from './event-site';

export type SetupItemStatus = 'done' | 'missing';

/** 項目の進め方。ai = AI が編集 API で書ける / console = 主催者の管理画面操作が要る / image = 画像の受け渡しが要る。 */
export type SetupItemVia = 'ai' | 'console' | 'image';

export interface SetupItem {
  key: string;
  label: string;
  status: SetupItemStatus;
  /** 必須項目かどうか。任意項目は未完了でも next の優先度が下がる。 */
  required: boolean;
  via: SetupItemVia;
  /** 現在の状態の短い説明（件数や設定値など）。 */
  detail: string;
  /** 未完了のときに何が必要か（AI が主催者に聞くこと・やること）。 */
  hint: string;
}

export interface SetupCounts {
  /** 参加店（kind 'shop'）の件数 */
  shops: number;
  /** チェックポイント（kind 'spot'）の件数 */
  spots: number;
  /** 協賛（kind 'advertiser'）の件数 */
  advertisers: number;
  coupons: number;
  activeCoupons: number;
  publishedSitePages: number;
  pushDrafts: number;
  pushScheduled: number;
}

export interface SetupStatus {
  items: SetupItem[];
  /** 次に進めるべき項目（必須の未完了を優先）。全て完了なら null。 */
  next: SetupItem | null;
  progress: { done: number; total: number; requiredDone: number; requiredTotal: number };
  /** 主催者に見せる画面へのリンク（プレビュー・管理画面）。 */
  links: { visitor: string; console: string };
}

function hasText(blocks: SiteBlock[]): boolean {
  return blocks.some((block) => {
    if (block.type === 'text') return block.text.trim().length > 0;
    if (block.type === 'heading-text' || block.type === 'text-image') {
      return block.heading.trim().length > 0 || block.text.trim().length > 0;
    }
    return false;
  });
}

function validGachaPrizes(event: EventConfig): number {
  return event.gachaPrizes.filter(
    (prize) => prize.name.trim().length > 0 && prize.probability > 0,
  ).length;
}

function stampSettingDone(event: EventConfig): boolean {
  if (event.stampGoalCount < 1) return false;
  if (event.stampRewardType === 'benefit') {
    return event.stampBenefitText.trim().length > 0;
  }
  return true;
}

/**
 * プロジェクトの実データと件数から、セットアップ状況を導く。
 * origin は主催者に見せるリンク組み立て用（このアプリの公開オリジン）。
 */
export function deriveSetupStatus(
  event: EventConfig,
  counts: SetupCounts,
  origin: string,
): SetupStatus {
  const root = origin.replace(/\/+$/, '');
  const topVisualImages = event.topVisual?.images ?? [];
  const hasTopImage = topVisualImages.length > 0 || event.heroImageUrl !== null;

  const items: SetupItem[] = [
    {
      key: 'name',
      label: 'プロジェクト名',
      status: event.name.trim().length > 0 ? 'done' : 'missing',
      required: true,
      via: 'console',
      detail:
        event.name.trim().length > 0
          ? `「${event.name}」${event.bandDisplayName ? `（表示名: ${event.bandDisplayName}）` : ''}`
          : '未設定',
      hint: 'プロジェクト名を聞いてください。名前そのものの変更は管理画面で行います（参加者トップの表示名 bandDisplayName はサイト設定で AI が変更できます）。',
    },
    {
      key: 'period',
      label: '開催期間',
      status: event.startDate.trim().length > 0 ? 'done' : 'missing',
      required: true,
      via: 'console',
      detail: `${event.startDate} 〜 ${event.endDate}`,
      hint: '開催期間（開始日と終了日）を聞いてください。期間の変更は AI では行えないため、管理画面のプロジェクト設定で保存するよう案内してください。',
    },
    {
      key: 'siteDescription',
      label: '紹介文',
      status: event.siteDescription.trim().length > 0 ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail:
        event.siteDescription.trim().length > 0
          ? `${event.siteDescription.trim().length} 文字`
          : '未設定',
      hint: 'このスタンプラリーがどんな取り組みかを聞いて、紹介文（siteDescription）の下書きを AI が作って提案してください。文章は主催者の言葉をもとに AI が整え、確認後にサイト設定へ保存してください（最大300文字）。',
    },
    {
      key: 'gourmetDefinition',
      label: 'ご当地グルメの定義',
      status: event.gourmetDefinition.trim().length > 0 ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail:
        event.gourmetDefinition.trim().length > 0
          ? `${event.gourmetDefinition.trim().length} 文字`
          : '未設定',
      hint: 'ご当地グルメと呼べる条件（素材・スタイル・地元との関わりなど）を聞いて、定義文（gourmetDefinition）の下書きを AI が作って提案してください。参加店がメニューを考える基準になる文面です。確認後にサイト設定へ保存してください（最大1000文字）。',
    },
    {
      key: 'topImage',
      label: 'トップ画像',
      status: hasTopImage ? 'done' : 'missing',
      required: true,
      via: 'image',
      detail: hasTopImage
        ? topVisualImages.length > 0
          ? `${topVisualImages.length} 枚（${event.topVisual?.mode === 'scrub' ? 'スクラブ' : '1枚'}）`
          : 'ヒーロー画像 1 枚'
        : '未設定',
      hint: 'まず「トップ画像は1枚にしますか、スクロールで動くスクラブ（最大7枚）にしますか」と聞いてください。主催者に「トップに使う画像をこのチャットに送ってください」と頼み、受け取った画像を画像アップロード API でアップロードして、返った URL をサイト設定の topVisual（mode と images）に入れてください。置いたらプレビューのリンクを見せてください。',
    },
    {
      key: 'descriptionBlocks',
      label: 'トップの説明ブロック',
      status: hasText(event.topBlocks) ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: hasText(event.topBlocks)
        ? `説明ブロック ${event.topBlocks.length} 件`
        : '未設定',
      hint: '特設サイトのトップに出す説明（見どころ・楽しみ方・注意事項など）を、プロジェクトの事実から AI が見出しと本文で下書きして提案してください。サイト設定の topBlocks に入れて、プレビューを見せてください。',
    },
    {
      key: 'notices',
      label: 'お知らせ（追加事項）',
      status: event.siteNotes.length > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: `${event.siteNotes.length} 件`,
      hint: '参加者へのお知らせ（開催案内・注意事項など）があれば聞いて、お知らせ API で追加してください（見出し＋本文、最大5件）。',
    },
    {
      key: 'exhibitors',
      label: '参加店・チェックポイントの登録',
      status: counts.shops + counts.spots > 0 ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail: `参加店 ${counts.shops} 件／チェックポイント ${counts.spots} 件／協賛 ${counts.advertisers} 件`,
      hint: '参加するお店の名前とメールアドレスを聞いてください。登録は内容を主催者に提示して確認を取ってから行い、ログイン情報は参加店のメールへ送られることをそのまま伝えてください。お店の写真もチャットで受け取り、アップロードして置けます。チェックポイント（スポット）の登録と番号・スタンプ認証方法の設定は管理画面だけの操作なので、直行リンクと押すボタンを案内してください。',
    },
    {
      key: 'coupons',
      label: 'クーポン',
      status: counts.coupons > 0 ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail: `${counts.coupons} 件（公開中 ${counts.activeCoupons} 件）`,
      hint: '最初のお店のクーポン内容（タイトル・説明）を聞いてください。作成は内容を提示して確認を取ってから行います（作ったその場で公開されます）。クーポン画像もチャットで受け取り、アップロードして置けます。',
    },
    {
      key: 'stamp',
      label: 'スタンプ達成の設定',
      status: stampSettingDone(event) ? 'done' : 'missing',
      required: false,
      via: 'console',
      detail:
        event.stampRewardType === 'benefit'
          ? `達成 ${event.stampGoalCount} 個で特典クーポン（${event.stampBenefitText.trim() ? '特典文あり' : '特典文なし'}）`
          : `達成 ${event.stampGoalCount} 個で好きな店で1回無料`,
      hint: 'スタンプを何個集めたら達成にするか、達成特典を「好きな店で1回無料」にするか特典クーポンにするかを聞いてください。設定の変更は管理画面のプロジェクト設定で行います（AI では変更できません）。直行リンクと押すボタンを案内してください。',
    },
    {
      key: 'gacha',
      label: 'ガチャ設定',
      status:
        event.gachaEnabled && validGachaPrizes(event) > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: event.gachaEnabled
        ? `オン（有効な等位 ${validGachaPrizes(event)} 件）`
        : 'オフ',
      hint: 'ガチャを使うか聞いてください。使う場合は等位ごとの景品名・確率・当選上限を聞き、変更内容を主催者に提示して確認を取ってからガチャ API で設定してください（景品名と確率のある等位が無いと抽選になりません）。',
    },
    {
      key: 'ads',
      label: '広告設定',
      status: event.adsEnabled && event.adsPrice !== null ? 'done' : 'missing',
      required: false,
      via: 'console',
      detail: event.adsEnabled
        ? `有効（枠数 ${event.adsSlots}、料金 ${event.adsPrice === null ? '未設定' : `${event.adsPrice} 円`}）`
        : '無効',
      hint: '広告枠を使うか聞いてください。有効化と料金・枠数の設定は管理画面の広告管理で行います（AI では変更できません）。広告主の画像もチャットで受け取り、アップロードして置けます。',
    },
    {
      key: 'siteName',
      label: 'サイト名（表示名）',
      status:
        event.bandDisplayName !== null &&
        event.bandDisplayName.trim().length > 0
          ? 'done'
          : 'missing',
      required: false,
      via: 'ai',
      detail:
        event.bandDisplayName !== null &&
        event.bandDisplayName.trim().length > 0
          ? event.bandDisplayName
          : '未設定（プロジェクト名がそのまま出ます）',
      hint: 'サイト名の候補をプロジェクト名や土地の名前から AI が提案し、主催者に選んでもらってください。決まったらサイト設定の bandDisplayName に入れてください。',
    },
    {
      key: 'sitePages',
      label: '説明ページ',
      status: counts.publishedSitePages > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: `公開中 ${counts.publishedSitePages} 件`,
      hint: 'アクセス・見どころ・注意事項などの説明ページを、プロジェクトの事実から AI が下書きして提案してください。ページの画像はチャットで受け取り、アップロードして topImageUrl / blocks の imageUrl に置いてください。保存したらプレビューを見せてください。',
    },
    {
      key: 'acceptance',
      label: '参加店・広告の受け入れ設定',
      status: event.shopMonthlyPrice !== null ? 'done' : 'missing',
      required: false,
      via: 'console',
      detail: `参加店の自己登録 ${event.shopMonthlyPrice === null ? '未設定（受け付けない）' : `月額 ${event.shopMonthlyPrice} 円`}／クーポン投稿方式 ${event.couponSettings.mode}／広告応募フォーム ${event.adsApplicationEnabled ? 'オン' : 'オフ'}`,
      hint: '参加店の自己登録を受け付けるか（受け付ける場合は月額料金）、お店のクーポン投稿方式（そのまま公開／承認制／課金）と、広告主の応募フォームのオン・オフを聞いてください。切り替えは管理画面で行います。AI は管理画面への直行リンクと、押すボタンを1手順ずつ案内してください。',
    },
    {
      key: 'customDomain',
      label: '独自ドメイン案内',
      status: event.customDomainStatus === 'active' ? 'done' : 'missing',
      required: false,
      via: 'console',
      detail:
        event.customDomain === null
          ? '未申請'
          : `${event.customDomain}（${event.customDomainStatus ?? '未申請'}）`,
      hint: '独自ドメインを使うか聞いてください。使う場合は AI が候補を提示し、主催者が管理画面の独自ドメイン欄で「申し込み」を押して申請します（AI が勝手に申し込んではいけません）。直行リンクと押すボタンを案内してください。',
    },
    {
      key: 'pushDraft',
      label: 'プッシュ下書き',
      status: counts.pushDrafts + counts.pushScheduled > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: `下書き ${counts.pushDrafts} 件／予約 ${counts.pushScheduled} 件`,
      hint: '最初の案内プッシュの文面を聞いて、下書きとして保存してください（予約・即時送信は文面と時刻を確認してから）。',
    },
  ];

  const requiredItems = items.filter((item) => item.required);
  const next =
    items.find((item) => item.required && item.status === 'missing') ??
    items.find((item) => item.status === 'missing') ??
    null;

  return {
    items,
    next,
    progress: {
      done: items.filter((item) => item.status === 'done').length,
      total: items.length,
      requiredDone: requiredItems.filter((item) => item.status === 'done')
        .length,
      requiredTotal: requiredItems.length,
    },
    links: {
      visitor: `${root}/e/${encodeURIComponent(event.id)}`,
      console: `${root}/event-admin/${encodeURIComponent(event.id)}/settings`,
    },
  };
}
