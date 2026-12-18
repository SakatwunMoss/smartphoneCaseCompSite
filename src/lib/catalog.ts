import catalogData from "@/data/catalog.json";
import searchIndexData from "@/data/search-index.json";
import {
  normalizeModelNumber,
  normalizePartNumber,
} from "@/lib/normalize-model-number";
import type {
  AliasType,
  Category,
  DevicePartRole,
  PartAuthenticity,
  PartOffer,
  PartOfferSource,
} from "@/types/parts-db";

export type CatalogCategory = Pick<Category, "id" | "slug" | "name" | "sort_order">;

export type CatalogAlias = {
  id: string;
  alias: string;
  normalized_alias: string;
  alias_type: AliasType;
};

export type CatalogOffer = {
  id: string;
  part_id: string;
  source: PartOfferSource;
  item_code: string;
  name: string;
  brand: string | null;
  price: number;
  url: string;
  image_url: string | null;
  review_count: number | null;
  review_rate: number | null;
  /** export 前の旧 catalog では欠けることがある */
  is_shipping_free?: boolean | null;
  fetched_at: string;
};

export type CatalogDevicePart = {
  id: string;
  category_id: string;
  brand: string;
  part_number: string;
  normalized_part_number: string;
  slug: string;
  name: string;
  part_type: DevicePartRole;
  authenticity: PartAuthenticity;
  replacement_interval_text: string | null;
  replacement_interval_months: number | null;
  list_price: number | null;
  is_discontinued: boolean;
  interchange_group: string | null;
  /** export 前の旧 catalog では欠けることがある */
  jan_code?: string | null;
  official_url: string | null;
  image_url: string | null;
  role: DevicePartRole;
  source_url: string;
  verified: boolean;
  /** device_parts.verified_at */
  verified_at: string | null;
  note: string | null;
  sort_order: number;
  offers: CatalogOffer[];
};

export type CatalogDevice = {
  id: string;
  category_id: string;
  brand: string;
  model_number: string;
  normalized_model_number: string;
  slug: string;
  name: string;
  release_year: number | null;
  image_url: string | null;
  official_url: string | null;
  description: string | null;
  is_new_model: boolean;
  created_at: string;
  updated_at: string;
  category: Pick<Category, "id" | "slug" | "name"> | null;
  aliases: CatalogAlias[];
  parts: CatalogDevicePart[];
};

export type CatalogPartDevice = {
  id: string;
  slug: string;
  brand: string;
  model_number: string;
  name: string;
  category_id: string;
  is_new_model: boolean;
  role: DevicePartRole;
  source_url: string;
  verified: boolean;
  verified_at: string | null;
  note: string | null;
  sort_order: number;
};

export type CatalogPart = {
  id: string;
  category_id: string;
  brand: string;
  part_number: string;
  normalized_part_number: string;
  slug: string;
  name: string;
  part_type: DevicePartRole;
  authenticity: PartAuthenticity;
  replacement_interval_text: string | null;
  replacement_interval_months: number | null;
  list_price: number | null;
  is_discontinued: boolean;
  interchange_group: string | null;
  /** export 前の旧 catalog では欠けることがある */
  jan_code?: string | null;
  official_url: string | null;
  image_url: string | null;
  created_at: string;
  updated_at: string;
  category: Pick<Category, "id" | "slug" | "name"> | null;
  devices: CatalogPartDevice[];
  offers: CatalogOffer[];
};

export type MonthlyCostBasis = "offer" | "list_price";

export type MonthlyCost = {
  amount: number;
  basis: MonthlyCostBasis;
  unitPrice: number;
};

export type Catalog = {
  generated_at: string;
  count: {
    categories: number;
    devices: number;
    parts: number;
    device_parts: number;
    part_offers: number;
  };
  categories: CatalogCategory[];
  devices: CatalogDevice[];
  parts: CatalogPart[];
};

export type SearchIndex = {
  generated_at: string;
  alias_to_device_id: Record<string, string>;
  part_number_to_part_id: Record<string, string>;
};

export type SearchMatchKind = "exact" | "prefix" | "partial";

export type DeviceSearchHit = {
  kind: "device";
  match: SearchMatchKind;
  device: CatalogDevice;
};

export type PartSearchHit = {
  kind: "part";
  match: SearchMatchKind;
  part: CatalogPart;
};

export type SearchHit = DeviceSearchHit | PartSearchHit;

const catalog = catalogData as Catalog;
const searchIndex = searchIndexData as SearchIndex;

const devicesById = new Map(catalog.devices.map((d) => [d.id, d]));
const devicesBySlug = new Map(catalog.devices.map((d) => [d.slug, d]));
const partsById = new Map(catalog.parts.map((p) => [p.id, p]));
const partsBySlug = new Map(catalog.parts.map((p) => [p.slug, p]));
const categoriesBySlug = new Map(catalog.categories.map((c) => [c.slug, c]));

export function getCatalogGeneratedAt(): string {
  return catalog.generated_at;
}

export function getCatalogCounts(): Catalog["count"] {
  return catalog.count;
}

export function getAllCategories(): CatalogCategory[] {
  return [...catalog.categories].sort(
    (a, b) =>
      a.sort_order - b.sort_order || a.name.localeCompare(b.name, "ja"),
  );
}

export function getCategory(slug: string): CatalogCategory | null {
  return categoriesBySlug.get(slug) ?? null;
}

export function getAllDevices(): CatalogDevice[] {
  return catalog.devices;
}

