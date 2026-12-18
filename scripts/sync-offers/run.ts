/**
 * parts（authenticity = genuine）について楽天・Yahoo の価格を同期し
 * part_offers に upsert する。今回取得できなかった既存行は削除する。
 *
 * 検索順:
 *   1. JAN がある部品は JAN で検索
 *   2. JAN で 0 件、または JAN が無い部品は品番で検索
 *      - 商品名に正規化品番が単語として含まれること
 *      - 除外語（config.ts）にヒットしたら除外
 *
 * 使い方:
 *   npm run sync:offers
 *   npm run sync:offers -- --dry-run --limit 10
 *   npm run sync:offers -- --part=ES9087
 */

import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { BETWEEN_API_GAP_MS, PART_GAP_MS, PRICE_FLOOR_RATIO } from "./config";
import {
  corePartNumber,
  formatExcludeReason,
  matchPartOffer,
  nameContainsBrand,
  nameContainsPartNumber,
  resolvePriceFloor,
  type ExcludeMode,
  type ExcludeReason,
} from "./matcher";

const OTHER_BRAND_MARKERS = [
  "パナソニック",
  "panasonic",
  "フィリップス",
  "philips",
  "日立",
  "hitachi",
  "シャープ",
  "sharp",
  "ソニー",
  "sony",
  "小泉",
  "コイズミ",
] as const;
import { fetchRakutenOffers, type PartMarketplaceOffer as RakutenOffer } from "./rakuten";
import { fetchYahooOffers, type PartMarketplaceOffer as YahooOffer } from "./yahoo";

/** seed / draft CSV から品番→JAN を読む（migration 前の dry-run 用） */
function loadJanFromSeedCsv(): Map<string, string> {
  const map = new Map<string, string>();
  const candidates = [
    resolve(process.cwd(), "data/seed/drafts/braun-shaver/parts.csv"),
    resolve(process.cwd(), "data/seed/drafts/panasonic-shaver/parts.csv"),
    resolve(process.cwd(), "data/seed/parts.csv"),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf-8");
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) continue;
    const headers = lines[0].split(",");
    const janIdx = headers.indexOf("jan_code");
    const pnIdx = headers.indexOf("part_number");
    if (janIdx < 0 || pnIdx < 0) continue;
    for (const line of lines.slice(1)) {
      // 簡易 CSV（値にカンマ無し前提の seed）
      const cols = line.split(",");
      const pn = cols[pnIdx]?.trim();
      const jan = cols[janIdx]?.trim();
      if (pn && jan && /^\d{13}$/.test(jan) && !map.has(pn)) {
        map.set(pn, jan);
      }
    }
  }
  return map;
}

type AnyOffer = RakutenOffer | YahooOffer;

interface PartRow {
  id: string;
  brand: string;
  part_number: string;
  name: string;
  jan_code: string | null;
  list_price: number | null;
}

interface OfferRow {
  part_id: string;
  source: "rakuten" | "yahoo";
  item_code: string;
  name: string;
  brand: string | null;
  price: number;
  url: string;
  image_url: string | null;
  review_count: number | null;
  review_rate: number | null;
  is_shipping_free: boolean | null;
  fetched_at: string;
}

type SearchMethod = "jan" | "part_number" | "none";

