// lib/external-return.ts
// 特設サイト（本家 push-taro.com・独自ドメイン）からアプリのチャット画面へ
// 入ってきた来訪者の「戻り先」を、タブ単位で記録する仕組み。
//
// 背景: チャット画面の戻るリンクは参加者画面への固定リンクだったため、
// 特設サイトから入った人が「戻る」を押すと、サイトに戻れずに
// 参加者のチャット画面→参加者トップへ流れてしまっていた。
// アプリは入口の文脈を何も記録していなかったので、ここで補う:
// - 入口が外部オリジンだった場合、その URL と「入ってきた画面のパス」を
//   sessionStorage（タブ単位）に記録する。
// - 戻るリンクは、記録された入口画面でのみ外部の戻り先を指す。
//   アプリ内で遷移した先の画面では、従来どおりアプリ内の戻り先を指す
//   （例: サイト→チャット入口→オープンチャット の戻るは チャット入口、
//     チャット入口の戻るは サイト）。
// - 戻り先 URL は ?return= パラメータがあればそれを優先し、無ければ
//   document.referrer を使う（referrer が辿れない環境でも、リンク側が
//   明示すれば戻れるようにするための受け口）。
import { useEffect, useState } from 'react';

const STORAGE_KEY = 'push-taro:external-return';

export interface ExternalReturn {
  /** 戻り先の完全な URL（特設サイトのページ） */
  url: string;
  /** アプリ側で最初に入った画面のパス（例 /e/{eventId}/chat/open/site） */
  entryPath: string;
}

/**
 * 候補文字列が「外部オリジンの http(s) URL」ならそのまま返し、
 * それ以外（同一オリジン・空・不正な値）は null を返す（純粋関数）。
 */
export function parseExternalReturn(
  candidate: string | null | undefined,
  ownOrigin: string,
): string | null {
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.origin === ownOrigin) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** 保存値の形を検証して取り出す（壊れた値は null 扱い）。 */
export function parseStoredExternalReturn(
  raw: string | null | undefined,
): ExternalReturn | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<ExternalReturn>;
    if (typeof data.url !== 'string' || typeof data.entryPath !== 'string') {
      return null;
    }
    return { url: data.url, entryPath: data.entryPath };
  } catch {
    return null;
  }
}

/**
 * この画面の戻るリンクが指すべき URL を決める（純粋関数）。
 * 記録された入口画面と現在の画面が一致するときだけ外部の戻り先を返し、
 * それ以外は fallback（従来のアプリ内リンク）を返す。
 */
export function resolveBackHref(
  stored: ExternalReturn | null,
  currentPath: string,
  fallback: string,
): string {
  return stored && stored.entryPath === currentPath ? stored.url : fallback;
}

function readStored(): ExternalReturn | null {
  try {
    return parseStoredExternalReturn(
      window.sessionStorage.getItem(STORAGE_KEY),
    );
  } catch {
    return null;
  }
}

/**
 * チャット画面の戻るリンク用フック。
 * マウント時に外部からの入口を記録し、この画面が入口画面なら
 * 戻り先として外部 URL を返す（external: true）。
 * それ以外は fallback のまま（external: false）。
 */
export function useExternalReturnBack(fallback: string): {
  href: string;
  external: boolean;
} {
  const [state, setState] = useState<{ href: string; external: boolean }>({
    href: fallback,
    external: false,
  });

  useEffect(() => {
    try {
      let stored = readStored();
      if (!stored) {
        const params = new URLSearchParams(window.location.search);
        const candidate =
          parseExternalReturn(params.get('return'), window.location.origin) ??
          parseExternalReturn(document.referrer, window.location.origin);
        if (candidate) {
          stored = { url: candidate, entryPath: window.location.pathname };
          try {
            window.sessionStorage.setItem(
              STORAGE_KEY,
              JSON.stringify(stored),
            );
          } catch {
            // 保存できなくても、この画面の戻り先としては使う
          }
        }
      }
      const href = resolveBackHref(
        stored,
        window.location.pathname,
        fallback,
      );
      setState({ href, external: href !== fallback });
    } catch {
      // 記録に失敗しても戻るリンクは従来どおり出す
    }
    // fallback は画面ごとに固定なので初回だけでよい
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return state;
}
