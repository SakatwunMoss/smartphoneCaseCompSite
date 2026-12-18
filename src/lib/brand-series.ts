import type { CatalogDevice } from "@/lib/catalog";
import { buildBrandSlug } from "@/lib/normalize-model-number";
import {
  OTHER_MODELS_LABEL,
  SERIES_BRAND_ORDER,
  SERIES_HOME_ORDER,
  buildSeriesSlug,
  getSeriesDisplayLabel,
} from "@/lib/series-labels";

export type BrandSeriesGroup = {
  /** devices.series の生値。null グループは OTHER_MODELS_LABEL */
  label: string;
  /** 画面表示用（series-labels の上書きを反映） */
  displayLabel: string;
  /** アンカー用 ID（英数字 slug） */
  id: string;
  /** series=null の「その他のモデル」か */
  isOther: boolean;
  devices: CatalogDevice[];
};

export type HomeSeriesChip = {
  label: string;
  id: string;
  deviceCount: number;
};

export type HomeBrandSeries = {
  brand: string;
  brandSlug: string;
  series: HomeSeriesChip[];
  /** ホーム掲載以外のシリーズがあるか */
  hasMore: boolean;
};

/** アンカー用の安定 ID（例: series-9, series-lamdash-5） */
export function buildSeriesAnchorId(label: string): string {
  return `series-${buildSeriesSlug(label)}`;
}

function deviceSeriesKey(device: CatalogDevice): string | null {
  const raw = device.series;
  if (raw == null) return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

/**
 * devices.series でグループ化する。
 * null / 空は「その他のモデル」として最後にまとめる。
 * name 推測や型番プレフィックスは使わない。
 */
export function groupDevicesBySeries(
  devices: CatalogDevice[],
): BrandSeriesGroup[] {
  const map = new Map<string | null, CatalogDevice[]>();

  for (const device of devices) {
    const key = deviceSeriesKey(device);
    const bucket = map.get(key);
    if (bucket) bucket.push(device);
    else map.set(key, [device]);
  }

  const brand = devices[0]?.brand ?? "";
  const configured = SERIES_BRAND_ORDER[brand] ?? [];
  const configuredIndex = new Map(configured.map((label, i) => [label, i]));

  const namedKeys = [...map.keys()].filter((k): k is string => k != null);
  namedKeys.sort((a, b) => {
    const ia = configuredIndex.has(a) ? configuredIndex.get(a)! : 1000;
    const ib = configuredIndex.has(b) ? configuredIndex.get(b)! : 1000;
    if (ia !== ib) return ia - ib;
    const ca = map.get(a)?.length ?? 0;
    const cb = map.get(b)?.length ?? 0;
    if (ca !== cb) return cb - ca;
    return a.localeCompare(b, "ja");
  });

  const orderedKeys: Array<string | null> = [...namedKeys];
  if (map.has(null)) orderedKeys.push(null);

  return orderedKeys.map((key) => {
    const list = map.get(key) ?? [];
    const isOther = key == null;
    const label = isOther ? OTHER_MODELS_LABEL : key;
    return {
      label,
      displayLabel: isOther
        ? OTHER_MODELS_LABEL
        : getSeriesDisplayLabel(brand, label),
      id: buildSeriesAnchorId(label),
      isOther,
      devices: [...list].sort((a, b) =>
        a.model_number.localeCompare(b.model_number, "ja"),
      ),
    };
  });
}

/**
 * ホーム用: SERIES_HOME_ORDER にあるシリーズだけをその順で返す。
 * series=null は出さない。
 */
export function buildHomeBrandSeries(
  brands: string[],
  devicesByBrand: (brand: string) => CatalogDevice[],
): HomeBrandSeries[] {
  return brands
    .map((brand) => {
      const groups = groupDevicesBySeries(devicesByBrand(brand)).filter(
        (g) => !g.isOther,
      );
      const byLabel = new Map(groups.map((g) => [g.label, g]));
      const homeOrder = SERIES_HOME_ORDER[brand] ?? [];
      const series = homeOrder
        .map((label) => byLabel.get(label))
        .filter((g): g is BrandSeriesGroup => Boolean(g))
        .map((group) => ({
          label: group.displayLabel,
          id: group.id,
          deviceCount: group.devices.length,
        }));
      return {
        brand,
        brandSlug: buildBrandSlug(brand),
        series,
        hasMore: groups.length > series.length,
      };
    })
    .filter((entry) => entry.series.length > 0);
}
