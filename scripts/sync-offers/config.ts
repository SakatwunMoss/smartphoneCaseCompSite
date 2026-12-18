/**
 * 部品オファー同期の共通設定。
 * 除外語・ジャンル ID・しきい値はここだけを編集する。
 */

/**
 * JAN 検索ヒット向けの除外語（状態・本体付きなど）。
 * 「対応」「互換」は純正商品タイトルにも出るため含めない。
 */
export const JAN_EXCLUDE_KEYWORDS = [
  "中古",
  "ジャンク",
  "本体",
  "セット品",
  "本体付き",
  "本体付",
] as const;

/**
 * 品番検索ヒット向けの除外語（互換品・非純正も含む）。
 */
export const KEYWORD_EXCLUDE_KEYWORDS = [
  "互換",
  "対応",
  "非純正",
  "社外",
  "中古",
  "ジャンク",
  "本体",
  "セット品",
  "本体付き",
  "本体付",
  "仿",
  "コピー",
] as const;

/**
 * 希望小売価格（または採用オファー中央値）に対する下限倍率。
 * これ未満の価格は「価格異常」として除外する。
 */
export const PRICE_FLOOR_RATIO = 0.4;

/**
 * catalog.json / 画面に出すオファー件数（安い順）。
 * DB の part_offers には全件保存する。
 */
export const CATALOG_OFFERS_PER_PART = 10;

/**
 * 楽天市場: メンズシェーバー用替え刃
 * https://www.rakuten.co.jp/category/509422/
 */
export const RAKUTEN_SHAVER_BLADE_GENRE_ID = "509422";

/**
 * Yahoo!ショッピング: メンズシェーバー替刃、アクセサリー
 */
export const YAHOO_SHAVER_BLADE_GENRE_ID = "38088";

/** 機種（部品）間の待機 ms */
export const PART_GAP_MS = 2000;

/** 楽天→Yahoo 間の待機 ms */
export const BETWEEN_API_GAP_MS = 500;

/** 楽天ページ間の待機 ms */
export const RAKUTEN_PAGE_GAP_MS = 1200;

/** Yahoo ページ間の待機 ms */
export const YAHOO_PAGE_GAP_MS = 1100;