export function getDevice(slug: string): CatalogDevice | null {
  return devicesBySlug.get(slug) ?? null;
}

export function getDeviceById(id: string): CatalogDevice | null {
  return devicesById.get(id) ?? null;
}

export function getAllParts(): CatalogPart[] {
  return catalog.parts;
}

export function getPart(slug: string): CatalogPart | null {
  return partsBySlug.get(slug) ?? null;
}

export function getPartById(id: string): CatalogPart | null {
  return partsById.get(id) ?? null;
}

export function getDevicesByCategory(categorySlug: string): CatalogDevice[] {
  return catalog.devices
    .filter((d) => d.category?.slug === categorySlug)
    .sort(
      (a, b) =>
        a.brand.localeCompare(b.brand, "ja") ||
        a.model_number.localeCompare(b.model_number, "ja"),
    );
}

export function getBrands(categorySlug?: string): string[] {
  const devices = categorySlug
    ? getDevicesByCategory(categorySlug)
    : catalog.devices;
  return [...new Set(devices.map((d) => d.brand))].sort((a, b) =>
    a.localeCompare(b, "ja"),
  );
}

export function getDevicesByBrand(brand: string): CatalogDevice[] {
  return catalog.devices
    .filter((d) => d.brand === brand)
    .sort((a, b) => a.model_number.localeCompare(b.model_number, "ja"));
}

export function getStaticDeviceParams(): { slug: string }[] {
  return catalog.devices.map((d) => ({ slug: d.slug }));
}

export function getStaticPartParams(): { slug: string }[] {
  return catalog.parts.map((p) => ({ slug: p.slug }));
}

export function getStaticCategoryParams(): { slug: string }[] {
  return catalog.categories.map((c) => ({ slug: c.slug }));
}

/** 最安価格。オファーが無い場合は null */
export function getLowestOfferPrice(
  offers: Pick<PartOffer, "price">[],
): number | null {
  if (offers.length === 0) return null;
  let min = offers[0].price;
  for (let i = 1; i < offers.length; i++) {
    if (offers[i].price < min) min = offers[i].price;
  }
  return min;
}

/**
 * 1か月あたりコスト = 単価 ÷ replacement_interval_months。
 * 単価は最安オファーがあればそれ、なければ list_price（希望小売価格ベース）。
 */
export function getMonthlyCost(
  offers: Pick<PartOffer, "price">[],
  replacementIntervalMonths: number | null | undefined,
  listPrice?: number | null,
): MonthlyCost | null {
  if (
    replacementIntervalMonths == null ||
    replacementIntervalMonths <= 0
  ) {
    return null;
  }
  const lowest = getLowestOfferPrice(offers);
  if (lowest != null) {
    return {
      amount: lowest / replacementIntervalMonths,
      basis: "offer",
      unitPrice: lowest,
    };
  }
  if (listPrice != null && listPrice > 0) {
    return {
      amount: listPrice / replacementIntervalMonths,
      basis: "list_price",
      unitPrice: listPrice,
    };
  }
  return null;
}

/** 同じ interchange_group の他品番（自分自身は除く） */
export function getInterchangeableParts(part: CatalogPart): CatalogPart[] {
  const group = part.interchange_group?.trim();
  if (!group) return [];
  return catalog.parts
    .filter(
      (p) =>
        p.id !== part.id &&
        p.interchange_group?.trim() === group &&
        p.brand === part.brand,
    )
    .sort((a, b) => a.part_number.localeCompare(b.part_number, "ja"));
}

type RankedId = { id: string; match: SearchMatchKind };

function rankNormalizedKeys(
  needle: string,
  keyToId: Record<string, string>,
): RankedId[] {
  if (!needle) return [];

  const exact: RankedId[] = [];
  const prefix: RankedId[] = [];
  const partial: RankedId[] = [];
  const seen = new Set<string>();

  const exactId = keyToId[needle];
  if (exactId) {
    exact.push({ id: exactId, match: "exact" });
    seen.add(exactId);
  }

  for (const [key, id] of Object.entries(keyToId)) {
    if (seen.has(id)) continue;
    if (key.startsWith(needle)) {
      prefix.push({ id, match: "prefix" });
      seen.add(id);
    }
  }

  for (const [key, id] of Object.entries(keyToId)) {
    if (seen.has(id)) continue;
    if (key.includes(needle)) {
      partial.push({ id, match: "partial" });
      seen.add(id);
    }
  }

  return [...exact, ...prefix, ...partial];
}

/**
 * 型番検索。完全一致 → 前方一致 → 部分一致の順。
 * 本体エイリアスで 0 件なら部品品番でも同様に検索する。
 */
export function searchByModelNumber(query: string): SearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const deviceNeedle = normalizeModelNumber(trimmed);
  const partNeedle = normalizePartNumber(trimmed);

  const deviceHits: DeviceSearchHit[] = [];
  for (const ranked of rankNormalizedKeys(
    deviceNeedle,
    searchIndex.alias_to_device_id,
  )) {
    const device = devicesById.get(ranked.id);
    if (device) {
      deviceHits.push({ kind: "device", match: ranked.match, device });
    }
  }

  if (deviceHits.length > 0) {
    return deviceHits;
  }

  const partHits: PartSearchHit[] = [];
  for (const ranked of rankNormalizedKeys(
    partNeedle,
    searchIndex.part_number_to_part_id,
  )) {
    const part = partsById.get(ranked.id);
    if (part) {
      partHits.push({ kind: "part", match: ranked.match, part });
    }
  }

  return partHits;
}
