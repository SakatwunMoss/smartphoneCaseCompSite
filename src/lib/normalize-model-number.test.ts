/**
 * 型番正規化・slug 生成のユニットテスト。
 * 実行: npx tsx src/lib/normalize-model-number.test.ts
 */

import assert from "node:assert/strict";

import {
  buildBrandSlug,
  buildModelSlug,
  buildPartSlug,
  normalizeModelNumber,
  normalizePartNumber,
} from "@/lib/normalize-model-number";

{
  assert.equal(normalizeModelNumber("ＫＩ－ＲＳ５０"), "kirs50");
  assert.equal(normalizeModelNumber("KI-RS50-W"), "kirs50w");
  assert.equal(normalizeModelNumber("fz-d70hf"), "fzd70hf");
  assert.equal(normalizeModelNumber("KI RS50"), "kirs50");
  assert.equal(normalizeModelNumber("KI_RS50"), "kirs50");
  assert.equal(normalizeModelNumber("KI・RS50"), "kirs50");
  assert.equal(normalizeModelNumber("ES-LV9N"), "eslv9n");
  assert.equal(normalizeModelNumber("ＥＳ９０１３"), "es9013");
  assert.equal(normalizeModelNumber("EW-DL23"), "ewdl23");
  // Braun: 小文字英字・ハイフン入り本体型番
  assert.equal(normalizeModelNumber("9465cc"), "9465cc");
  assert.equal(normalizeModelNumber("9419s"), "9419s");
  assert.equal(normalizeModelNumber("51-B1000s"), "51b1000s");
  assert.equal(normalizeModelNumber("70-S7000cc"), "70s7000cc");
  assert.equal(normalizeModelNumber("NEVO15010C"), "nevo15010c");
  assert.equal(normalizeModelNumber("M 1010-c"), "m1010c");
  assert.equal(normalizeModelNumber("XT3000-b"), "xt3000b");
  assert.equal(normalizeModelNumber("BS 9565"), "bs9565");
}

{
  assert.equal(normalizePartNumber("ＥＳ９０１３"), "es9013");
  assert.equal(normalizePartNumber("WES9170"), "wes9170");
  assert.equal(normalizePartNumber("WEW-9170"), "wew9170");
  assert.equal(normalizePartNumber("F/C94M"), "f/c94m");
  assert.equal(normalizePartNumber("F/C 96M"), "f/c96m");
  assert.equal(normalizePartNumber("F/C32B-6"), "f/c32b6");
  assert.equal(normalizePartNumber("NEVO-B"), "nevob");
}

{
  assert.equal(buildModelSlug("Sharp", "KI-RS50"), "sharp-ki-rs50");
  assert.equal(buildModelSlug("Panasonic", "EW-DL23"), "panasonic-ew-dl23");
  assert.equal(buildModelSlug("Panasonic", "ES-LV9N"), "panasonic-es-lv9n");
  assert.equal(buildPartSlug("Panasonic", "ES9013"), "panasonic-es9013");
  assert.equal(buildModelSlug("Braun", "51-B1000s"), "braun-51-b1000s");
  assert.equal(buildPartSlug("Braun", "F/C94M"), "braun-fc94m");
  assert.equal(buildBrandSlug("Braun"), "braun");
  assert.equal(buildBrandSlug("Panasonic"), "panasonic");
}

console.log("normalize-model-number: all tests passed");
