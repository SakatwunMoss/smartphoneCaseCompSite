/**
 * シリーズの表示名上書き。
 *
 * キーは `resolveDeviceSeries` が出す元ラベル（アンカー ID の元になる値）。
 * アンカー ID 自体は変更しないため、ホームからの `#series-...` リンクと
 * メーカーページの見出しがずれない。
 *
 * 例:
 * ```
 * Braun: { BS: "BSシリーズ（型番グループ）" }
 * ```
 */
export const SERIES_DISPLAY_LABELS: Record<string, Record<string, string>> = {
  // 表示名を直したいシリーズがあれば、ここにメーカー → 元ラベル → 表示名 を追加する
};

/** 表示用ラベル。未設定なら元ラベルをそのまま返す */
export function getSeriesDisplayLabel(brand: string, label: string): string {
  return SERIES_DISPLAY_LABELS[brand]?.[label] ?? label;
}
