/**
 * part_offers のうち、除外語・品番不一致の行を洗い出す（既定は dry-run）。
 *
 * 使い方:
 *   npm run cleanup:offers
 *   npm run cleanup:offers -- --apply
 */

import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { formatExcludeReason, matchPartOffer } from "./matcher";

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

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`エラー: ${name} が設定されていません`);
    process.exit(1);
  }
  return value;
}

async function main() {
  loadEnvLocal();
  const apply = process.argv.includes("--apply");

  const supabase = createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  );

  const { data: parts, error: partsError } = await supabase
    .from("parts")
    .select("id, brand, part_number")
    .eq("authenticity", "genuine");
  if (partsError) {
    throw new Error(partsError.message);
  }

  const partById = new Map(
    (parts ?? []).map((p) => [
      p.id as string,
      { brand: p.brand as string, part_number: p.part_number as string },
    ]),
  );

  const { data: offers, error: offersError } = await supabase
    .from("part_offers")
    .select("id, part_id, source, name, item_code, price");
  if (offersError) {
    throw new Error(offersError.message);
  }

  const stale: { id: string; part_number: string; source: string; name: string; reason: string }[] =
    [];

  for (const offer of offers ?? []) {
    const part = partById.get(offer.part_id);
    if (!part) {
      stale.push({
        id: offer.id,
        part_number: "(missing part)",
        source: offer.source,
        name: offer.name,
        reason: "参照先 parts が無い",
      });
      continue;
    }
    const match = matchPartOffer(offer.name, part.part_number, {
      requirePartNumber: true,
      excludeMode: "keyword",
      brand: part.brand,
    });
    if (!match.ok) {
      stale.push({
        id: offer.id,
        part_number: part.part_number,
        source: offer.source,
        name: offer.name,
        reason: formatExcludeReason(match.reason),
      });
    }
  }

  console.log(`不一致候補: ${stale.length} 件`);
  for (const row of stale.slice(0, 40)) {
    console.log(
      `- ${row.part_number} [${row.source}] ${row.reason}: ${row.name.slice(0, 80)}`,
    );
  }
  if (stale.length > 40) {
    console.log(`  …他 ${stale.length - 40} 件`);
  }

  if (!apply) {
    console.log("\ndry-run です。削除するには --apply を付けて再実行してください。");
    return;
  }

  if (stale.length === 0) return;

  const ids = stale.map((s) => s.id);
  const chunkSize = 200;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const { error } = await supabase.from("part_offers").delete().in("id", chunk);
    if (error) {
      throw new Error(`削除失敗: ${error.message}`);
    }
  }
  console.log(`削除しました: ${ids.length} 件`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