interface PartSyncStats {
  partNumber: string;
  janCode: string | null;
  method: SearchMethod;
  rakutenRaw: number;
  yahooRaw: number;
  rakutenKept: number;
  yahooKept: number;
  excluded: { source: string; name: string; reason: string }[];
  suspicious: { source: string; name: string; note: string }[];
  apiCalls: number;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `エラー: ${name} が設定されていません。.env.local を確認してください。`,
    );
    process.exit(1);
  }
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function parseArgs(argv: string[]): {
  dryRun: boolean;
  limit: number | null;
  partFilter: string | null;
  brandFilter: string | null;
} {
  let dryRun = false;
  let limit: number | null = null;
  let partFilter: string | null = null;
  let brandFilter: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg.startsWith("--limit=")) {
      limit = Number(arg.slice("--limit=".length));
      continue;
    }
    if (arg === "--limit" && argv[i + 1]) {
      limit = Number(argv[++i]);
      continue;
    }
    if (arg.startsWith("--part=")) {
      partFilter = arg.slice("--part=".length).replace(/^["']|["']$/g, "");
      continue;
    }
    if (arg === "--part" && argv[i + 1]) {
      partFilter = argv[++i].replace(/^["']|["']$/g, "");
      continue;
    }
    if (arg.startsWith("--brand=")) {
      brandFilter = arg.slice("--brand=".length).replace(/^["']|["']$/g, "");
      continue;
    }
    if (arg === "--brand" && argv[i + 1]) {
      brandFilter = argv[++i].replace(/^["']|["']$/g, "");
    }
  }

  if (limit != null && (!Number.isFinite(limit) || limit <= 0)) {
    console.error("--limit は正の整数で指定してください");
    process.exit(1);
  }

  return { dryRun, limit, partFilter, brandFilter };
}

function filterOffers(
  offers: AnyOffer[],
  partNumber: string,
  options: {
    /** true: 品番必須。false: JAN検索（JAN一致 or 品番含有のどちらか） */
    requirePartNumber: boolean;
    expectedJan?: string | null;
    excludeMode: ExcludeMode;
    brand?: string;
  },
): {
  kept: AnyOffer[];
  excluded: { offer: AnyOffer; reason: ExcludeReason }[];
  suspicious: { offer: AnyOffer; note: string }[];
} {
  const kept: AnyOffer[] = [];
  const excluded: { offer: AnyOffer; reason: ExcludeReason }[] = [];
  const suspicious: { offer: AnyOffer; note: string }[] = [];

  for (const offer of offers) {
    const excludeOnly = matchPartOffer(offer.name, partNumber, {
      requirePartNumber: false,
      excludeMode: options.excludeMode,
      brand: options.brand,
    });
    if (!excludeOnly.ok) {
      excluded.push({ offer, reason: excludeOnly.reason });
      continue;
    }

    const janMatches =
      !!options.expectedJan &&
      !!offer.jan_code &&
      offer.jan_code === options.expectedJan;
    const janConflicts =
      !!options.expectedJan &&
      !!offer.jan_code &&
      offer.jan_code !== options.expectedJan;
    const nameMatches = nameContainsPartNumber(offer.name, partNumber);

    if (janConflicts) {
      suspicious.push({
        offer,
        note: `レスポンスJAN不一致 (expected ${options.expectedJan}, got ${offer.jan_code})`,
      });
      excluded.push({
        offer,
        reason: { type: "part_number_missing" },
      });
      continue;
    }

    if (options.requirePartNumber) {
      const full = matchPartOffer(offer.name, partNumber, {
        requirePartNumber: true,
        excludeMode: options.excludeMode,
        brand: options.brand,
      });
      if (!full.ok) {
        excluded.push({ offer, reason: full.reason });
        continue;
      }
    } else if (!janMatches && !nameMatches) {
      // JAN 検索: 楽天は keyword=JAN のため誤ヒットしやすい
      excluded.push({
        offer,
        reason: { type: "part_number_missing" },
      });
      continue;
    }

    const hasBrand =
      !options.brand || nameContainsBrand(offer.name, options.brand);
    // JAN検索パス（楽天はレスポンスJANが欠けることが多いので検索モードで判定）
    const isJanSearch = !options.requirePartNumber;

    // JANヒットでもブランド名がない商品は除外（誤マッチ防止）
    if (isJanSearch && options.brand && !hasBrand) {
      excluded.push({
        offer,
        reason: { type: "brand_required" },
      });
      continue;
    }

    // 誤マッチ疑い: JAN検索ヒットかつブランド表記ありは対象外
    if (!(isJanSearch && hasBrand)) {
      if (options.brand && !hasBrand) {
        suspicious.push({
          offer,
          note: `商品名にブランド「${options.brand}」なし`,
        });
      }
      const lower = offer.name.toLocaleLowerCase("en-US");
      for (const marker of OTHER_BRAND_MARKERS) {
        if (!lower.includes(marker.toLocaleLowerCase("en-US"))) continue;
        // 自ブランドの別名は除外（通常 OTHER に含めないが安全側）
        if (options.brand && nameContainsBrand(marker, options.brand)) continue;
        suspicious.push({
          offer,
          note: `他メーカー表記「${marker}」`,
        });
        break;
      }
      const core = corePartNumber(partNumber);
      if (
        /^f\/c/i.test(partNumber.trim()) &&
        core.length > 0 &&
        core.length <= 4 &&
        !/f\s*\/\s*c/i.test(offer.name) &&
        nameContainsPartNumber(offer.name, core)
      ) {
        suspicious.push({
          offer,
          note: `短いコア品番のみ一致（F/Cなし: ${core}）`,
        });
      }
    }

    kept.push(offer);
  }

  return { kept, excluded, suspicious };
}

/** 価格異常を除外する（list_price または候補中央値の PRICE_FLOOR_RATIO 未満） */
function applyPriceFloor(
  offers: AnyOffer[],
  listPrice: number | null,
): {
  kept: AnyOffer[];
  excluded: { offer: AnyOffer; reason: ExcludeReason }[];
} {
  const floorInfo = resolvePriceFloor(
    listPrice,
    offers.map((o) => o.price),
    PRICE_FLOOR_RATIO,
  );
  if (!floorInfo) {
    return { kept: offers, excluded: [] };
  }

  const kept: AnyOffer[] = [];
  const excluded: { offer: AnyOffer; reason: ExcludeReason }[] = [];
  for (const offer of offers) {
    if (offer.price < floorInfo.floor) {
      excluded.push({
        offer,
        reason: {
          type: "price_anomaly",
          price: offer.price,
          floor: floorInfo.floor,
          basis: floorInfo.basis,
        },
      });
    } else {
      kept.push(offer);
    }
  }
  return { kept, excluded };
}

async function searchSource(
  source: "rakuten" | "yahoo",
  part: PartRow,
): Promise<{
  offers: AnyOffer[];
  method: SearchMethod;
  rawCount: number;
  apiCalls: number;
  excluded: { offer: AnyOffer; reason: ExcludeReason }[];
  suspicious: { offer: AnyOffer; note: string }[];
}> {
  const fetchFn = source === "rakuten" ? fetchRakutenOffers : fetchYahooOffers;
  let apiCalls = 0;
  let method: SearchMethod = "none";
  let raw: AnyOffer[] = [];
  let rawCount = 0;

  const excluded: { offer: AnyOffer; reason: ExcludeReason }[] = [];
  const suspicious: { offer: AnyOffer; note: string }[] = [];

  if (part.jan_code) {
    const janResult = await fetchFn(part.jan_code, "jan");
    apiCalls += janResult.pages;
    rawCount += janResult.rawCount;
    // JAN 検索は品番必須にしない（除外語のみ）。JAN 不一致は filter 側で落とす
    const filtered = filterOffers(janResult.offers, part.part_number, {
      requirePartNumber: false,
      expectedJan: part.jan_code,
      excludeMode: "jan",
      brand: part.brand,
    });
    excluded.push(...filtered.excluded);
    suspicious.push(...filtered.suspicious);
    if (filtered.kept.length > 0) {
      return {
        offers: filtered.kept,
        method: "jan",
        rawCount,
        apiCalls,
        excluded,
        suspicious,
      };
    }
  }

  // JAN 無し / JAN 0 件 / JAN ヒットが全除外 → 品番検索
  const kwResult = await fetchFn(part.part_number, "keyword");
  apiCalls += kwResult.pages;
  rawCount += kwResult.rawCount;
  method = "part_number";
  raw = kwResult.offers;

  const filtered = filterOffers(raw, part.part_number, {
    requirePartNumber: true,
    excludeMode: "keyword",
    brand: part.brand,
  });
  excluded.push(...filtered.excluded);
  suspicious.push(...filtered.suspicious);

  return {
    offers: filtered.kept,
    method,
    rawCount,
    apiCalls,
    excluded,
    suspicious,
  };
}

async function main() {
  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  requireEnv("RAKUTEN_APP_ID");
  requireEnv("RAKUTEN_ACCESS_KEY");
  requireEnv("RAKUTEN_AFFILIATE_ID");
  requireEnv("YAHOO_CLIENT_ID");
  requireEnv("VC_SID");
  requireEnv("VC_PID");

  const { dryRun, limit, partFilter, brandFilter } = parseArgs(
    process.argv.slice(2),
  );
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  let query = supabase
    .from("parts")
    .select("id, brand, part_number, name, jan_code, list_price")
    .eq("authenticity", "genuine")
    .order("part_number");

  if (brandFilter) {
    query = query.ilike("brand", brandFilter);
    console.log(`ブランドフィルタ: "${brandFilter}"`);
  }
  if (partFilter) {
    query = query.ilike("part_number", `%${partFilter}%`);
    console.log(`品番フィルタ: "${partFilter}"`);
  }

  let { data: partsData, error: partsError } = await query;
  if (partsError && /jan_code/i.test(partsError.message)) {
    console.warn(
      "警告: parts.jan_code 列がありません。migration 適用前のため JAN なしで続行します。",
    );
    let fallback = supabase
      .from("parts")
      .select("id, brand, part_number, name, list_price")
      .eq("authenticity", "genuine")
      .order("part_number");
    if (brandFilter) {
      fallback = fallback.ilike("brand", brandFilter);
    }
    if (partFilter) {
      fallback = fallback.ilike("part_number", `%${partFilter}%`);
    }
    const retry = await fallback;
    partsData = (retry.data ?? []).map((row) => ({
      ...row,
      jan_code: null,
    }));
    partsError = retry.error;
  }
  if (partsError) {
    console.error("parts の取得に失敗しました:", partsError.message);
    process.exit(1);
  }

  let parts = (partsData ?? []) as PartRow[];

  // DB に JAN が無い場合はローカル seed CSV で補完（主に dry-run / migration 前）
  const missingJan = parts.filter((p) => !p.jan_code).length;
  if (missingJan > 0) {
    const fromCsv = loadJanFromSeedCsv();
    let filled = 0;
    parts = parts.map((p) => {
      if (p.jan_code) return p;
      const jan = fromCsv.get(p.part_number) ?? null;
      if (jan) filled += 1;
      return { ...p, jan_code: jan };
    });
    if (filled > 0) {
      console.log(
        `JAN補完: seed CSV から ${filled} 件（DB未設定 ${missingJan} 件中）`,
      );
    }
  }

  if (limit != null) {
    parts = parts.slice(0, limit);
  }

  if (parts.length === 0) {
    console.log("処理対象の部品がありません。");
    return;
  }

  console.log(
    `処理対象: ${parts.length} 部品` +
      (dryRun ? "（dry-run: DB 書き込みなし）" : "") +
      "\n",
  );

  const allStats: PartSyncStats[] = [];
  let totalRakuten = 0;
  let totalYahoo = 0;
  let successCount = 0;
  let errorCount = 0;
  let totalApiCalls = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const stats: PartSyncStats = {
      partNumber: part.part_number,
      janCode: part.jan_code,
      method: "none",
      rakutenRaw: 0,
      yahooRaw: 0,
      rakutenKept: 0,
      yahooKept: 0,
      excluded: [],
      suspicious: [],
      apiCalls: 0,
    };

    try {
      let rakutenFailed = false;
      let yahooFailed = false;
      let rakutenOffers: AnyOffer[] = [];
      let yahooOffers: AnyOffer[] = [];
      let rakutenMethod: SearchMethod = "none";
      let yahooMethod: SearchMethod = "none";

      try {
        const r = await searchSource("rakuten", part);
        rakutenOffers = r.offers;
        rakutenMethod = r.method;
        stats.rakutenRaw = r.rawCount;
        stats.apiCalls += r.apiCalls;
        for (const ex of r.excluded) {
          stats.excluded.push({
            source: "rakuten",
            name: ex.offer.name,
            reason: formatExcludeReason(ex.reason),
          });
        }
        for (const s of r.suspicious) {
          stats.suspicious.push({
            source: "rakuten",
            name: s.offer.name,
            note: s.note,
          });
        }
      } catch (err) {
        rakutenFailed = true;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`${part.part_number}: 楽天エラー — ${msg}`);
      }

      await sleep(BETWEEN_API_GAP_MS);

      try {
        const y = await searchSource("yahoo", part);
        yahooOffers = y.offers;
        yahooMethod = y.method;
        stats.yahooRaw = y.rawCount;
        stats.apiCalls += y.apiCalls;
        for (const ex of y.excluded) {
          stats.excluded.push({
            source: "yahoo",
            name: ex.offer.name,
            reason: formatExcludeReason(ex.reason),
          });
        }
        for (const s of y.suspicious) {
          stats.suspicious.push({
            source: "yahoo",
            name: s.offer.name,
            note: s.note,
          });
        }
      } catch (err) {
        yahooFailed = true;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`${part.part_number}: Yahooエラー — ${msg}`);
      }

      // 採用メソッド: どちらかが jan なら jan、それ以外は part_number
      if (rakutenMethod === "jan" || yahooMethod === "jan") {
        stats.method = "jan";
      } else if (
        rakutenMethod === "part_number" ||
        yahooMethod === "part_number"
      ) {
        stats.method = "part_number";
      }

      // 価格異常チェック（両ソース合算の候補に対して）
      const beforePrice = [...rakutenOffers, ...yahooOffers];
      const priced = applyPriceFloor(beforePrice, part.list_price ?? null);
      for (const ex of priced.excluded) {
        stats.excluded.push({
          source: ex.offer.source,
          name: ex.offer.name,
          reason: formatExcludeReason(ex.reason),
        });
        console.log(
          `  価格異常: [${ex.offer.source}] ¥${ex.offer.price} ${ex.offer.name.slice(0, 60)}`,
        );
      }
      const pricedKeys = new Set(
        priced.kept.map((o) => `${o.source}::${o.item_code}`),
      );
      rakutenOffers = rakutenOffers.filter((o) =>
        pricedKeys.has(`${o.source}::${o.item_code}`),
      );
      yahooOffers = yahooOffers.filter((o) =>
        pricedKeys.has(`${o.source}::${o.item_code}`),
      );

      stats.rakutenKept = rakutenOffers.length;
      stats.yahooKept = yahooOffers.length;
      totalApiCalls += stats.apiCalls;

      const fetchedAt = new Date().toISOString();
      const rows: OfferRow[] = [
        ...rakutenOffers.map((o) => ({
          part_id: part.id,
          source: o.source,
          item_code: o.item_code,
          name: o.name,
          brand: o.brand,
          price: o.price,
          url: o.url,
          image_url: o.image_url,
          review_count: o.review_count,
          review_rate: o.review_rate,
          is_shipping_free: o.is_shipping_free,
          fetched_at: fetchedAt,
        })),
        ...yahooOffers.map((o) => ({
          part_id: part.id,
          source: o.source,
          item_code: o.item_code,
          name: o.name,
          brand: o.brand,
          price: o.price,
          url: o.url,
          image_url: o.image_url,
          review_count: o.review_count,
          review_rate: o.review_rate,
          is_shipping_free: o.is_shipping_free,
          fetched_at: fetchedAt,
        })),
      ];

      const keptKeys = new Set(rows.map((r) => `${r.source}::${r.item_code}`));

      if (!dryRun) {
        if (rows.length > 0) {
          const { error: upsertError } = await supabase
            .from("part_offers")
            .upsert(rows, { onConflict: "part_id,source,item_code" });
          if (upsertError) {
            throw new Error(`upsert失敗: ${upsertError.message}`);
          }
        }

        // 今回取得できなかった既存行を削除
        const { data: existing, error: existingError } = await supabase
          .from("part_offers")
          .select("id, source, item_code")
          .eq("part_id", part.id);
        if (existingError) {
          throw new Error(`既存offers取得失敗: ${existingError.message}`);
        }

        const staleIds = (existing ?? [])
          .filter((row) => !keptKeys.has(`${row.source}::${row.item_code}`))
          .map((row) => row.id);

        if (staleIds.length > 0) {
          const { error: deleteError } = await supabase
            .from("part_offers")
            .delete()
            .in("id", staleIds);
          if (deleteError) {
            throw new Error(`旧offers削除失敗: ${deleteError.message}`);
          }
          console.log(
            `${part.part_number}: 取得漏れの既存 ${staleIds.length} 件を削除`,
          );
        }
      }

      if (rakutenFailed && yahooFailed) {
        errorCount += 1;
      } else {
        successCount += 1;
        totalRakuten += rakutenOffers.length;
        totalYahoo += yahooOffers.length;
      }

      const excludeSummary =
        stats.excluded.length > 0
          ? ` / 除外${stats.excluded.length}`
          : "";
      console.log(
        `${part.part_number}` +
          (part.jan_code ? ` JAN=${part.jan_code}` : " JANなし") +
          `: method=${stats.method}` +
          ` 楽天 raw${stats.rakutenRaw}→${stats.rakutenKept}` +
          ` Yahoo raw${stats.yahooRaw}→${stats.yahooKept}` +
          excludeSummary +
          ` API=${stats.apiCalls}`,
      );

      if (dryRun && stats.excluded.length > 0) {
        const reasonCounts = new Map<string, number>();
        for (const ex of stats.excluded) {
          reasonCounts.set(ex.reason, (reasonCounts.get(ex.reason) ?? 0) + 1);
        }
        for (const [reason, count] of reasonCounts) {
          console.log(`  除外: ${reason} × ${count}`);
        }
      }
    } catch (err) {
      errorCount += 1;
      const message = err instanceof Error ? err.message : String(err);
      console.error(`${part.part_number}: エラー — ${message}`);
    }

    allStats.push(stats);

    if (i < parts.length - 1) {
      await sleep(PART_GAP_MS);
    }
  }

  console.log("\n--- サマリー ---");
  console.log(`成功: ${successCount} / 失敗: ${errorCount}`);
  console.log(`合計オファー: 楽天 ${totalRakuten} / Yahoo ${totalYahoo}`);
  console.log(`API呼び出し: ${totalApiCalls} 回`);

  const byMethod = { jan: 0, part_number: 0, none: 0 };
  for (const s of allStats) byMethod[s.method] += 1;
  console.log(
    `検索方法: JAN ${byMethod.jan} / 品番 ${byMethod.part_number} / なし ${byMethod.none}`,
  );

  const reasonTotals = new Map<string, number>();
  for (const s of allStats) {
    for (const ex of s.excluded) {
      // 理由をざっくりカテゴリ化（中古/本体/対応/価格異常 等）
      let key = ex.reason;
      const kw = ex.reason.match(/^除外語「(.+)」$/);
      if (kw) key = `除外語「${kw[1]}」`;
      else if (ex.reason.startsWith("価格異常")) key = "価格異常";
      else if (ex.reason.includes("ブランド名")) key = "ブランド名なし";
      else if (ex.reason.includes("品番")) key = "品番不一致";
      reasonTotals.set(key, (reasonTotals.get(key) ?? 0) + 1);
    }
  }
  if (reasonTotals.size > 0) {
    console.log("\n除外理由の合計:");
    for (const [reason, count] of [...reasonTotals.entries()].sort(
      (a, b) => b[1] - a[1],
    )) {
      console.log(`  ${reason}: ${count}`);
    }
  }

  const zeroOffer = allStats.filter(
    (s) => s.rakutenKept + s.yahooKept === 0,
  );
  console.log(`\n採用0件の部品: ${zeroOffer.length} 件`);
  for (const s of zeroOffer) {
    console.log(
      `  - ${s.partNumber}` +
        (s.janCode ? ` JAN=${s.janCode}` : "") +
        ` method=${s.method} raw楽天${s.rakutenRaw}/Yahoo${s.yahooRaw} 除外${s.excluded.length}`,
    );
  }

  const suspiciousAll = allStats.flatMap((s) =>
    s.suspicious.map((x) => ({ part: s.partNumber, ...x })),
  );
  if (suspiciousAll.length > 0) {
    console.log("\n--- 誤マッチ疑い ---");
    for (const s of suspiciousAll.slice(0, 50)) {
      console.log(
        `- [${s.part}] ${s.source}: ${s.note} / ${s.name.slice(0, 80)}`,
      );
    }
    if (suspiciousAll.length > 50) {
      console.log(`  …他 ${suspiciousAll.length - 50} 件`);
    }
  } else {
    console.log("\n誤マッチ疑い: なし");
  }

  // 全件実行の概算（この実行が limit 付きの場合）
  if (limit != null && partsData && partsData.length > limit) {
    const avgCalls = totalApiCalls / Math.max(parts.length, 1);
    const fullParts = partsData.length;
    const estCalls = Math.round(avgCalls * fullParts);
    const avgSec =
      (PART_GAP_MS + BETWEEN_API_GAP_MS + 2300) / 1000; // ページ待ち概算
    const estMin = ((avgSec * fullParts) / 60).toFixed(1);
    console.log(
      `\n全件(${fullParts})想定: API約 ${estCalls} 回 / 所要約 ${estMin} 分` +
        `（今回平均 ${avgCalls.toFixed(1)} call/部品）`,
    );
  }
}

main().catch((err) => {
  console.error("予期しないエラー:", err);
  process.exit(1);
});
