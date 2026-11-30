// lib/event-site-pages.ts
// 特設サイトの説明ページの Firestore 読み書き層（Admin SDK）。
// データ配置（イベント単位で名前空間を分ける原則どおり）:
// - events/{eventId}/sitePages/{pageId}: 説明ページ
// 説明ページはルールページ等の固定情報を置く場所で、お知らせ
// （追加事項・プッシュ）に固定情報を混ぜないために使う。
// ページを作ると特設サイトのトップにタグ（リンク）が出る
// （showTag が true のページだけ）。
// 検証・正規化は lib/event-site.ts の純粋関数に寄せる。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import {
  parseSitePage,
  type SitePage,
  type SitePageInput,
} from './event-site';

export const SITE_PAGES_COLLECTION = 'sitePages';

function sitePagesRef(eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(SITE_PAGES_COLLECTION);
}

function bySortOrder(a: SitePage, b: SitePage): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** 説明ページの一覧。主催者用は下書きも含む全件、公開用は公開済みだけ。 */
export async function listSitePages(
  eventId: string,
  options?: { publishedOnly?: boolean },
): Promise<SitePage[]> {
  const snap = await sitePagesRef(eventId).get();
  const pages = snap.docs
    .map((doc) => parseSitePage(doc.id, doc.data()))
    .sort(bySortOrder);
  return options?.publishedOnly
    ? pages.filter((page) => page.published && page.title)
    : pages;
}

export async function getSitePage(
  eventId: string,
  pageId: string,
): Promise<SitePage | null> {
  const snap = await sitePagesRef(eventId).doc(pageId).get();
  if (!snap.exists) return null;
  return parseSitePage(snap.id, snap.data());
}

export async function createSitePage(
  eventId: string,
  input: SitePageInput,
): Promise<SitePage> {
  const ref = sitePagesRef(eventId).doc();
  await ref.set({
    title: input.title,
    topImageUrl: input.topImageUrl,
    blocks: input.blocks,
    published: input.published,
    showTag: input.showTag,
    sortOrder: input.sortOrder,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  const created = await getSitePage(eventId, ref.id);
  if (!created) throw new Error('ページの作成に失敗しました');
  return created;
}

export async function updateSitePage(
  eventId: string,
  pageId: string,
  input: SitePageInput,
): Promise<SitePage | null> {
  const ref = sitePagesRef(eventId).doc(pageId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  await ref.update({
    title: input.title,
    topImageUrl: input.topImageUrl,
    blocks: input.blocks,
    published: input.published,
    showTag: input.showTag,
    sortOrder: input.sortOrder,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return getSitePage(eventId, pageId);
}

export async function deleteSitePage(
  eventId: string,
  pageId: string,
): Promise<boolean> {
  const ref = sitePagesRef(eventId).doc(pageId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.delete();
  return true;
}
