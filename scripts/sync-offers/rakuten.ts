/**
 * 楽天市場商品検索API（IchibaItem/Search 2026-07-01）から替刃オファーを取得する。
 *
 * JAN 専用パラメータは公式に無いため、keyword に JAN 文字列を渡して検索する。
 * ジャンルはメンズシェーバー用替え刃（509422）を指定する。
 *
 * 価格: itemPrice。taxFlag=0 税込 / 1 税別 → 税別のときは 10% 加算して税込化する。
 * 送料: postageFlag=0 送料込み(無料扱い) / 1 送料別。
 */

import { SITE_URL_AS_REFERER } from "../../src/lib/site";
import {
  RAKUTEN_PAGE_GAP_MS,
  RAKUTEN_SHAVER_BLADE_GENRE_ID,
} from "./config";

const ENDPOINT =
  "https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260701";

const DEFAULT_REFERER = SITE_URL_AS_REFERER;

export interface PartMarketplaceOffer {
  source: "rakuten";
  item_code: string;
  name: string;
  brand: string | null;
  price: number;
  url: string;
  image_url: string | null;
  review_count: number | null;
  review_rate: number | null;
  is_shipping_free: boolean | null;
  /** レスポンスに含まれる JAN（あれば）。照合用 */
  jan_code: string | null;
}

interface RakutenImageUrl {
  imageUrl?: string;
}

interface RakutenItem {
  itemCode?: string;
  itemName?: string;
  itemCaption?: string;
  shopName?: string;
  itemPrice?: number;
  taxFlag?: number;
  postageFlag?: number;
  itemUrl?: string;
  affiliateUrl?: string;
  mediumImageUrls?: RakutenImageUrl[];
  reviewCount?: number;
  reviewAverage?: number;
}

interface RakutenItemWrapper {
  Item?: RakutenItem;
}

interface RakutenSearchResponse {
  Items?: RakutenItemWrapper[];
  count?: number;
  error?: string;
  error_description?: string;
  errors?: { errorMessage?: string };
  message?: string;
}

function upgradeRakutenImageUrl(url: string): string {
  return url.replace(/_ex=\d+x\d+/i, "_ex=300x300");
}

function toTaxIncludedPrice(itemPrice: number, taxFlag: number | undefined): number {
  // taxFlag: 0=税込, 1=税別
  if (taxFlag === 1) {
    return Math.round(itemPrice * 1.1);
  }
  return itemPrice;
}

function extractJanFromText(text: string): string | null {
  const m = text.match(/(?:^|\D)(\d{13})(?:\D|$)/);
  return m?.[1] ?? null;
}

function mapItem(item: RakutenItem): PartMarketplaceOffer | null {
  const url = item.affiliateUrl || item.itemUrl;
  if (!item.itemCode || !item.itemName || item.itemPrice == null || !url) {
    return null;
  }

  const caption = item.itemCaption ?? "";
  const jan =
    extractJanFromText(item.itemName) || extractJanFromText(caption);

  const rawImage = item.mediumImageUrls?.[0]?.imageUrl ?? null;

  return {
    source: "rakuten",
    item_code: item.itemCode,
    name: item.itemName,
    brand: item.shopName ?? null,
    price: toTaxIncludedPrice(item.itemPrice, item.taxFlag),
    url,
    image_url: rawImage ? upgradeRakutenImageUrl(rawImage) : null,
    review_count: item.reviewCount ?? null,
    review_rate: item.reviewAverage ?? null,
    // postageFlag: 0=送料込み/無料, 1=送料別
    is_shipping_free: item.postageFlag === 0,
    jan_code: jan,
  };
}

