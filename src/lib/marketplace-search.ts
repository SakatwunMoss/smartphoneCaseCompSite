/**
 * 楽天・Yahoo! の商品検索 URL（アフィリエイトなしの通常検索）。
 */

export function rakutenSearchUrl(query: string): string {
  const q = query.trim();
  return `https://search.rakuten.co.jp/search/mall/${encodeURIComponent(q)}/`;
}

export function yahooShoppingSearchUrl(query: string): string {
  const q = query.trim();
  return `https://shopping.yahoo.co.jp/search?p=${encodeURIComponent(q)}`;
}

/** 部品ページ用の検索クエリ（JAN があれば JAN、なければ品番） */
export function partMarketplaceSearchQuery(part: {
  part_number: string;
  jan_code?: string | null;
}): string {
  const jan = part.jan_code?.trim();
  if (jan && /^\d{13}$/.test(jan)) return jan;
  return part.part_number;
}
