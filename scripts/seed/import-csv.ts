/**
 * data/seed/*.csv を読み、検証してから Supabase に upsert する。
 *
 * 使い方:
 *   npm run seed:import:dry          # 差分・エラーのみ（書き込まない）
 *   npm run seed:import              # 本番 upsert
 *   npm run seed:import -- --prune   # CSV に無い devices/parts/aliases/device_parts を削除
 *   npm run seed:import:dry -- --prune
 *
 * 前提:
 *   - categories は CSV で使われている slug だけ upsert（空カテゴリは --prune で削除可）
 *   - normalized_* と slug は CSV に不要（自動生成）
 *   - devices.model_number は device_aliases(alias_type=model_number) に自動登録
 *   - part_offers は同期側管理のため --prune 対象外
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import Papa from "papaparse";

import {
  buildModelSlug,
  buildPartSlug,
  normalizeModelNumber,
  normalizePartNumber,
} from "../../src/lib/normalize-model-number";

const SEED_DIR = resolve(process.cwd(), "data/seed");
const DRY_RUN = process.argv.includes("--dry-run");
const PRUNE = process.argv.includes("--prune");

const ALIAS_TYPES = new Set([
  "model_number",
  "color_variant",
  "variant",
  "retailer_sku",
  "other",
]);
const PART_TYPES = new Set([
  "outer_blade",
  "inner_blade",
  "blade_set",
  "brush_head",
  "nozzle",
  "other",
]);
const AUTHENTICITIES = new Set(["genuine", "oem_compatible", "third_party"]);
const ROLES = PART_TYPES;

const INITIAL_CATEGORIES = [
  { slug: "shaver", name: "シェーバー替刃", sort_order: 1 },
  { slug: "toothbrush", name: "電動歯ブラシ替えブラシ", sort_order: 2 },
] as const;

type CsvRow = Record<string, string>;

type DeviceRow = {
  category_slug: string;
  brand: string;
  model_number: string;
  name: string;
  series: string | null;
  release_year: number | null;
  image_url: string | null;
  official_url: string | null;
  description: string | null;
  is_new_model: boolean;
  has_variants: boolean;
};


type AliasRow = {
  device_brand: string;
  device_model_number: string;
  alias: string;
  alias_type: string;
};

type PartRow = {
  category_slug: string;
  brand: string;
  part_number: string;
  name: string;
  part_type: string;
  authenticity: string;
  replacement_interval_text: string | null;
  replacement_interval_months: number | null;
  list_price: number | null;
  is_discontinued: boolean;
  interchange_group: string | null;
  jan_code: string | null;
  official_url: string | null;
  image_url: string | null;
};

type DevicePartRow = {
  device_brand: string;
  device_model_number: string;
  part_brand: string;
  part_number: string;
  role: string;
  source_url: string;
  verified: boolean;
  verified_at: string | null;
  note: string | null;
  sort_order: number;
};

type ValidationError = {
  file: string;
  row: number;
  message: string;
};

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

function emptyToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

function parseOptionalInt(value: string | undefined): number | null {
  const trimmed = emptyToNull(value);
  if (trimmed == null) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function parseBool(value: string | undefined, fallback = false): boolean {
  const trimmed = (value ?? "").trim().toLowerCase();
  if (!trimmed) return fallback;
  if (["1", "true", "yes", "y"].includes(trimmed)) return true;
  if (["0", "false", "no", "n"].includes(trimmed)) return false;
  return fallback;
}

function readCsv(fileName: string): CsvRow[] {
  const path = resolve(SEED_DIR, fileName);
  if (!existsSync(path)) {
    throw new Error(`CSV が見つかりません: ${path}`);
  }
  const text = readFileSync(path, "utf-8");
  const parsed = Papa.parse<CsvRow>(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    throw new Error(
      `${fileName} の CSV パースエラー: ${first.message} (row ${first.row})`,
    );
  }
  return parsed.data;
}

function deviceKey(brand: string, modelNumber: string): string {
  return `${brand}::${modelNumber}`;
}

function partKey(brand: string, partNumber: string): string {
  return `${brand}::${partNumber}`;
}

function validateAndNormalize(raw: {
  devices: CsvRow[];
  aliases: CsvRow[];
  parts: CsvRow[];
  deviceParts: CsvRow[];
}): {
  devices: DeviceRow[];
  aliases: AliasRow[];
  parts: PartRow[];
  deviceParts: DevicePartRow[];
  errors: ValidationError[];
} {
  const errors: ValidationError[] = [];
  const devices: DeviceRow[] = [];
  const aliases: AliasRow[] = [];
  const parts: PartRow[] = [];
  const deviceParts: DevicePartRow[] = [];

  const deviceKeys = new Set<string>();
  const partKeys = new Set<string>();
  const normalizedAliasSeen = new Map<string, string>();

  raw.devices.forEach((row, index) => {
    const rowNum = index + 2;
    const category_slug = row.category_slug?.trim() ?? "";
    const brand = row.brand?.trim() ?? "";
    const model_number = row.model_number?.trim() ?? "";
    const name = row.name?.trim() ?? "";

    if (!category_slug || !brand || !model_number || !name) {
      errors.push({
        file: "devices.csv",
        row: rowNum,
        message:
          "category_slug / brand / model_number / name は必須です",
      });
      return;
    }
    if (!INITIAL_CATEGORIES.some((c) => c.slug === category_slug)) {
      errors.push({
        file: "devices.csv",
        row: rowNum,
        message: `未知の category_slug: ${category_slug}`,
      });
    }
    const key = deviceKey(brand, model_number);
    if (deviceKeys.has(key)) {
      errors.push({
        file: "devices.csv",
        row: rowNum,
        message: `devices 内で (brand, model_number) が重複: ${key}`,
      });
    }
    deviceKeys.add(key);

    const normalized = normalizeModelNumber(model_number);
    const existing = normalizedAliasSeen.get(normalized);
    if (existing) {
      errors.push({
        file: "devices.csv",
        row: rowNum,
        message: `正規化後の型番が重複: ${normalized}（既出: ${existing}）`,
      });
    } else {
      normalizedAliasSeen.set(normalized, `${brand} ${model_number}`);
    }

    devices.push({
      category_slug,
      brand,
      model_number,
      name,
      series: emptyToNull(row.series),
      release_year: parseOptionalInt(row.release_year),
      image_url: emptyToNull(row.image_url),
      official_url: emptyToNull(row.official_url),
      description: emptyToNull(row.description),
      is_new_model: parseBool(row.is_new_model, false),
      has_variants: parseBool(row.has_variants, false),
    });
  });

  raw.parts.forEach((row, index) => {
    const rowNum = index + 2;
    const category_slug = row.category_slug?.trim() ?? "";
    const brand = row.brand?.trim() ?? "";
    const part_number = row.part_number?.trim() ?? "";
    const name = row.name?.trim() ?? "";
    const part_type = row.part_type?.trim() ?? "";
    const authenticity = (row.authenticity?.trim() || "genuine") as string;

    if (!category_slug || !brand || !part_number || !name || !part_type) {
      errors.push({
        file: "parts.csv",
        row: rowNum,
        message:
          "category_slug / brand / part_number / name / part_type は必須です",
      });
      return;
    }
    if (!PART_TYPES.has(part_type)) {
      errors.push({
        file: "parts.csv",
        row: rowNum,
        message: `不正な part_type: ${part_type}`,
      });
    }
    if (!AUTHENTICITIES.has(authenticity)) {
      errors.push({
        file: "parts.csv",
        row: rowNum,
        message: `不正な authenticity: ${authenticity}`,
      });
    }
    if (!INITIAL_CATEGORIES.some((c) => c.slug === category_slug)) {
      errors.push({
        file: "parts.csv",
        row: rowNum,
        message: `未知の category_slug: ${category_slug}`,
      });
    }
    const key = partKey(brand, part_number);
    if (partKeys.has(key)) {
      errors.push({
        file: "parts.csv",
        row: rowNum,
        message: `parts 内で (brand, part_number) が重複: ${key}`,
      });
    }
    partKeys.add(key);

    const jan_code = emptyToNull(row.jan_code);
    if (jan_code && !/^\d{13}$/.test(jan_code)) {
      errors.push({
        file: "parts.csv",
        row: rowNum,
        message: `jan_code は13桁数字である必要があります: ${jan_code}`,
      });
    }

    parts.push({
      category_slug,
      brand,
      part_number,
      name,
      part_type,
      authenticity,
      replacement_interval_text: emptyToNull(row.replacement_interval_text),
      replacement_interval_months: parseOptionalInt(
        row.replacement_interval_months,
      ),
      list_price: parseOptionalInt(row.list_price),
      is_discontinued: parseBool(row.is_discontinued, false),
      interchange_group: emptyToNull(row.interchange_group),
      jan_code,
      official_url: emptyToNull(row.official_url),
      image_url: emptyToNull(row.image_url),
    });
  });

  raw.aliases.forEach((row, index) => {
    const rowNum = index + 2;
    const device_brand = row.device_brand?.trim() ?? "";
    const device_model_number = row.device_model_number?.trim() ?? "";
    const alias = row.alias?.trim() ?? "";
    const alias_type = row.alias_type?.trim() ?? "";

    if (!device_brand || !device_model_number || !alias || !alias_type) {
      errors.push({
        file: "device_aliases.csv",
        row: rowNum,
        message:
          "device_brand / device_model_number / alias / alias_type は必須です",
      });
      return;
    }
    if (!ALIAS_TYPES.has(alias_type)) {
      errors.push({
        file: "device_aliases.csv",
        row: rowNum,
        message: `不正な alias_type: ${alias_type}`,
      });
    }
    const dKey = deviceKey(device_brand, device_model_number);
    if (!deviceKeys.has(dKey)) {
      errors.push({
        file: "device_aliases.csv",
        row: rowNum,
        message: `参照先 device が devices.csv にありません: ${dKey}`,
      });
    }
    const normalized = normalizeModelNumber(alias);
    const existing = normalizedAliasSeen.get(normalized);
    if (existing) {
      errors.push({
        file: "device_aliases.csv",
        row: rowNum,
        message: `正規化後の alias が重複: ${normalized}（既出: ${existing}）`,
      });
    } else {
      normalizedAliasSeen.set(normalized, alias);
    }

    aliases.push({
      device_brand,
      device_model_number,
      alias,
      alias_type,
    });
  });

  raw.deviceParts.forEach((row, index) => {
    const rowNum = index + 2;
    const device_brand = row.device_brand?.trim() ?? "";
    const device_model_number = row.device_model_number?.trim() ?? "";
    const part_brand = row.part_brand?.trim() ?? "";
    const part_number = row.part_number?.trim() ?? "";
    const role = row.role?.trim() ?? "";
    const source_url = row.source_url?.trim() ?? "";

    if (
      !device_brand ||
      !device_model_number ||
      !part_brand ||
      !part_number ||
      !role
    ) {
      errors.push({
        file: "device_parts.csv",
        row: rowNum,
        message:
          "device_brand / device_model_number / part_brand / part_number / role は必須です",
      });
      return;
    }
    if (!source_url) {
      errors.push({
        file: "device_parts.csv",
        row: rowNum,
        message: "source_url は必須です（メーカー公式の適合出典）",
      });
    }
    if (!ROLES.has(role)) {
      errors.push({
        file: "device_parts.csv",
        row: rowNum,
        message: `不正な role: ${role}`,
      });
    }
    const dKey = deviceKey(device_brand, device_model_number);
    if (!deviceKeys.has(dKey)) {
      errors.push({
        file: "device_parts.csv",
        row: rowNum,
        message: `参照先 device が devices.csv にありません: ${dKey}`,
      });
    }
    const pKey = partKey(part_brand, part_number);
    if (!partKeys.has(pKey)) {
      errors.push({
        file: "device_parts.csv",
        row: rowNum,
        message: `参照先 part が parts.csv にありません: ${pKey}`,
      });
    }

    const verified = parseBool(row.verified, false);
    deviceParts.push({
      device_brand,
      device_model_number,
      part_brand,
      part_number,
      role,
      source_url,
      verified,
      verified_at: emptyToNull(row.verified_at),
      note: emptyToNull(row.note),
      sort_order: parseOptionalInt(row.sort_order) ?? 0,
    });
  });

  return { devices, aliases, parts, deviceParts, errors };
}

async function ensureCategories(
  supabase: SupabaseClient,
  usedSlugs: Set<string>,
): Promise<Map<string, string>> {
  const toUpsert = INITIAL_CATEGORIES.filter((c) => usedSlugs.has(c.slug));
  if (toUpsert.length === 0) {
    throw new Error("CSV に有効な category_slug がありません");
  }

  const { error: upsertError } = await supabase
    .from("categories")
    .upsert([...toUpsert], { onConflict: "slug" });
  if (upsertError) {
    throw new Error(`categories upsert failed: ${upsertError.message}`);
  }

  const { data, error } = await supabase
    .from("categories")
    .select("id, slug")
    .in(
      "slug",
      toUpsert.map((c) => c.slug),
    );
  if (error) {
    throw new Error(`categories select failed: ${error.message}`);
  }

  const map = new Map<string, string>();
  for (const row of data ?? []) {
    map.set(row.slug, row.id);
  }
  for (const cat of toUpsert) {
    if (!map.has(cat.slug)) {
      throw new Error(`category slug が取得できません: ${cat.slug}`);
    }
  }
  return map;
}

type PrunePlan = {
  devices: { id: string; brand: string; model_number: string }[];
  parts: { id: string; brand: string; part_number: string }[];
  aliases: { id: string; alias: string; device_id: string }[];
  deviceParts: { id: string; device_id: string; part_id: string }[];
  categories: { id: string; slug: string }[];
};

function linkCsvKey(row: {
  device_brand: string;
  device_model_number: string;
  part_brand: string;
  part_number: string;
}) {
  return [
    row.device_brand,
    row.device_model_number,
    row.part_brand,
    row.part_number,
  ].join("::");
}

async function planPrune(
  supabase: SupabaseClient,
  csvDeviceKeys: Set<string>,
  csvPartKeys: Set<string>,
  csvLinkKeys: Set<string>,
  plannedAliasNorms: Set<string>,
  csvCategorySlugs: Set<string>,
): Promise<PrunePlan> {
  const dbDevices = await fetchAllRows<{
    id: string;
    brand: string;
    model_number: string;
    category_id: string;
  }>(supabase, "devices", "id, brand, model_number, category_id");

  const dbParts = await fetchAllRows<{
    id: string;
    brand: string;
    part_number: string;
    category_id: string;
  }>(supabase, "parts", "id, brand, part_number, category_id");

  const dbAliases = await fetchAllRows<{
    id: string;
    alias: string;
    device_id: string;
    normalized_alias: string;
  }>(supabase, "device_aliases", "id, alias, device_id, normalized_alias");

  const dbLinks = await fetchAllRows<{
    id: string;
    device_id: string;
    part_id: string;
  }>(supabase, "device_parts", "id, device_id, part_id");

  const dbCats = await fetchAllRows<{ id: string; slug: string }>(
    supabase,
    "categories",
    "id, slug",
  );

  const devices = dbDevices.filter(
    (d) => !csvDeviceKeys.has(deviceKey(d.brand, d.model_number)),
  );
  const parts = dbParts.filter(
    (p) => !csvPartKeys.has(partKey(p.brand, p.part_number)),
  );

  const keepDeviceIds = new Set(
    dbDevices
      .filter((d) => csvDeviceKeys.has(deviceKey(d.brand, d.model_number)))
      .map((d) => d.id),
  );
  const keepPartIds = new Set(
    dbParts
      .filter((p) => csvPartKeys.has(partKey(p.brand, p.part_number)))
      .map((p) => p.id),
  );
  const deviceIdByKey = new Map(
    dbDevices.map((d) => [deviceKey(d.brand, d.model_number), d.id]),
  );
  const partIdByKey = new Map(
    dbParts.map((p) => [partKey(p.brand, p.part_number), p.id]),
  );

  const csvLinkIdKeys = new Set<string>();
  for (const key of csvLinkKeys) {
    const [db, dm, pb, pp] = key.split("::");
    const did = deviceIdByKey.get(`${db}::${dm}`);
    const pid = partIdByKey.get(`${pb}::${pp}`);
    if (did && pid) csvLinkIdKeys.add(`${did}::${pid}`);
  }

  const pruneDeviceIds = new Set(devices.map((d) => d.id));
  const prunePartIds = new Set(parts.map((p) => p.id));

  // device/part 削除で cascade されるリンクは一覧から外し、CSVに無い適合だけ明示削除
  const deviceParts = dbLinks.filter((l) => {
    if (pruneDeviceIds.has(l.device_id) || prunePartIds.has(l.part_id)) {
      return false;
    }
    return !csvLinkIdKeys.has(`${l.device_id}::${l.part_id}`);
  });

  const aliases = dbAliases.filter((a) => {
    if (pruneDeviceIds.has(a.device_id)) return false; // cascade
    if (!keepDeviceIds.has(a.device_id)) return true;
    return !plannedAliasNorms.has(a.normalized_alias);
  });

  const keepDeviceCatIds = new Set(
    dbDevices.filter((d) => keepDeviceIds.has(d.id)).map((d) => d.category_id),
  );
  const keepPartCatIds = new Set(
    dbParts.filter((p) => keepPartIds.has(p.id)).map((p) => p.category_id),
  );

  const categories = dbCats.filter((cat) => {
    if (csvCategorySlugs.has(cat.slug)) return false;
    const stillUsed =
      keepDeviceCatIds.has(cat.id) || keepPartCatIds.has(cat.id);
    return !stillUsed;
  });

  return { devices, parts, aliases, deviceParts, categories };
}

function logPrunePlan(plan: PrunePlan) {
  console.log("--- prune 予定 ---");
  console.log(`devices: ${plan.devices.length}`);
  for (const d of plan.devices.slice(0, 30)) {
    console.log(`  - ${d.brand} ${d.model_number}`);
  }
  if (plan.devices.length > 30) console.log(`  …他 ${plan.devices.length - 30}`);
  console.log(`parts: ${plan.parts.length}`);
  for (const p of plan.parts.slice(0, 30)) {
    console.log(`  - ${p.brand} ${p.part_number}`);
  }
  if (plan.parts.length > 30) console.log(`  …他 ${plan.parts.length - 30}`);
  console.log(`device_aliases: ${plan.aliases.length}`);
  console.log(`device_parts: ${plan.deviceParts.length}`);
  console.log(`categories: ${plan.categories.length}`);
  for (const c of plan.categories) console.log(`  - ${c.slug}`);
  console.log("(part_offers は対象外)");
}

async function applyPrune(supabase: SupabaseClient, plan: PrunePlan) {
  const chunk = async (ids: string[], table: string) => {
    for (let i = 0; i < ids.length; i += 200) {
      const slice = ids.slice(i, i + 200);
      const { error } = await supabase.from(table).delete().in("id", slice);
      if (error) throw new Error(`${table} prune failed: ${error.message}`);
    }
  };

  // 依存の浅い順: links/aliases → parts/devices → categories
  await chunk(
    plan.deviceParts.map((r) => r.id),
    "device_parts",
  );
  await chunk(
    plan.aliases.map((r) => r.id),
    "device_aliases",
  );
  await chunk(
    plan.parts.map((r) => r.id),
    "parts",
  );
  await chunk(
    plan.devices.map((r) => r.id),
    "devices",
  );
  await chunk(
    plan.categories.map((r) => r.id),
    "categories",
  );
}

const FETCH_PAGE_SIZE = 1000;

async function fetchAllRows<T extends Record<string, unknown>>(
  supabase: SupabaseClient,
  table: string,
  columns: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += FETCH_PAGE_SIZE) {
    const to = from + FETCH_PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order("id")
      .range(from, to);
    if (error) throw new Error(`${table} select failed: ${error.message}`);
    const batch = (data ?? []) as unknown as T[];
    rows.push(...batch);
    if (batch.length < FETCH_PAGE_SIZE) break;
  }
  return rows;
}

async function fetchExistingDevices(
  supabase: SupabaseClient,
): Promise<Map<string, { id: string; slug: string }>> {
  const data = await fetchAllRows<{
    id: string;
    brand: string;
    model_number: string;
    slug: string;
  }>(supabase, "devices", "id, brand, model_number, slug");
  const map = new Map<string, { id: string; slug: string }>();
  for (const row of data) {
    map.set(deviceKey(row.brand, row.model_number), {
      id: row.id,
      slug: row.slug,
    });
  }
  return map;
}

async function fetchExistingParts(
  supabase: SupabaseClient,
): Promise<Map<string, { id: string; slug: string }>> {
  const data = await fetchAllRows<{
    id: string;
    brand: string;
    part_number: string;
    slug: string;
  }>(supabase, "parts", "id, brand, part_number, slug");
  const map = new Map<string, { id: string; slug: string }>();
  for (const row of data) {
    map.set(partKey(row.brand, row.part_number), {
      id: row.id,
      slug: row.slug,
    });
  }
  return map;
}

async function fetchExistingAliases(
  supabase: SupabaseClient,
): Promise<Set<string>> {
  const data = await fetchAllRows<{ normalized_alias: string }>(
    supabase,
    "device_aliases",
    "normalized_alias",
  );
  return new Set(data.map((r) => r.normalized_alias));
}

async function fetchExistingDeviceParts(
  supabase: SupabaseClient,
): Promise<Set<string>> {
  const data = await fetchAllRows<{ device_id: string; part_id: string }>(
    supabase,
    "device_parts",
    "device_id, part_id",
  );
  return new Set(data.map((r) => `${r.device_id}::${r.part_id}`));
}

async function main() {
  loadEnvLocal();

  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY が必要です",
    );
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const raw = {
    devices: readCsv("devices.csv"),
    aliases: readCsv("device_aliases.csv"),
    parts: readCsv("parts.csv"),
    deviceParts: readCsv("device_parts.csv"),
  };

  const { devices, aliases, parts, deviceParts, errors } =
    validateAndNormalize(raw);

  if (errors.length > 0) {
    console.error(`検証エラー: ${errors.length} 件`);
    for (const err of errors) {
      console.error(`  [${err.file}:${err.row}] ${err.message}`);
    }
    process.exit(1);
  }

  const existingDevices = await fetchExistingDevices(supabase);
  const existingParts = await fetchExistingParts(supabase);
  const existingAliases = await fetchExistingAliases(supabase);
  const existingDeviceParts = await fetchExistingDeviceParts(supabase);

  let devicesInsert = 0;
  let devicesUpdate = 0;
  let partsInsert = 0;
  let partsUpdate = 0;
  let aliasesInsert = 0;
  let devicePartsInsert = 0;
  let devicePartsUpdate = 0;

  for (const device of devices) {
    if (existingDevices.has(deviceKey(device.brand, device.model_number))) {
      devicesUpdate += 1;
    } else {
      devicesInsert += 1;
    }
  }
  for (const part of parts) {
    if (existingParts.has(partKey(part.brand, part.part_number))) {
      partsUpdate += 1;
    } else {
      partsInsert += 1;
    }
  }

  // model_number 自動 alias + CSV aliases
  const plannedAliases: {
    device_brand: string;
    device_model_number: string;
    alias: string;
    alias_type: string;
    normalized_alias: string;
  }[] = [];

  for (const device of devices) {
    plannedAliases.push({
      device_brand: device.brand,
      device_model_number: device.model_number,
      alias: device.model_number,
      alias_type: "model_number",
      normalized_alias: normalizeModelNumber(device.model_number),
    });
  }
  for (const alias of aliases) {
    plannedAliases.push({
      ...alias,
      normalized_alias: normalizeModelNumber(alias.alias),
    });
  }

  const uniquePlannedAliases = new Map<string, (typeof plannedAliases)[0]>();
  for (const alias of plannedAliases) {
    uniquePlannedAliases.set(alias.normalized_alias, alias);
  }
  for (const alias of uniquePlannedAliases.values()) {
    if (!existingAliases.has(alias.normalized_alias)) {
      aliasesInsert += 1;
    }
  }

  // dry-run 用に device_parts の追加/更新見込みを算出（ID 解決できる範囲）
  for (const link of deviceParts) {
    const device = existingDevices.get(
      deviceKey(link.device_brand, link.device_model_number),
    );
    const part = existingParts.get(partKey(link.part_brand, link.part_number));
    if (device && part && existingDeviceParts.has(`${device.id}::${part.id}`)) {
      devicePartsUpdate += 1;
    } else {
      devicePartsInsert += 1;
    }
  }

  const csvDeviceKeys = new Set(
    devices.map((d) => deviceKey(d.brand, d.model_number)),
  );
  const csvPartKeys = new Set(parts.map((p) => partKey(p.brand, p.part_number)));
  const csvLinkKeys = new Set(deviceParts.map((l) => linkCsvKey(l)));
  const csvCategorySlugs = new Set([
    ...devices.map((d) => d.category_slug),
    ...parts.map((p) => p.category_slug),
  ]);
  const plannedAliasNorms = new Set(uniquePlannedAliases.keys());

  let prunePlan: PrunePlan | null = null;
  if (PRUNE) {
    prunePlan = await planPrune(
      supabase,
      csvDeviceKeys,
      csvPartKeys,
      csvLinkKeys,
      plannedAliasNorms,
      csvCategorySlugs,
    );
  }

  console.log(DRY_RUN ? "=== dry-run ===" : "=== import ===");
  if (PRUNE) console.log("(with --prune)");
  console.log(
    `devices: +${devicesInsert} / ~${devicesUpdate} (CSV ${devices.length})`,
  );
  console.log(
    `parts: +${partsInsert} / ~${partsUpdate} (CSV ${parts.length})`,
  );
  console.log(
    `device_aliases: +${aliasesInsert}（model_number 自動登録含む、既存はスキップ）`,
  );
  console.log(
    `device_parts: +${devicePartsInsert} / ~${devicePartsUpdate}（未登録 device/part は新規としてカウント）`,
  );
  console.log("errors: 0");

  if (prunePlan) {
    logPrunePlan(prunePlan);
  }

  if (DRY_RUN) {
    console.log("書き込みは行っていません。");
    return;
  }

  // 実書き込み時はカウンタを取り直す
  devicePartsInsert = 0;
  devicePartsUpdate = 0;

  const categoryIds = await ensureCategories(supabase, csvCategorySlugs);

  // devices upsert（slug 一意）。既存は brand+model_number で id を再利用
  for (const device of devices) {
    const key = deviceKey(device.brand, device.model_number);
    const existing = existingDevices.get(key);
    const category_id = categoryIds.get(device.category_slug);
    if (!category_id) {
      throw new Error(`category_id 不明: ${device.category_slug}`);
    }

    const payload = {
      category_id,
      brand: device.brand,
      model_number: device.model_number,
      normalized_model_number: normalizeModelNumber(device.model_number),
      slug: existing?.slug ?? buildModelSlug(device.brand, device.model_number),
      name: device.name,
      series: device.series,
      release_year: device.release_year,
      image_url: device.image_url,
      official_url: device.official_url,
      description: device.description,
      is_new_model: device.is_new_model,
      has_variants: device.has_variants,
      updated_at: new Date().toISOString(),
    };

    if (existing) {
      const { error } = await supabase
        .from("devices")
        .update(payload)
        .eq("id", existing.id);
      if (error) {
        throw new Error(`devices update failed (${key}): ${error.message}`);
      }
    } else {
      const { data, error } = await supabase
        .from("devices")
        .insert(payload)
        .select("id, slug")
        .single();
      if (error) {
        throw new Error(`devices insert failed (${key}): ${error.message}`);
      }
      existingDevices.set(key, { id: data.id, slug: data.slug });
    }
  }

  for (const part of parts) {
    const key = partKey(part.brand, part.part_number);
    const existing = existingParts.get(key);
    const category_id = categoryIds.get(part.category_slug);
    if (!category_id) {
      throw new Error(`category_id 不明: ${part.category_slug}`);
    }

    const payload = {
      category_id,
      brand: part.brand,
      part_number: part.part_number,
      normalized_part_number: normalizePartNumber(part.part_number),
      slug: existing?.slug ?? buildPartSlug(part.brand, part.part_number),
      name: part.name,
      part_type: part.part_type,
      authenticity: part.authenticity,
      replacement_interval_text: part.replacement_interval_text,
      replacement_interval_months: part.replacement_interval_months,
      list_price: part.list_price,
      is_discontinued: part.is_discontinued,
      interchange_group: part.interchange_group,
      jan_code: part.jan_code,
      official_url: part.official_url,
      image_url: part.image_url,
      updated_at: new Date().toISOString(),
    };

    if (existing) {
      const { error } = await supabase
        .from("parts")
        .update(payload)
        .eq("id", existing.id);
      if (error) {
        throw new Error(`parts update failed (${key}): ${error.message}`);
      }
    } else {
      const { data, error } = await supabase
        .from("parts")
        .insert(payload)
        .select("id, slug")
        .single();
      if (error) {
        throw new Error(`parts insert failed (${key}): ${error.message}`);
      }
      existingParts.set(key, { id: data.id, slug: data.slug });
    }
  }

  // aliases: normalized_alias が既存ならスキップ、なければ insert
  for (const alias of uniquePlannedAliases.values()) {
    if (existingAliases.has(alias.normalized_alias)) continue;
    const device = existingDevices.get(
      deviceKey(alias.device_brand, alias.device_model_number),
    );
    if (!device) {
      throw new Error(
        `alias の device が見つかりません: ${alias.device_brand} ${alias.device_model_number}`,
      );
    }
    const { error } = await supabase.from("device_aliases").insert({
      device_id: device.id,
      alias: alias.alias,
      normalized_alias: alias.normalized_alias,
      alias_type: alias.alias_type,
    });
    if (error) {
      throw new Error(
        `device_aliases insert failed (${alias.alias}): ${error.message}`,
      );
    }
    existingAliases.add(alias.normalized_alias);
  }

  for (const link of deviceParts) {
    const device = existingDevices.get(
      deviceKey(link.device_brand, link.device_model_number),
    );
    const part = existingParts.get(partKey(link.part_brand, link.part_number));
    if (!device || !part) {
      throw new Error(
        `device_parts の参照解決に失敗: ${link.device_brand} ${link.device_model_number} ↔ ${link.part_brand} ${link.part_number}`,
      );
    }
    const linkKey = `${device.id}::${part.id}`;
    const payload = {
      device_id: device.id,
      part_id: part.id,
      role: link.role,
      source_url: link.source_url,
      verified: link.verified,
      verified_at: link.verified_at,
      note: link.note,
      sort_order: link.sort_order,
      updated_at: new Date().toISOString(),
    };

    if (existingDeviceParts.has(linkKey)) {
      const { error } = await supabase
        .from("device_parts")
        .update(payload)
        .eq("device_id", device.id)
        .eq("part_id", part.id);
      if (error) {
        throw new Error(`device_parts update failed: ${error.message}`);
      }
      devicePartsUpdate += 1;
    } else {
      const { error } = await supabase.from("device_parts").insert(payload);
      if (error) {
        throw new Error(`device_parts insert failed: ${error.message}`);
      }
      existingDeviceParts.add(linkKey);
      devicePartsInsert += 1;
    }
  }

  if (prunePlan) {
    await applyPrune(supabase, prunePlan);
    console.log(
      `pruned: devices ${prunePlan.devices.length}, parts ${prunePlan.parts.length}, aliases ${prunePlan.aliases.length}, device_parts ${prunePlan.deviceParts.length}, categories ${prunePlan.categories.length}`,
    );
  }

  // device_type_numbers / part_successors（任意 CSV）
  let typeNumbersInsert = 0;
  let successorsInsert = 0;
  const typeNumberRows = readCsv("device_type_numbers.csv");
  for (const row of typeNumberRows) {
    const brand = row.brand?.trim() ?? "";
    const type_number = row.type_number?.trim() ?? "";
    const device_brand = row.device_brand?.trim() ?? "";
    const device_model_number = row.device_model_number?.trim() ?? "";
    const source_url = row.source_url?.trim() ?? "";
    if (!brand || !type_number || !device_brand || !device_model_number || !source_url) {
      continue;
    }
    const device = existingDevices.get(deviceKey(device_brand, device_model_number));
    if (!device) continue;
    const { error } = await supabase.from("device_type_numbers").upsert(
      {
        brand,
        type_number,
        device_id: device.id,
        source_url,
      },
      { onConflict: "brand,type_number,device_id" },
    );
    if (error) {
      throw new Error(`device_type_numbers upsert failed: ${error.message}`);
    }
    typeNumbersInsert += 1;
  }

  const successorRows = readCsv("part_successors.csv");
  for (const row of successorRows) {
    const old_part_number = row.old_part_number?.trim() ?? "";
    const old_brand = row.old_brand?.trim() ?? "";
    const successor_brand = row.successor_brand?.trim() ?? "";
    const successor_part_number = row.successor_part_number?.trim() ?? "";
    const source_url = row.source_url?.trim() ?? "";
    const note = emptyToNull(row.note);
    if (
      !old_part_number ||
      !old_brand ||
      !successor_brand ||
      !successor_part_number ||
      !source_url
    ) {
      continue;
    }
    const successor = existingParts.get(
      partKey(successor_brand, successor_part_number),
    );
    if (!successor) continue;
    const { error } = await supabase.from("part_successors").upsert(
      {
        old_part_number,
        old_brand,
        successor_part_id: successor.id,
        source_url,
        note,
      },
      { onConflict: "old_brand,old_part_number,successor_part_id" },
    );
    if (error) {
      throw new Error(`part_successors upsert failed: ${error.message}`);
    }
    successorsInsert += 1;
  }

  console.log(
    `done: devices +${devicesInsert}/~${devicesUpdate}, parts +${partsInsert}/~${partsUpdate}, aliases +${aliasesInsert}, device_parts +${devicePartsInsert}/~${devicePartsUpdate}, type_numbers ${typeNumbersInsert}, successors ${successorsInsert}`,
  );
  console.log("次に npm run export:catalog で静的 JSON を更新してください。");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
