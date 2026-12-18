/**
 * シリーズ表示・並び・アンカー用の設定。
 *
 * - キー（元ラベル）は devices.series の値（PDF 見出し由来）
 * - アンカー ID は SERIES_SLUGS / buildSeriesSlug で英数字化する
 */

/** series=null の機種をメーカーページでまとめる見出し */
export const OTHER_MODELS_LABEL = "その他のモデル";

/**
 * 表示名上書き（長すぎる・わかりにくい結合名など）。
 * キーは devices.series の生値。アンカー用 slug は生値側の SERIES_SLUGS を使う。
 */
export const SERIES_DISPLAY_LABELS: Record<string, Record<string, string>> = {
  Panasonic: {
    "ツインエクス・ツイントラベル・ツインダム": "ツインエクス・ツインダム",
    "リニアスムーサー3D・リニアスムーサー": "リニアスムーサー",
    "ラムダッシュ パームイン LITE・ラムダッシュ 3枚刃":
      "ラムダッシュ パームイン LITE / 3枚刃",
  },
};

/**
 * メーカーページでの優先順（先頭からこの順）。
 * ここに無いシリーズは機種数の多い順で後ろに並べる。
 * 「その他のモデル」は常に最後。
 */
export const SERIES_BRAND_ORDER: Record<string, string[]> = {
  Braun: [
    "NEVO",
    "シリーズ9",
    "シリーズ8",
    "シリーズ7",
    "シリーズ6",
    "シリーズ5",
    "シリーズ3",
    "Body & Face Groomer PRO X",
    "BRAUN mini",
    "BS型番の旧モデル",
  ],
  Panasonic: [
    "ラムダッシュ PRO 6枚刃",
    "ラムダッシュ PRO 5枚刃",
    "ラムダッシュ パームイン PRO 6枚刃",
    "ラムダッシュ パームイン 5枚刃",
    "ラムダッシュ 5枚刃",
    "ラムダッシュ 4枚刃",
    "ラムダッシュ 3枚刃",
    "ラムダッシュ パームイン LITE・ラムダッシュ 3枚刃",
    "メンズシェーバー 3枚刃",
    "メンズシェーバー 2枚刃",
    "メンズシェーバー 1枚刃",
    // 以降（スピンネット等）は機種数の多い順
  ],
};

/**
 * ホーム「シリーズから探す」に出すシリーズ（この順）。
 * データに無いものはスキップ。series=null は出さない。
 */
export const SERIES_HOME_ORDER: Record<string, string[]> = {
  Braun: [
    "NEVO",
    "シリーズ9",
    "シリーズ8",
    "シリーズ7",
    "シリーズ5",
    "シリーズ3",
  ],
  Panasonic: [
    "ラムダッシュ PRO 6枚刃",
    "ラムダッシュ PRO 5枚刃",
    "ラムダッシュ 5枚刃",
    "ラムダッシュ 3枚刃",
    "メンズシェーバー 3枚刃",
    "スピンネット",
  ],
};

/**
 * アンカー用 slug（`series-` 接頭辞なし）。
 * 未登録のシリーズは buildSeriesSlug のフォールバックを使う。
 */
export const SERIES_SLUGS: Record<string, string> = {
  シリーズ9: "9",
  シリーズ8: "8",
  シリーズ7: "7",
  シリーズ6: "6",
  シリーズ5: "5",
  シリーズ3: "3",
  NEVO: "nevo",
  "BRAUN mini": "braun-mini",
  "Body & Face Groomer PRO X": "body-face-groomer-pro-x",
  BS型番の旧モデル: "bs-legacy",
  [OTHER_MODELS_LABEL]: "other",
  "ラムダッシュ PRO 6枚刃": "lamdash-pro-6",
  "ラムダッシュ PRO 5枚刃": "lamdash-pro-5",
  "ラムダッシュ 5枚刃": "lamdash-5",
  "ラムダッシュ 4枚刃": "lamdash-4",
  "ラムダッシュ 3枚刃": "lamdash-3",
  "ラムダッシュ パームイン PRO 6枚刃": "lamdash-palmin-pro-6",
  "ラムダッシュ パームイン 5枚刃": "lamdash-palmin-5",
  "ラムダッシュ パームイン LITE・ラムダッシュ 3枚刃": "lamdash-palmin-lite-3",
  "メンズシェーバー 3枚刃": "mens-3",
  "メンズシェーバー 2枚刃": "mens-2",
  "メンズシェーバー 1枚刃": "mens-1",
  スピンネット: "spinnet",
  システムスムーサー: "system-smoother",
  システムスムーサーライト: "system-smoother-lite",
  スーパーレザー: "super-leather",
  カードシェーバー: "card-shaver",
  "ツインエクス マイルドツイン": "twin-ex-mild",
  "ツインエクス コンパクト": "twin-ex-compact",
  "ツインエクス・ツイントラベル・ツインダム": "twin-ex-twin-dam",
  "ツインエクス トラベル": "twin-ex-travel",
  "リニアスムーサー3D・リニアスムーサー": "linear-smoother",
};

/** 表示用ラベル。未設定なら元ラベルをそのまま返す */
export function getSeriesDisplayLabel(brand: string, label: string): string {
  return SERIES_DISPLAY_LABELS[brand]?.[label] ?? label;
}

/** アンカー用 slug 本体（series- 接頭辞なし） */
export function buildSeriesSlug(label: string): string {
  const mapped = SERIES_SLUGS[label];
  if (mapped) return mapped;

  const slug = label
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/シリーズ\s*/g, "series-")
    .replace(/ラムダッシュ/g, "lamdash")
    .replace(/パームイン/g, "palmin")
    .replace(/メンズシェーバー/g, "mens")
    .replace(/スピンネット/g, "spinnet")
    .replace(/枚刃/g, "")
    .replace(/[\s_・･·/&]+/g, "-")
    .replace(/[^a-z0-9-]+/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "other";
}
