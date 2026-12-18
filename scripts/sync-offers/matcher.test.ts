/**
 * matcher の回帰テスト。実行: npx tsx scripts/sync-offers/matcher.test.ts
 */

import {
  findExcludeKeyword,
  isShortPartNumber,
  matchPartOffer,
  medianPrice,
  nameContainsBrand,
  nameContainsPartNumber,
  resolvePriceFloor,
} from "./matcher";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

assert(nameContainsPartNumber("パナソニック 替刃 ES9013 純正", "ES9013"), "exact");
assert(
  !nameContainsPartNumber("パナソニック 替刃 ES90130 純正", "ES9013"),
  "should not match longer number",
);
assert(nameContainsPartNumber("ES-9013 セット刃", "ES9013"), "hyphen ok");

assert(nameContainsPartNumber("ブラウン 替刃 94M 純正", "F/C94M"), "fc prefix ok");
assert(nameContainsPartNumber("BRAUN F/C96M", "F/C96M"), "fc exact");
assert(isShortPartNumber("F/C94M"), "94M is short");
assert(isShortPartNumber("92S"), "92S is short");
// core "32b6" は長さ4 → 短い品番扱い（ブランド必須ゲート対象）
assert(isShortPartNumber("F/C32B-6"), "32b6 core len 4 is short");
assert(!isShortPartNumber("ES9013"), "ES9013 not short");

assert(nameContainsBrand("ブラウン 替刃 94M", "Braun"), "brand ja");
assert(nameContainsBrand("BRAUN F/C94M", "Braun"), "brand en");
assert(!nameContainsBrand("互換 替刃 94M 汎用", "Braun"), "no brand");

assert(findExcludeKeyword("互換 替刃 ES9013", "keyword") === "互換", "kw 互換");
assert(findExcludeKeyword("ES9013 対応", "keyword") === "対応", "kw 対応");
assert(findExcludeKeyword("ES9013 対応", "jan") === null, "jan ignores 対応");
assert(findExcludeKeyword("中古 ES9013", "jan") === "中古", "jan 中古");

const bad = matchPartOffer("互換 ES9013", "ES9013", { excludeMode: "keyword" });
assert(!bad.ok && bad.reason.type === "exclude_keyword", "match exclude");

const janOk = matchPartOffer("パナソニック ES9013 対応機種あり", "ES9013", {
  excludeMode: "jan",
  requirePartNumber: false,
});
assert(janOk.ok, "jan mode keeps 対応");

const shortNoBrand = matchPartOffer("純正 替刃 94M カセット", "F/C94M", {
  excludeMode: "keyword",
  brand: "Braun",
});
assert(
  !shortNoBrand.ok && shortNoBrand.reason.type === "brand_required",
  "short part needs brand",
);

const shortWithBrand = matchPartOffer("ブラウン 替刃 94M 純正", "F/C94M", {
  excludeMode: "keyword",
  brand: "Braun",
});
assert(shortWithBrand.ok, "short part with brand ok");

const shortJanMode = matchPartOffer("替刃 94M", "F/C94M", {
  excludeMode: "jan",
  requirePartNumber: false,
  brand: "Braun",
});
assert(shortJanMode.ok, "jan mode skips brand gate when part not required");

assert(medianPrice([100, 200, 300]) === 200, "median odd");
assert(medianPrice([100, 200]) === 150, "median even");

const floorList = resolvePriceFloor(10000, [1000, 2000, 3000], 0.4);
assert(floorList?.floor === 4000 && floorList.basis.includes("list_price"), "list floor");

const floorMed = resolvePriceFloor(null, [1000, 2000, 3000], 0.4);
assert(floorMed?.floor === 800 && floorMed.basis.includes("median"), "median floor");

console.log("matcher.test.ts: ok");
