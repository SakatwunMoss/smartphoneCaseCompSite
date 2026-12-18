/**
 * 部品オファーのマッチ判定。
 * - 正規化した品番が商品名に「単語として」含まれる（ES9013 → ES90130 に誤マッチしない）
 * - 除外語は検索方法（JAN / 品番）ごとに切り替える
 * - 短い品番（例: 92S / 94M）は JAN 無し検索時にブランド名必須
 */

import { normalizePartNumber } from "../../src/lib/normalize-model-number";
import {
  JAN_EXCLUDE_KEYWORDS,
  KEYWORD_EXCLUDE_KEYWORDS,
  PRICE_FLOOR_RATIO,
} from "./config";

export type ExcludeMode = "jan" | "keyword";

export type ExcludeReason =
  | { type: "exclude_keyword"; keyword: string }
  | { type: "part_number_missing" }
  | { type: "part_number_partial" }
  | { type: "brand_required" }
  | { type: "price_anomaly"; price: number; floor: number; basis: string };

export type MatchResult =
  | { ok: true }
  | { ok: false; reason: ExcludeReason };

/** 正規化後のコア品番がこの長さ以下なら「短い品番」とみなす */
export const SHORT_PART_CORE_MAX_LEN = 4;

const BRAND_NAME_ALIASES: Record<string, readonly string[]> = {
  braun: ["braun", "ブラウン"],
  panasonic: ["panasonic", "パナソニック"],
};

function keywordsFor(mode: ExcludeMode): readonly string[] {
  return mode === "jan" ? JAN_EXCLUDE_KEYWORDS : KEYWORD_EXCLUDE_KEYWORDS;
}

/** F/C 接頭辞を除いたコア品番（照合・短さ判定用） */
export function corePartNumber(partNumber: string): string {
  const norm = normalizePartNumber(partNumber);
  return norm.replace(/^f\/c/, "");
}

export function isShortPartNumber(partNumber: string): boolean {
  const core = corePartNumber(partNumber);
  return core.length > 0 && core.length <= SHORT_PART_CORE_MAX_LEN;
}

/** 品番の照合バリアント（F/C あり/なし） */
export function partNumberMatchVariants(partNumber: string): string[] {
  const raw = partNumber.trim();
  if (!raw) return [];
  const variants = new Set<string>([raw]);
  const noFc = raw.replace(/^F\/C\s*/i, "").trim();
  if (noFc && noFc !== raw) variants.add(noFc);
  if (!/^F\/C/i.test(raw) && /^[0-9]{2}[A-Z]/i.test(raw)) {
    variants.add(`F/C${noFc || raw}`);
  }
  return [...variants];
}

/** 商品名が除外語を含むか（検索モード別） */
export function findExcludeKeyword(
  itemName: string,
  mode: ExcludeMode = "keyword",
): string | null {
  for (const kw of keywordsFor(mode)) {
    if (itemName.includes(kw)) return kw;
  }
  return null;
}

function containsNormalizedToken(normName: string, normPart: string): boolean {
  if (!normPart) return false;
  let idx = 0;
  while (idx <= normName.length - normPart.length) {
    const found = normName.indexOf(normPart, idx);
    if (found === -1) return false;
    const after = normName[found + normPart.length];
    const before = found > 0 ? normName[found - 1] : "";
    if (after && /\d/.test(after)) {
      idx = found + 1;
      continue;
    }
    if (before && /\d/.test(before)) {
      idx = found + 1;
      continue;
    }
    return true;
  }
  return false;
}

/**
 * 正規化後の商品名に品番が含まれるか。
 * 直後が数字の場合はより長い品番への部分一致とみなし拒否する。
 * F/C 接頭辞の有無ゆれも許容する。
 */
export function nameContainsPartNumber(
  itemName: string,
  partNumber: string,
): boolean {
  const normName = normalizePartNumber(itemName);
  for (const variant of partNumberMatchVariants(partNumber)) {
    if (containsNormalizedToken(normName, normalizePartNumber(variant))) {
      return true;
    }
  }
  return false;
}

/** 商品名にブランド（またはその日本語表記）が含まれるか */
export function nameContainsBrand(itemName: string, brand: string): boolean {
  const key = brand.trim().toLocaleLowerCase("en-US");
  if (!key) return false;
  const aliases = BRAND_NAME_ALIASES[key] ?? [key];
  const lower = itemName.toLocaleLowerCase("en-US");
  return aliases.some((a) => lower.includes(a.toLocaleLowerCase("en-US")));
}

/**
 * 名前・除外語の採用判定。
 * 短い品番で JAN 検索でない場合は brand を渡し、商品名にブランドを要求する。
 */
export function matchPartOffer(
  itemName: string,
  partNumber: string,
  options?: {
    requirePartNumber?: boolean;
    excludeMode?: ExcludeMode;
    brand?: string;
    /** 短い品番でブランド必須にするか。省略時は brand があり keyword モードなら true */
    requireBrandForShortPart?: boolean;
  },
): MatchResult {
  const excludeMode = options?.excludeMode ?? "keyword";
  const exclude = findExcludeKeyword(itemName, excludeMode);
  if (exclude) {
    return { ok: false, reason: { type: "exclude_keyword", keyword: exclude } };
  }

  const requirePartNumber = options?.requirePartNumber !== false;
  if (!requirePartNumber) {
    return { ok: true };
  }

  if (!nameContainsPartNumber(itemName, partNumber)) {
    return { ok: false, reason: { type: "part_number_missing" } };
  }

  const requireBrand =
    options?.requireBrandForShortPart ??
    (excludeMode === "keyword" && !!options?.brand && isShortPartNumber(partNumber));
  if (requireBrand && options?.brand) {
    if (!nameContainsBrand(itemName, options.brand)) {
      return { ok: false, reason: { type: "brand_required" } };
    }
  }

  return { ok: true };
}

/** 中央値（偶数個は平均を四捨五入） */
export function medianPrice(prices: number[]): number | null {
  if (prices.length === 0) return null;
  const sorted = [...prices].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * 価格下限を決める。
 * list_price があればそれを基準、なければ候補価格の中央値。
 */
export function resolvePriceFloor(
  listPrice: number | null | undefined,
  candidatePrices: number[],
  ratio: number = PRICE_FLOOR_RATIO,
): { floor: number; basis: string } | null {
  if (listPrice != null && listPrice > 0) {
    return {
      floor: Math.floor(listPrice * ratio),
      basis: `list_price ${listPrice}`,
    };
  }
  const med = medianPrice(candidatePrices);
  if (med == null || med <= 0) return null;
  return {
    floor: Math.floor(med * ratio),
    basis: `median ${med}`,
  };
}

export function formatExcludeReason(reason: ExcludeReason): string {
  switch (reason.type) {
    case "exclude_keyword":
      return `除外語「${reason.keyword}」`;
    case "part_number_missing":
      return "品番が商品名に含まれない";
    case "part_number_partial":
      return "品番の部分一致（長い品番への誤マッチ防止）";
    case "brand_required":
      return "短い品番のためブランド名が商品名に必要";
    case "price_anomaly":
      return `価格異常 ¥${reason.price} < ¥${reason.floor}（${reason.basis}×${PRICE_FLOOR_RATIO}）`;
  }
}
