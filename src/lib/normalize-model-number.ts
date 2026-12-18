/**
 * 家電本体・消耗品の型番正規化と slug 生成。
 * src（検索）と scripts（同期マッチ）の両方から同一ロジックを使うこと。
 *
 * 正規化ルール:
 * - NFKC（全角英数・記号 → 半角など）
 * - 空白・ハイフン・アンダースコア・中点を除去
 * - 小文字化
 * - 色コードの自動剥離はしない（色違いは device_aliases で扱う）
 */

const STRIP_CHARS_RE = /[\s\-_・･·]+/g;

/** 照合用に型番を正規化する（本体） */
export function normalizeModelNumber(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en-US").replace(STRIP_CHARS_RE, "");
}

/** 照合用に品番を正規化する（消耗品）。ルールは本体型番と同じ */
export function normalizePartNumber(value: string): string {
  return normalizeModelNumber(value);
}

/**
 * URL 用セグメントを作る。
 * 英数字とハイフンのみ残し、空白等はハイフンに統一する（照合用正規化とは別）。
 */
function slugifySegment(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[\s_・･·]+/g, "-")
    .replace(/[^a-z0-9-]+/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * brand + 型番（または品番）から URL slug を生成する。
 * 例: ("Sharp", "KI-RS50") → "sharp-ki-rs50"
 */
export function buildModelSlug(brand: string, modelNumber: string): string {
  const brandSlug = slugifySegment(brand);
  const modelSlug = slugifySegment(modelNumber);
  if (!brandSlug) return modelSlug;
  if (!modelSlug) return brandSlug;
  return `${brandSlug}-${modelSlug}`;
}

/** メーカーページ用。buildModelSlug と同じ正規化ルール */
export function buildBrandSlug(brand: string): string {
  return slugifySegment(brand);
}

/** 部品ページ用。buildModelSlug と同じ規則 */
export function buildPartSlug(brand: string, partNumber: string): string {
  return buildModelSlug(brand, partNumber);
}
