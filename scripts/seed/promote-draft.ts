/**
 * 確認済みドラフト行を data/seed/*.csv にマージする。
 *
 * 使い方:
 *   npx tsx scripts/seed/promote-draft.ts \
 *     --draft data/seed/drafts/panasonic-shaver \
 *     --approved data/seed/drafts/panasonic-shaver/approved-rows.json
 *
 * approved JSON 形式:
 *   { "approved_row_ids": ["p2-t40-r0", "p1-coord-r3", ...] }
 *
 * またはカンマ区切り:
 *   --ids p2-t40-r0,p1-coord-r3
 *
 * 動作:
 *   - 指定 row_id に紐づく device_parts（および参照先 device）を seed に upsert
 *   - approved-rows.json（または --ids）に含まれる draft_row_id の device_parts だけをマージ
 *   - parts.csv は適合行の有無に関わらず draft の全件を seed に upsert
 *     （PDF 替刃一覧にあるが本体適合が未抽出の品番も parts に残す）
 *   - device_aliases.csv があれば、マージ対象 device に紐づく alias を upsert
 *   - verified=true / verified_at=実行日時 を付与
 *   - seed 本体の他行は維持（brand+model / brand+part キーでマージするため
 *     他メーカーの行は消えない。例: Braun draft を投入しても Panasonic は残る）
 */

import { existsSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import Papa from "papaparse";

type CsvRow = Record<string, string>;

const SEED_DIR = resolve(process.cwd(), "data/seed");

function readCsv(path: string): CsvRow[] {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf-8");
  const parsed = Papa.parse<CsvRow>(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  if (parsed.errors.length > 0) {
    throw new Error(`${path}: ${parsed.errors[0].message}`);
  }
  return parsed.data;
}

function escapeCsvField(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function writeCsv(path: string, rows: CsvRow[], fieldnames: string[]) {
  const lines = [fieldnames.join(",")];
  for (const row of rows) {
    lines.push(
      fieldnames
        .map((key) => escapeCsvField(String(row[key] ?? "")))
        .join(","),
    );
  }
  writeFileSync(path, `${lines.join("\n")}\n`, "utf-8");
}

function deviceKey(brand: string, model: string) {
  return `${brand}::${model}`;
}

function partKey(brand: string, part: string) {
  return `${brand}::${part}`;
}

function linkKey(row: CsvRow) {
  return [
    row.device_brand,
    row.device_model_number,
    row.part_brand,
    row.part_number,
    row.role,
  ].join("::");
}

function aliasKey(row: CsvRow) {
  return [
    row.device_brand,
    row.device_model_number,
    row.alias,
    row.alias_type,
  ].join("::");
}

function parseArgs(argv: string[]) {
  let draft = "data/seed/drafts/panasonic-shaver";
  let approved: string | null = null;
  let ids: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--draft") draft = argv[++i];
    else if (a === "--approved") approved = argv[++i];
    else if (a === "--ids") ids = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
  }
  return { draft: resolve(process.cwd(), draft), approved, ids };
}

function loadApprovedIds(approvedPath: string | null, ids: string[]): Set<string> {
  const out = new Set(ids);
  if (approvedPath) {
    const path = resolve(process.cwd(), approvedPath);
    if (!existsSync(path)) {
      throw new Error(`approved ファイルがありません: ${path}`);
    }
    const raw = JSON.parse(readFileSync(path, "utf-8")) as {
      approved_row_ids?: string[];
    };
    for (const id of raw.approved_row_ids ?? []) {
      out.add(id);
    }
  }
  if (out.size === 0) {
    throw new Error(
      "--approved JSON か --ids で確認済み draft_row_id を指定してください",
    );
  }
  return out;
}

function upsertByKey(
  existing: CsvRow[],
  incoming: CsvRow[],
  keyFn: (row: CsvRow) => string,
): { rows: CsvRow[]; inserted: number; updated: number } {
  const map = new Map<string, CsvRow>();
  for (const row of existing) {
    map.set(keyFn(row), { ...row });
  }
  let inserted = 0;
  let updated = 0;
  for (const row of incoming) {
    const key = keyFn(row);
    if (map.has(key)) {
      map.set(key, { ...map.get(key), ...row });
      updated += 1;
    } else {
      map.set(key, { ...row });
      inserted += 1;
    }
  }
  return { rows: [...map.values()], inserted, updated };
}

function main() {
  const { draft, approved, ids } = parseArgs(process.argv.slice(2));
  const approvedIds = loadApprovedIds(approved, ids);
  const now = new Date().toISOString();

  const draftDevices = readCsv(resolve(draft, "devices.csv"));
  const draftParts = readCsv(resolve(draft, "parts.csv"));
  const draftLinks = readCsv(resolve(draft, "device_parts.csv"));
  const draftAliases = readCsv(resolve(draft, "device_aliases.csv"));
  const draftTypeNumbers = readCsv(resolve(draft, "device_type_numbers.csv"));
  const draftSuccessors = readCsv(resolve(draft, "part_successors.csv"));

  const selectedLinks = draftLinks.filter((row) =>
    approvedIds.has(row.draft_row_id),
  );
  if (selectedLinks.length === 0) {
    throw new Error(
      `指定 ID に一致する device_parts がありません（draft_row_id を確認）`,
    );
  }

  const missing = [...approvedIds].filter(
    (id) => !draftLinks.some((r) => r.draft_row_id === id),
  );
  if (missing.length > 0) {
    console.warn(
      `警告: draft に存在しない row_id: ${missing.slice(0, 20).join(", ")}`,
    );
  }

  const neededDevices = new Set(
    selectedLinks.map((r) => deviceKey(r.device_brand, r.device_model_number)),
  );
  const linkedPartKeys = new Set(
    selectedLinks.map((r) => partKey(r.part_brand, r.part_number)),
  );

  const devicesToMerge = draftDevices
    .filter((d) => neededDevices.has(deviceKey(d.brand, d.model_number)))
    .map((d) => {
      const rest = { ...d };
      delete rest.draft_row_ids;
      return rest;
    });

  // 適合行が無い替刃（PDF カタログのみ）も含め、draft parts を全件マージする
  const partsToMerge = draftParts;
  const orphanParts = draftParts.filter(
    (p) => !linkedPartKeys.has(partKey(p.brand, p.part_number)),
  );

  const linksToMerge = selectedLinks.map((row) => {
    const rest = { ...row };
    delete rest.draft_row_id;
    return {
      ...rest,
      verified: "true",
      verified_at: now,
    };
  });

  const aliasesToMerge = draftAliases.filter((row) =>
    neededDevices.has(deviceKey(row.device_brand, row.device_model_number)),
  );
  const typeNumbersToMerge = draftTypeNumbers.filter((row) =>
    neededDevices.has(deviceKey(row.device_brand, row.device_model_number)),
  );
  // 後継は parts 全件マージに合わせ、draft 全件を upsert
  const successorsToMerge = draftSuccessors;

  const seedDevicesPath = resolve(SEED_DIR, "devices.csv");
  const seedPartsPath = resolve(SEED_DIR, "parts.csv");
  const seedLinksPath = resolve(SEED_DIR, "device_parts.csv");
  const seedAliasesPath = resolve(SEED_DIR, "device_aliases.csv");
  const seedTypeNumbersPath = resolve(SEED_DIR, "device_type_numbers.csv");
  const seedSuccessorsPath = resolve(SEED_DIR, "part_successors.csv");

  const deviceFields = [
    "category_slug",
    "brand",
    "model_number",
    "name",
    "series",
    "release_year",
    "image_url",
    "official_url",
    "description",
    "is_new_model",
    "has_variants",
  ];
  const partFields = [
    "category_slug",
    "brand",
    "part_number",
    "name",
    "part_type",
    "authenticity",
    "replacement_interval_text",
    "replacement_interval_months",
    "list_price",
    "is_discontinued",
    "interchange_group",
    "jan_code",
    "official_url",
    "image_url",
  ];
  const linkFields = [
    "device_brand",
    "device_model_number",
    "part_brand",
    "part_number",
    "role",
    "source_url",
    "verified",
    "verified_at",
    "note",
    "sort_order",
  ];
  const aliasFields = [
    "device_brand",
    "device_model_number",
    "alias",
    "alias_type",
  ];
  const typeNumberFields = [
    "brand",
    "type_number",
    "device_brand",
    "device_model_number",
    "source_url",
  ];
  const successorFields = [
    "old_part_number",
    "old_brand",
    "successor_part_number",
    "successor_brand",
    "source_url",
    "note",
  ];

  const devicesMerged = upsertByKey(
    readCsv(seedDevicesPath),
    devicesToMerge,
    (r) => deviceKey(r.brand, r.model_number),
  );
  const partsMerged = upsertByKey(
    readCsv(seedPartsPath),
    partsToMerge,
    (r) => partKey(r.brand, r.part_number),
  );
  const linksMerged = upsertByKey(
    readCsv(seedLinksPath),
    linksToMerge,
    linkKey,
  );
  const aliasesMerged = upsertByKey(
    readCsv(seedAliasesPath),
    aliasesToMerge,
    aliasKey,
  );
  const typeNumbersMerged = upsertByKey(
    readCsv(seedTypeNumbersPath),
    typeNumbersToMerge,
    (r) =>
      [r.brand, r.type_number, r.device_brand, r.device_model_number].join("::"),
  );
  const successorsMerged = upsertByKey(
    readCsv(seedSuccessorsPath),
    successorsToMerge,
    (r) =>
      [
        r.old_brand,
        r.old_part_number,
        r.successor_brand,
        r.successor_part_number,
      ].join("::"),
  );

  writeCsv(seedDevicesPath, devicesMerged.rows, deviceFields);
  writeCsv(seedPartsPath, partsMerged.rows, partFields);
  writeCsv(seedLinksPath, linksMerged.rows, linkFields);
  writeCsv(seedAliasesPath, aliasesMerged.rows, aliasFields);
  writeCsv(seedTypeNumbersPath, typeNumbersMerged.rows, typeNumberFields);
  writeCsv(seedSuccessorsPath, successorsMerged.rows, successorFields);

  console.log(`approved row_ids: ${approvedIds.size}`);
  console.log(
    `device_parts selected: ${selectedLinks.length} (unique links merged: +${linksMerged.inserted}/~${linksMerged.updated})`,
  );
  console.log(
    `devices: +${devicesMerged.inserted}/~${devicesMerged.updated}`,
  );
  console.log(
    `parts: +${partsMerged.inserted}/~${partsMerged.updated} (draft全 ${draftParts.length} 件` +
      (orphanParts.length > 0
        ? ` / 適合なし ${orphanParts.length}: ${orphanParts.map((p) => p.part_number).join(", ")}`
        : "") +
      ")",
  );
  console.log(
    `device_aliases: +${aliasesMerged.inserted}/~${aliasesMerged.updated}`,
  );
  console.log(
    `device_type_numbers: +${typeNumbersMerged.inserted}/~${typeNumbersMerged.updated}`,
  );
  console.log(
    `part_successors: +${successorsMerged.inserted}/~${successorsMerged.updated}`,
  );
  console.log(`verified_at: ${now}`);
  console.log("次: npm run seed:import:dry → npm run seed:import → npm run export:catalog");
}

main();
