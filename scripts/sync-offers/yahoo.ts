/**
 * Yahoo!ショッピング商品検索API v3 から替刃オファーを取得する。
 *
 * JAN 検索: jan_code パラメータ（公式）。
 * キーワード検索: query。
 * カテゴリ: genre_category_id=38088（メンズシェーバー替刃、アクセサリー）。
 *
 * 価格: price（通常税込。taxExcludePrice は税抜）。
 * 送料: shipping.code 2=送料無料 / 3=条件付き送料無料 → 2 のみ無料扱い。
 */

import {
  YAHOO_PAGE_GAP_MS,
  YAHOO_SHAVER_BLADE_GENRE_ID,
} from "./config";

const ENDPOINT =
  "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch";

export interface PartMarketplaceOffer {
  source: "yahoo";
  item_code: string;
  name: string;
  brand: string | null;
  price: number;
  url: string;
  image_url: string | null;
  review_count: number | null;
  review_rate: number | null;
  is_shipping_free: boolean | null;
  jan_code: string | null;
}

interface YahooBrand {
  name?: string;
}

interface YahooSeller {
  name?: string;
  sellerId?: string;
}

interface YahooImage {
  small?: string;
  medium?: string;
}

interface YahooExImage {
  url?: string;
}

interface YahooReview {
  count?: number;
  rate?: number;
}

interface YahooShipping {
  code?: number;
  name?: string;
}

interface YahooPriceLabel {
  taxable?: boolean;
  discount?: { price?: number };
}

interface YahooHit {
  code?: string;
  name?: string;
  brand?: YahooBrand;
  seller?: YahooSeller;
  price?: number;
  taxExcludePrice?: number;
  priceLabel?: YahooPriceLabel;
  url?: string;
  image?: YahooImage;
  exImage?: YahooExImage;
  review?: YahooReview;
  shipping?: YahooShipping;
  janCode?: string;
}

interface YahooSearchResponse {
  hits?: YahooHit[];
  totalResultsAvailable?: number;
  Error?: { Message?: string };
  error?: { message?: string };
  Message?: string;
  "Error/Message"?: string;
}

function mapHit(hit: YahooHit): PartMarketplaceOffer | null {
  const url = hit.url;
  if (!hit.code || !hit.name || hit.price == null || !url) {
    return null;
  }

  // code はストア内一意。全体一意にするため sellerId を前置
  const sellerId = hit.seller?.sellerId?.trim();
  const itemCode = sellerId ? `${sellerId}_${hit.code}` : hit.code;

  // shipping.code: 1=設定なし, 2=送料無料, 3=条件付き送料無料
  const shippingCode = hit.shipping?.code;
  const isShippingFree =
    shippingCode === 2 ? true : shippingCode == null ? null : false;

  return {
    source: "yahoo",
    item_code: itemCode,
    name: hit.name,
    brand: hit.brand?.name ?? hit.seller?.name ?? null,
    price: hit.price,
    url,
    image_url: hit.exImage?.url ?? hit.image?.medium ?? null,
    review_count: hit.review?.count ?? null,
    review_rate: hit.review?.rate ?? null,
    is_shipping_free: isShippingFree,
    jan_code: hit.janCode?.trim() || null,
  };
}

function getCredentials() {
  const clientId = process.env.YAHOO_CLIENT_ID;
  if (!clientId) {
    throw new Error(
      "YAHOO_CLIENT_ID が設定されていません。.env.local を確認してください。",
    );
  }

  const vcSid = process.env.VC_SID;
  if (!vcSid) {
    throw new Error(
      "VC_SID が設定されていません。.env.local を確認してください。",
    );
  }

  const vcPid = process.env.VC_PID;
  if (!vcPid) {
    throw new Error(
      "VC_PID が設定されていません。.env.local を確認してください。",
    );
  }

  const affiliateReferralUrl = `http://ck.jp.ap.valuecommerce.com/servlet/referral?sid=${vcSid}&pid=${vcPid}&vc_url=`;

  return {
    clientId,
    affiliateType: "vc",
    affiliateId: encodeURIComponent(affiliateReferralUrl),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export type YahooSearchMode = "jan" | "keyword";

async function fetchPage(
  mode: YahooSearchMode,
  query: string,
  start: number,
): Promise<{ offers: PartMarketplaceOffer[]; rawCount: number }> {
  const { clientId, affiliateType, affiliateId } = getCredentials();

  const params = new URLSearchParams({
    appid: clientId,
    results: "30",
    start: String(start),
    image_size: "300",
    affiliate_type: affiliateType,
    affiliate_id: affiliateId,
    genre_category_id: YAHOO_SHAVER_BLADE_GENRE_ID,
    in_stock: "true",
    condition: "new",
  });

  if (mode === "jan") {
    params.set("jan_code", query);
  } else {
    params.set("query", query);
  }

  const response = await fetch(`${ENDPOINT}?${params.toString()}`);

  let data: YahooSearchResponse;
  try {
    data = (await response.json()) as YahooSearchResponse;
  } catch {
    throw new Error(
      `Yahoo APIのJSONパースに失敗しました (HTTP ${response.status})`,
    );
  }

  if (
    !response.ok ||
    data.Error ||
    data.error ||
    data["Error/Message"] ||
    (typeof data.Message === "string" && !data.hits)
  ) {
    const desc =
      data.Error?.Message ||
      data.error?.message ||
      data["Error/Message"] ||
      data.Message ||
      JSON.stringify(data);

    if (response.status === 403 || response.status === 401) {
      throw new Error(
        `Yahoo APIエラー (HTTP ${response.status}): ${desc}\n` +
          `  → YAHOO_CLIENT_ID に「アプリケーションID」（多くは dj0y 始まり）だけを設定してください。\n` +
          `  → シークレットや access_token を混ぜないこと。確認: npm run test:yahoo`,
      );
    }

    throw new Error(`Yahoo APIエラー (HTTP ${response.status}): ${desc}`);
  }

  const hits = Array.isArray(data.hits) ? data.hits : [];
  const offers: PartMarketplaceOffer[] = [];
  for (const hit of hits) {
    const offer = mapHit(hit);
    if (offer) offers.push(offer);
  }

  return { offers, rawCount: hits.length };
}

/**
 * Yahoo!ショッピングを検索し、最大60件返す。
 */
export async function fetchYahooOffers(
  query: string,
  mode: YahooSearchMode = "keyword",
): Promise<{ offers: PartMarketplaceOffer[]; rawCount: number; pages: number }> {
  const page1 = await fetchPage(mode, query, 1);
  await sleep(YAHOO_PAGE_GAP_MS);
  const page2 = await fetchPage(mode, query, 31);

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
