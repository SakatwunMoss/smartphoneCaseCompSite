// categories / devices / device_aliases / parts / device_parts / part_offers を
// 正規化した catalog.json と、型番検索用の search-index.json に静的出力する。
//
// catalog 構造（重複排除）:
//   - parts: 部品本体 + offers（上位 N 件）のみ
//   - devices: 本体 + aliases + part_links（part_id / role / 適合メタのみ）
//   - src/lib/catalog.ts が読み込み時にページ用のネスト構造へ組み立てる
//
// 実行方法:
//   npm run export:catalog
//
// 環境変数:
//   SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY
//   CATALOG_OFFERS_PER_PART（既定 10）

import { createClient } from "@supabase/supabase-js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";

function loadEnvLocal() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;

  const content = readFileSync(envPath, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;

    const key = trimmed.slice(0, eq).trim();
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvLocal();

const SUPABASE_URL =
  process.env.SUPABASE_URL?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

const CATALOG_PATH = resolve(process.cwd(), "src/data/catalog.json");
const SEARCH_INDEX_PATH = resolve(process.cwd(), "src/data/search-index.json");
const PAGE_SIZE = 1000;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error(
    "環境変数 SUPABASE_URL（または NEXT_PUBLIC_SUPABASE_URL）と、" +
      "SUPABASE_SERVICE_ROLE_KEY（または NEXT_PUBLIC_SUPABASE_ANON_KEY）が必要です",
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function fetchAll(table, orderColumns = []) {
  const rows = [];
  let from = 0;

  for (;;) {
    const to = from + PAGE_SIZE - 1;
    let query = supabase.from(table).select("*").range(from, to);
    for (const col of orderColumns) {
      query = query.order(col.column, {
        ascending: col.ascending !== false,
      });
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`${table} fetch failed: ${error.message}`);
    }

    const batch = data ?? [];
    rows.push(...batch);

    if (batch.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }

  return rows;
}

function byPriceAsc(a, b) {
  return a.price - b.price || String(a.name).localeCompare(String(b.name), "ja");
}

const CATALOG_OFFERS_PER_PART = Number(
  process.env.CATALOG_OFFERS_PER_PART || 10,
);

function topOffersForPart(offers) {
  return (offers ?? [])
    .slice()
    .sort(byPriceAsc)
    .slice(0, CATALOG_OFFERS_PER_PART)
    .map((o) => ({
      id: o.id,
      part_id: o.part_id,
      source: o.source,
      item_code: o.item_code,
      name: o.name,
      brand: o.brand ?? null,
      price: o.price,
      url: o.url,
      image_url: o.image_url ?? null,
      review_count: o.review_count ?? null,
      review_rate: o.review_rate ?? null,
      is_shipping_free: o.is_shipping_free ?? null,
      fetched_at: o.fetched_at,
    }));
}

function bySortThenName(a, b) {
  return (
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    String(a.name ?? "").localeCompare(String(b.name ?? ""), "ja")
  );
}

async function main() {
  console.log("Exporting catalog →", CATALOG_PATH);
  console.log("Exporting search-index →", SEARCH_INDEX_PATH);

  const [
    categories,
    devices,
    aliases,
    parts,
    deviceParts,
    offers,
    typeNumbers,
    successors,
  ] = await Promise.all([
    fetchAll("categories", [{ column: "sort_order", ascending: true }]),
    fetchAll("devices", [{ column: "brand", ascending: true }]),
    fetchAll("device_aliases"),
    fetchAll("parts", [{ column: "brand", ascending: true }]),
    fetchAll("device_parts", [{ column: "sort_order", ascending: true }]),
    fetchAll("part_offers", [{ column: "price", ascending: true }]),
    fetchAll("device_type_numbers").catch(() => []),
    fetchAll("part_successors").catch(() => []),
  ]);

  const categoryById = new Map(categories.map((c) => [c.id, c]));

  const aliasesByDevice = new Map();
  for (const alias of aliases) {
    const list = aliasesByDevice.get(alias.device_id) ?? [];
    list.push({
      id: alias.id,
      alias: alias.alias,
      normalized_alias: alias.normalized_alias,
      alias_type: alias.alias_type,
    });
    aliasesByDevice.set(alias.device_id, list);
  }

  const typeNumbersByDevice = new Map();
  for (const row of typeNumbers) {
    const list = typeNumbersByDevice.get(row.device_id) ?? [];
    if (!list.includes(row.type_number)) list.push(row.type_number);
    typeNumbersByDevice.set(row.device_id, list);
  }

  const offersByPart = new Map();
  for (const offer of offers) {
    const list = offersByPart.get(offer.part_id) ?? [];
    list.push(offer);
    offersByPart.set(offer.part_id, list);
  }

  const linksByDevice = new Map();
  for (const link of deviceParts) {
    const list = linksByDevice.get(link.device_id) ?? [];
    list.push(link);
    linksByDevice.set(link.device_id, list);
  }

  // データが1件以上あるカテゴリだけ公開用に載せる
  const usedCategoryIds = new Set([
    ...devices.map((d) => d.category_id),
    ...parts.map((p) => p.category_id),
  ]);
  const catalogCategories = categories
    .filter((c) => usedCategoryIds.has(c.id))
    .map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      sort_order: c.sort_order,
    }));

  const catalogParts = parts.map((part) => {
    const category = categoryById.get(part.category_id);
    return {
      id: part.id,
      category_id: part.category_id,
      brand: part.brand,
      part_number: part.part_number,
      normalized_part_number: part.normalized_part_number,
      slug: part.slug,
      name: part.name,
      part_type: part.part_type,
      authenticity: part.authenticity,
      replacement_interval_text: part.replacement_interval_text,
      replacement_interval_months: part.replacement_interval_months,
      list_price: part.list_price ?? null,
      is_discontinued: Boolean(part.is_discontinued),
      interchange_group: part.interchange_group ?? null,
      jan_code: part.jan_code ?? null,
      official_url: part.official_url,
      image_url: part.image_url,
      created_at: part.created_at,
      updated_at: part.updated_at,
      category: category
        ? { id: category.id, slug: category.slug, name: category.name }
        : null,
      offers: topOffersForPart(offersByPart.get(part.id)),
    };
  });

  const catalogDevices = devices.map((device) => {
    const category = categoryById.get(device.category_id);
    const partLinks = (linksByDevice.get(device.id) ?? [])
      .map((link) => ({
        part_id: link.part_id,
        role: link.role,
        source_url: link.source_url,
        verified: link.verified,
        verified_at: link.verified_at ?? null,
        note: link.note,
        sort_order: link.sort_order,
      }))
      .sort(bySortThenName);

    return {
      id: device.id,
      category_id: device.category_id,
      brand: device.brand,
      model_number: device.model_number,
      normalized_model_number: device.normalized_model_number,
      slug: device.slug,
      name: device.name,
      series: device.series ?? null,
      release_year: device.release_year,
      image_url: device.image_url,
      official_url: device.official_url,
      description: device.description,
      is_new_model: Boolean(device.is_new_model),
      has_variants: Boolean(device.has_variants),
      type_numbers: (typeNumbersByDevice.get(device.id) ?? []).slice().sort(),
      created_at: device.created_at,
      updated_at: device.updated_at,
      category: category
        ? { id: category.id, slug: category.slug, name: category.name }
        : null,
      aliases: aliasesByDevice.get(device.id) ?? [],
      part_links: partLinks,
    };
  });

  const generatedAt = new Date().toISOString();

  const catalog = {
    generated_at: generatedAt,
    count: {
      categories: catalogCategories.length,
      devices: devices.length,
      parts: parts.length,
      device_parts: deviceParts.length,
      part_offers: offers.length,
    },
    categories: catalogCategories,
    devices: catalogDevices,
    parts: catalogParts,
  };

  const aliasToDeviceId = {};
  for (const alias of aliases) {
    aliasToDeviceId[alias.normalized_alias] = alias.device_id;
  }
  for (const device of devices) {
    if (!(device.normalized_model_number in aliasToDeviceId)) {
      aliasToDeviceId[device.normalized_model_number] = device.id;
    }
  }

  const partNumberToPartId = {};
  for (const part of parts) {
    partNumberToPartId[part.normalized_part_number] = part.id;
  }

  const typeNumberToDeviceIds = {};
  for (const row of typeNumbers) {
    const key = String(row.type_number).trim();
    if (!key) continue;
    const list = typeNumberToDeviceIds[key] ?? [];
    if (!list.includes(row.device_id)) list.push(row.device_id);
    typeNumberToDeviceIds[key] = list;
  }

  const successorPartNumberToPartIds = {};
  for (const row of successors) {
    const key = String(row.old_part_number || "")
      .normalize("NFKC")
      .toLocaleLowerCase("en-US")
      .replace(/[\s\-_・･·]+/g, "");
    if (!key) continue;
    const list = successorPartNumberToPartIds[key] ?? [];
    if (!list.includes(row.successor_part_id)) list.push(row.successor_part_id);
    successorPartNumberToPartIds[key] = list;
  }

  const searchIndex = {
    generated_at: generatedAt,
    alias_to_device_id: aliasToDeviceId,
    part_number_to_part_id: partNumberToPartId,
    type_number_to_device_ids: typeNumberToDeviceIds,
    successor_part_number_to_part_ids: successorPartNumberToPartIds,
  };

  mkdirSync(dirname(CATALOG_PATH), { recursive: true });
  // minify（pretty-print しない）
  writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog)}\n`, "utf-8");
  writeFileSync(
    SEARCH_INDEX_PATH,
    `${JSON.stringify(searchIndex)}\n`,
    "utf-8",
  );

  const catalogBytes = Buffer.byteLength(JSON.stringify(catalog), "utf-8");
  console.log(
    `Wrote catalog: categories=${catalog.count.categories}, devices=${catalog.count.devices}, parts=${catalog.count.parts}, device_parts=${catalog.count.device_parts}, part_offers=${catalog.count.part_offers}`,
  );
  console.log(
    `catalog.json size: ${(catalogBytes / (1024 * 1024)).toFixed(2)} MB`,
  );
  console.log(
    `Wrote search-index: aliases=${Object.keys(aliasToDeviceId).length}, part_numbers=${Object.keys(partNumberToPartId).length}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
