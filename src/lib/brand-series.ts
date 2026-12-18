import type { CatalogDevice } from "@/lib/catalog";

/** シリーズ名の由来 */
export type SeriesSource = "name" | "model_prefix";

export type BrandSeriesGroup = {
  /** 表示名 */
  label: string;
  /** アンカー用 ID（URL フラグメント） */
  id: string;
  source: SeriesSource;
  devices: CatalogDevice[];
};

const BRAND_NAME_PREFIXES: Record<string, string[]> = {
  Braun: ["ブラウン", "Braun", "BRAUN"],
  Panasonic: ["パナソニック", "Panasonic", "PANASONIC"],
};

/**
 * devices.name からシリーズ名を抽出する。
 * 取れない場合は型番の先頭英字部分（例: BS / ES-LV）でグループ化する。
 */
export function resolveDeviceSeries(
  device: CatalogDevice,
): { label: string; source: SeriesSource } {
  let rest = device.name.trim();
  const prefixes = BRAND_NAME_PREFIXES[device.brand] ?? [device.brand];
  for (const prefix of prefixes) {
    if (rest.toLocaleLowerCase("en-US").startsWith(prefix.toLocaleLowerCase("en-US"))) {
      rest = rest.slice(prefix.length).trim();
      break;
    }
  }

  const modelNumber = device.model_number.trim();
  if (rest === modelNumber) {
    rest = "";
  } else if (rest.endsWith(modelNumber)) {
    rest = rest.slice(0, -modelNumber.length).trim();
  }

  if (rest) {
    return { label: rest, source: "name" };
  }

  const model = modelNumber.normalize("NFKC");
  const letterPrefix = model.match(/^([A-Za-z]+(?:-[A-Za-z]+)?)/);
  if (letterPrefix) {
    return { label: letterPrefix[1], source: "model_prefix" };
  }

  return { label: "その他", source: "model_prefix" };
}

/** アンカー用の安定 ID */
export function buildSeriesAnchorId(label: string): string {
  const slug = label
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[\s_・･·]+/g, "-")
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff-]+/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return `series-${slug || "other"}`;
}

function seriesSortKey(
  label: string,
  source: SeriesSource,
): [number, number, number, string] {
  if (label === "その他") return [3, 0, 0, label];
  const seriesMatch = label.match(/^シリーズ\s*(\d+)/i);
  if (seriesMatch) {
    return [0, -Number(seriesMatch[1]), 0, label];
  }
  // devices.name 由来を型番プレフィックスより先に
  if (source === "name") return [1, 0, 0, label];
  return [2, 0, 0, label];
}

export function groupDevicesBySeries(
  devices: CatalogDevice[],
): BrandSeriesGroup[] {
  const map = new Map<
    string,
    { label: string; source: SeriesSource; devices: CatalogDevice[] }
  >();

  for (const device of devices) {
    const { label, source } = resolveDeviceSeries(device);
    const existing = map.get(label);
    if (existing) {
      existing.devices.push(device);
      // name 由来を優先（同一ラベルで混在しない想定だが保険）
      if (source === "name") existing.source = "name";
    } else {
      map.set(label, { label, source, devices: [device] });
    }
  }

  const groups: BrandSeriesGroup[] = [...map.values()].map((group) => ({
    ...group,
    id: buildSeriesAnchorId(group.label),
    devices: [...group.devices].sort((a, b) =>
      a.model_number.localeCompare(b.model_number, "ja"),
    ),
  }));

  groups.sort((a, b) => {
    const ka = seriesSortKey(a.label, a.source);
    const kb = seriesSortKey(b.label, b.source);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] !== kb[1]) return ka[1] - kb[1];
    if (ka[2] !== kb[2]) return ka[2] - kb[2];
    return ka[3].localeCompare(kb[3], "ja");
  });

  return groups;
}
