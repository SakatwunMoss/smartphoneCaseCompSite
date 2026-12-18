/**
 * Phase 4 で部品オファー同期用に作り直す予定。
 * 旧 phones / cases 向けロジックは削除済み。
 * sync-offers 実行コードが import しても型チェックが通るよう最小スタブのみ残す。
 */

export function isMatchingPhoneModel(
  phoneName: string,
  itemName: string,
): boolean {
  void phoneName;
  void itemName;
  throw new Error(
    "isMatchingPhoneModel is retired. Rebuild matcher for part_offers in Phase 4.",
  );
}

export function looksLikeStandalonePhoneMention(
  phoneName: string,
  itemName: string,
): boolean {
  void phoneName;
  void itemName;
  throw new Error(
    "looksLikeStandalonePhoneMention is retired. Rebuild matcher for part_offers in Phase 4.",
  );
}

export function normalizePhoneText(text: string): string {
  return text.replace(/[\s\u3000]/g, "").toLowerCase();
}
