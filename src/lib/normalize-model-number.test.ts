/**
 * 型番正規化・slug 生成のユニットテスト。
 * 実行: npx tsx src/lib/normalize-model-number.test.ts
 */

import assert from "node:assert/strict";

import {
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
}

{
  assert.equal(normalizePartNumber("ＥＳ９０１３"), "es9013");
  assert.equal(normalizePartNumber("WES9170"), "wes9170");
  assert.equal(normalizePartNumber("WEW-9170"), "wew9170");
}

{
  assert.equal(buildModelSlug("Sharp", "KI-RS50"), "sharp-ki-rs50");
  assert.equal(buildModelSlug("Panasonic", "EW-DL23"), "panasonic-ew-dl23");
  assert.equal(buildModelSlug("Panasonic", "ES-LV9N"), "panasonic-es-lv9n");
  assert.equal(buildPartSlug("Panasonic", "ES9013"), "panasonic-es9013");
}

console.log("normalize-model-number: all tests passed");
