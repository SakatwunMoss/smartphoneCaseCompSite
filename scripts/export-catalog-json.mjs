// categories / devices / device_aliases / parts / device_parts / part_offers を
// ネストした catalog.json と、型番検索用の search-index.json に静的出力する。
//
// 実行方法:
//   npm run export:catalog
//   node scripts/export-catalog-json.mjs
//
// 環境変数:
//   SUPABASE_URL               Supabaseプロジェクトの URL
//                              （未設定時は NEXT_PUBLIC_SUPABASE_URL を利用）
//   SUPABASE_SERVICE_ROLE_KEY  全件取得用（未設定時は NEXT_PUBLIC_SUPABASE_ANON_KEY）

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

/** catalog / 画面に出すオファー件数（DB には全件ある） */
const CATALOG_OFFERS_PER_PART = Number(
  process.env.CATALOG_OFFERS_PER_PART || 10,
);

function topOffersForPart(offers) {
  return (offers ?? []).slice().sort(byPriceAsc).slice(0, CATALOG_OFFERS_PER_PART);
}

function bySortThenName(a, b) {
  return (
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    String(a.name).localeCompare(String(b.name), "ja")
  );
}

async function main() {
  console.log("Exporting catalog →", CATALOG_PATH);
  console.log("Exporting search-index →", SEARCH_INDEX_PATH);

  const [categories, devices, aliases, parts, deviceParts, offers] =
    await Promise.all([
      fetchAll("categories", [{ column: "sort_order", ascending: true }]),
      fetchAll("devices", [{ column: "brand", ascending: true }]),
      fetchAll("device_aliases"),
      fetchAll("parts", [{ column: "brand", ascending: true }]),
      fetchAll("device_parts", [{ column: "sort_order", ascending: true }]),
      fetchAll("part_offers", [{ column: "price", ascending: true }]),
    ]);

  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const partById = new Map(parts.map((p) => [p.id, p]));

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

  const offersByPart = new Map();
  for (const offer of offers) {
    const list = offersByPart.get(offer.part_id) ?? [];
    list.push(offer);
    offersByPart.set(offer.part_id, list);
  }

  const devicePartsByDevice = new Map();
  const devicePartsByPart = new Map();
  for (const link of deviceParts) {
    const byDevice = devicePartsByDevice.get(link.device_id) ?? [];
    byDevice.push(link);
    devicePartsByDevice.set(link.device_id, byDevice);

    const byPart = devicePartsByPart.get(link.part_id) ?? [];
    byPart.push(link);
    devicePartsByPart.set(link.part_id, byPart);
  }

  const nestedDevices = devices.map((device) => {
    const category = categoryById.get(device.category_id);
    const linkedParts = (devicePartsByDevice.get(device.id) ?? [])
      .map((link) => {
        const part = partById.get(link.part_id);
        if (!part) return null;
        const partOffers = topOffersForPart(offersByPart.get(part.id));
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
          role: link.role,
          source_url: link.source_url,
          verified: link.verified,
          verified_at: link.verified_at ?? null,
          note: link.note,
          sort_order: link.sort_order,
          offers: partOffers,
        };
      })
      .filter(Boolean)
      .sort(bySortThenName);

    return {
      id: device.id,
      category_id: device.category_id,
      brand: device.brand,
      model_number: device.model_number,
      normalized_model_number: device.normalized_model_number,
      slug: device.slug,
      name: device.name,
      release_year: device.release_year,
      image_url: device.image_url,
      official_url: device.official_url,
      description: device.description,
      is_new_model: Boolean(device.is_new_model),
      created_at: device.created_at,
      updated_at: device.updated_at,
      category: category
        ? { id: category.id, slug: category.slug, name: category.name }
        : null,
      aliases: aliasesByDevice.get(device.id) ?? [],
      parts: linkedParts,
    };
  });

  const nestedParts = parts.map((part) => {
    const category = categoryById.get(part.category_id);
    const linkedDevices = (devicePartsByPart.get(part.id) ?? [])
      .map((link) => {
        const device = deviceById.get(link.device_id);
        if (!device) return null;
        return {
          id: device.id,
          slug: device.slug,
          brand: device.brand,
          model_number: device.model_number,
          name: device.name,
          category_id: device.category_id,
          is_new_model: Boolean(device.is_new_model),
          role: link.role,
          source_url: link.source_url,
          verified: link.verified,
          verified_at: link.verified_at ?? null,
          note: link.note,
          sort_order: link.sort_order,
        };
      })
      .filter(Boolean)
      .sort((a, b) =>
        a.brand.localeCompare(b.brand, "ja") ||
        a.model_number.localeCompare(b.model_number, "ja"),
      );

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
      devices: linkedDevices,
      offers: topOffersForPart(offersByPart.get(part.id)),
    };
  });

  const catalogCategories = categories.map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    sort_order: c.sort_order,
  }));

  const generatedAt = new Date().toISOString();

  const catalog = {
    generated_at: generatedAt,
    count: {
      categories: categories.length,
      devices: devices.length,
      parts: parts.length,
      device_parts: deviceParts.length,
      part_offers: offers.length,
    },
    categories: catalogCategories,
    devices: nestedDevices,
    parts: nestedParts,
  };

  const aliasToDeviceId = {};
  for (const alias of aliases) {
    aliasToDeviceId[alias.normalized_alias] = alias.device_id;
  }
  // devices.model_number 自体も索引に含める（alias 未登録の保険）
  for (const device of devices) {
    if (!(device.normalized_model_number in aliasToDeviceId)) {
      aliasToDeviceId[device.normalized_model_number] = device.id;
    }
  }

  const partNumberToPartId = {};
  for (const part of parts) {
    partNumberToPartId[part.normalized_part_number] = part.id;
  }

  const searchIndex = {
    generated_at: generatedAt,
    alias_to_device_id: aliasToDeviceId,
    part_number_to_part_id: partNumberToPartId,
  };

  mkdirSync(dirname(CATALOG_PATH), { recursive: true });
  writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`, "utf-8");
  writeFileSync(
    SEARCH_INDEX_PATH,
    `${JSON.stringify(searchIndex, null, 2)}\n`,
    "utf-8",
  );

  console.log(
    `Wrote catalog: categories=${catalog.count.categories}, devices=${catalog.count.devices}, parts=${catalog.count.parts}, device_parts=${catalog.count.device_parts}, part_offers=${catalog.count.part_offers}`,
  );
  console.log(
    `Wrote search-index: aliases=${Object.keys(aliasToDeviceId).length}, part_numbers=${Object.keys(partNumberToPartId).length}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
