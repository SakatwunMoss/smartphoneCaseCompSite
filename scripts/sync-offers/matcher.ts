/**
 * 部品オファーのマッチ判定。
 * - 正規化した品番が商品名に「単語として」含まれる（ES9013 → ES90130 に誤マッチしない）
 * - 除外語は検索方法（JAN / 品番）ごとに切り替える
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
  | { type: "price_anomaly"; price: number; floor: number; basis: string };

export type MatchResult =
  | { ok: true }
  | { ok: false; reason: ExcludeReason };

function keywordsFor(mode: ExcludeMode): readonly string[] {
  return mode === "jan" ? JAN_EXCLUDE_KEYWORDS : KEYWORD_EXCLUDE_KEYWORDS;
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

/**
 * 正規化後の商品名に品番が含まれるか。
 * 直後が数字の場合はより長い品番への部分一致とみなし拒否する。
 */
export function nameContainsPartNumber(
  itemName: string,
  partNumber: string,
): boolean {
  const normName = normalizePartNumber(itemName);
  const normPart = normalizePartNumber(partNumber);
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
 * 名前・除外語の採用判定。
 */
export function matchPartOffer(
  itemName: string,
  partNumber: string,
  options?: {
    requirePartNumber?: boolean;
    excludeMode?: ExcludeMode;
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
    case "price_anomaly":
      return `価格異常 ¥${reason.price} < ¥${reason.floor}（${reason.basis}×${PRICE_FLOOR_RATIO}）`;
  }
}