function getCredentials() {
  const applicationId = process.env.RAKUTEN_APP_ID;
  if (!applicationId) {
    throw new Error(
      "RAKUTEN_APP_ID が設定されていません。.env.local を確認してください。",
    );
  }

  const accessKey = process.env.RAKUTEN_ACCESS_KEY;
  if (!accessKey) {
    throw new Error(
      "RAKUTEN_ACCESS_KEY が設定されていません。.env.local を確認してください。",
    );
  }

  const affiliateId = process.env.RAKUTEN_AFFILIATE_ID;
  if (!affiliateId) {
    throw new Error(
      "RAKUTEN_AFFILIATE_ID が設定されていません。.env.local を確認してください。",
    );
  }

  const referer = (process.env.RAKUTEN_REFERER || DEFAULT_REFERER).replace(
    /\/?$/,
    "/",
  );
  const origin = referer.replace(/\/$/, "");

  return { applicationId, accessKey, affiliateId, referer, origin };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function parseRetryAfterSeconds(message: string): number {
  const match = message.match(/Try again in (\d+) seconds?/i);
  if (match) return Number(match[1]);
  return 1;
}

export type RakutenSearchMode = "jan" | "keyword";

async function fetchPage(
  keyword: string,
  page: number,
  attempt = 1,
): Promise<{ offers: PartMarketplaceOffer[]; rawCount: number }> {
  const { applicationId, accessKey, affiliateId, referer, origin } =
    getCredentials();

  const params = new URLSearchParams({
    applicationId,
    accessKey,
    affiliateId,
    keyword,
    genreId: RAKUTEN_SHAVER_BLADE_GENRE_ID,
    hits: "30",
    page: String(page),
    format: "json",
  });

  const response = await fetch(`${ENDPOINT}?${params.toString()}`, {
    headers: {
      Referer: referer,
      Origin: origin,
      "User-Agent": "koukan-buhin/0.1",
    },
  });

  let data: RakutenSearchResponse & { statusCode?: number; message?: string };
  try {
    data = (await response.json()) as RakutenSearchResponse & {
      statusCode?: number;
      message?: string;
    };
  } catch {
    throw new Error(
      `楽天APIのJSONパースに失敗しました (HTTP ${response.status})`,
    );
  }

  if (response.status === 429 && attempt < 3) {
    const waitSec = parseRetryAfterSeconds(
      data.message || JSON.stringify(data),
    );
    await sleep((waitSec + 1) * 1000);
    return fetchPage(keyword, page, attempt + 1);
  }

  if (!response.ok || data.error || data.errors) {
    const desc =
      data.errors?.errorMessage ||
      data.error_description ||
      data.error ||
      data.message ||
      JSON.stringify(data);
    throw new Error(`楽天APIエラー (HTTP ${response.status}): ${desc}`);
  }

  const items = Array.isArray(data.Items) ? data.Items : [];
  const offers: PartMarketplaceOffer[] = [];

  for (const wrapper of items) {
    const item = wrapper.Item ?? (wrapper as unknown as RakutenItem);
    const offer = mapItem(item);
    if (offer) offers.push(offer);
  }

  return { offers, rawCount: items.length };
}

/**
 * 楽天市場を検索し、最大60件返す。
 * mode=jan のときは keyword に JAN を渡す（公式に JAN 専用パラメータは無い）。
 */
export async function fetchRakutenOffers(
  query: string,
  mode: RakutenSearchMode = "keyword",
): Promise<{ offers: PartMarketplaceOffer[]; rawCount: number; pages: number }> {
  // 楽天商品検索APIに JAN 専用パラメータは無いため、mode に関わらず keyword に渡す
  void mode;
  const page1 = await fetchPage(query, 1);
  await sleep(RAKUTEN_PAGE_GAP_MS);
  const page2 = await fetchPage(query, 2);

  const seen = new Set<string>();
  const result: PartMarketplaceOffer[] = [];
  for (const offer of [...page1.offers, ...page2.offers]) {
    if (seen.has(offer.item_code)) continue;
    seen.add(offer.item_code);
    result.push(offer);
  }

  return {
    offers: result,
    rawCount: page1.rawCount + page2.rawCount,
    pages: 2,
  };
}
