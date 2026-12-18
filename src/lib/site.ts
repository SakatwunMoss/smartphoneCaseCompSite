/**
 * サイト名・公開 URL の単一ソース。
 * 表示文言や SEO・同期スクリプトの Referer はここを参照する。
 *
 * SITE_URL は NEXT_PUBLIC_SITE_URL があればそれを使い、未設定時は本番 URL にフォールバック。
 * 末尾スラッシュは持たない（パス結合は呼び出し側で行う）。
 */
export const SITE_NAME = "交換部品ドットコム";

export const SITE_CATCH = "替刃・替えブラシを型番で検索";

const DEFAULT_SITE_URL = "https://koukan-buhin.com";

function resolveSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  return raw.replace(/\/+$/, "");
}

export const SITE_URL = resolveSiteUrl();

/** 楽天 API 等の Referer 用（末尾スラッシュ付き） */
export const SITE_URL_AS_REFERER = `${SITE_URL}/`;
