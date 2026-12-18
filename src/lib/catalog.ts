import catalogData from "@/data/catalog.json";
import searchIndexData from "@/data/search-index.json";
import {
  buildBrandSlug,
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
  jan_code?: string | null;
  official_url: string | null;
  image_url: string | null;
  role: DevicePartRole;
  source_url: string;
  verified: boolean;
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
  /** PDF 見出し由来のシリーズ名。null は見出しなし（その他のモデル） */
  series: string | null;
  release_year: number | null;
  image_url: string | null;
  official_url: string | null;
  description: string | null;
  is_new_model: boolean;
  has_variants?: boolean;
  /** ブラウン等の本体タイプ番号 */
  type_numbers?: string[];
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
  /** タイプ番号（正規化済み）→ device_id 一覧 */
  type_number_to_device_ids?: Record<string, string[]>;
  /** 旧品番（正規化済み）→ 後継 part_id 一覧 */
  successor_part_number_to_part_ids?: Record<string, string[]>;
};

export type SearchMatchKind = "exact" | "prefix" | "partial" | "variant_fallback" | "type_number";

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

export type SuccessorSearchHit = {
  kind: "successor";
  match: SearchMatchKind;
  old_part_number: string;
  successor: CatalogPart;
};

export type SearchHit = DeviceSearchHit | PartSearchHit | SuccessorSearchHit;

/** export が書き出す正規化 JSON（devices は part_links のみ） */
type CatalogFilePartLink = {
  part_id: string;
  role: DevicePartRole;
  source_url: string;
  verified: boolean;
  verified_at: string | null;
  note: string | null;
  sort_order: number;
};

type CatalogFileDevice = Omit<CatalogDevice, "parts" | "series"> & {
  /** 旧 catalog.json には無い場合あり */
  series?: string | null;
  part_links?: CatalogFilePartLink[];
  /** 旧形式互換 */
  parts?: CatalogDevicePart[];
};

type CatalogFilePart = Omit<CatalogPart, "devices"> & {
  devices?: CatalogPartDevice[];
};

type CatalogFile = {
  generated_at: string;
  count: Catalog["count"];
  categories: CatalogCategory[];
  devices: CatalogFileDevice[];
  parts: CatalogFilePart[];
};

function hydrateCatalog(raw: CatalogFile): Catalog {
  const partsById = new Map(raw.parts.map((p) => [p.id, p]));

  // 旧形式（devices[].parts にフル埋め込み）ならそのまま使う
  const looksLegacy = raw.devices.some(
    (d) => Array.isArray(d.parts) && d.parts.length > 0 && !d.part_links,
  );
  if (looksLegacy) {
    return {
      generated_at: raw.generated_at,
      count: raw.count,
      categories: raw.categories,
      devices: raw.devices.map((d) => ({
        ...d,
        series: d.series ?? null,
        parts: d.parts ?? [],
      })),
      parts: raw.parts.map((p) => ({
        ...p,
        devices: p.devices ?? [],
      })),
    };
  }

  const devices: CatalogDevice[] = raw.devices.map((device) => {
    const links = device.part_links ?? [];
    const hydratedParts: CatalogDevicePart[] = [];
    for (const link of links) {
      const part = partsById.get(link.part_id);
      if (!part) continue;
      hydratedParts.push({
        id: part.id,
        category_id: part.category_id,
        brand: part.brand,
        part_number: part.part_number,
        normalized_part_number: part.normalized_part_number,
        slug: part.slug,
        name: part.name,
        part_type: part.part_type,
        authenticity: part.authenticity,
        replacement_interval_text: part.replacement_interval_text,
        replacement_interval_months: part.replacement_interval_months,
        list_price: part.list_price,
        is_discontinued: part.is_discontinued,
        interchange_group: part.interchange_group,
        jan_code: part.jan_code,
        official_url: part.official_url,
        image_url: part.image_url,
        role: link.role,
        source_url: link.source_url,
        verified: link.verified,
        verified_at: link.verified_at,
        note: link.note,
        sort_order: link.sort_order,
        offers: part.offers,
      });
    }
    hydratedParts.sort(
      (a, b) =>
        a.sort_order - b.sort_order || a.name.localeCompare(b.name, "ja"),
    );

    const { part_links: _links, parts: _legacyParts, ...rest } = device;
    return {
      ...rest,
      series: rest.series ?? null,
      parts: hydratedParts,
    };
  });

  const devicesById = new Map(devices.map((d) => [d.id, d]));
  type LinkWithDevice = CatalogFilePartLink & { device_id: string };
  const linksByPart = new Map<string, LinkWithDevice[]>();
  for (const device of raw.devices) {
    for (const link of device.part_links ?? []) {
      const list = linksByPart.get(link.part_id) ?? [];
      list.push({ ...link, device_id: device.id });
      linksByPart.set(link.part_id, list);
    }
  }

  const parts: CatalogPart[] = raw.parts.map((part) => {
    const linked: CatalogPartDevice[] = [];
    for (const link of linksByPart.get(part.id) ?? []) {
      const device = devicesById.get(link.device_id);
      if (!device) continue;
      linked.push({
        id: device.id,
        slug: device.slug,
        brand: device.brand,
        model_number: device.model_number,
        name: device.name,
        category_id: device.category_id,
        is_new_model: device.is_new_model,
        role: link.role,
        source_url: link.source_url,
        verified: link.verified,
        verified_at: link.verified_at,
        note: link.note,
        sort_order: link.sort_order,
      });
    }
    linked.sort(
      (a, b) =>
        a.brand.localeCompare(b.brand, "ja") ||
        a.model_number.localeCompare(b.model_number, "ja"),
    );

    const { devices: _legacyDevices, ...rest } = part;
    return { ...rest, devices: linked };
  });

  return {
    generated_at: raw.generated_at,
    count: raw.count,
    categories: raw.categories,
    devices,
    parts,
  };
}

const catalog = hydrateCatalog(catalogData as CatalogFile);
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

/** データがあるカテゴリのみ（export 側でも絞っているが保険） */
export function getAllCategories(): CatalogCategory[] {
  return [...catalog.categories]
    .filter((c) => getDevicesByCategory(c.slug).length > 0 || getPartsByCategory(c.slug).length > 0)
    .sort(
      (a, b) =>
        a.sort_order - b.sort_order || a.name.localeCompare(b.name, "ja"),
    );
}

export function getCategory(slug: string): CatalogCategory | null {
  const category = categoriesBySlug.get(slug) ?? null;
  if (!category) return null;
  if (
    getDevicesByCategory(slug).length === 0 &&
    getPartsByCategory(slug).length === 0
  ) {
    return null;
  }
  return category;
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

export function getPartsByCategory(categorySlug: string): CatalogPart[] {
  return catalog.parts.filter((p) => p.category?.slug === categorySlug);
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

export function getPartsByBrand(brand: string): CatalogPart[] {
  return catalog.parts
    .filter((p) => p.brand === brand)
    .sort((a, b) => a.part_number.localeCompare(b.part_number, "ja"));
}

/** slug（例: braun）からメーカー名を解決。見つからなければ null */
export function getBrandBySlug(slug: string): string | null {
  const needle = slug.trim().toLocaleLowerCase("en-US");
  if (!needle) return null;
  for (const brand of getBrands()) {
    if (buildBrandSlug(brand) === needle) return brand;
  }
  return null;
}

export function getStaticDeviceParams(): { slug: string }[] {
  return catalog.devices.map((d) => ({ slug: d.slug }));
}

export function getStaticPartParams(): { slug: string }[] {
  return catalog.parts.map((p) => ({ slug: p.slug }));
}

export function getStaticCategoryParams(): { slug: string }[] {
  return getAllCategories().map((c) => ({ slug: c.slug }));
}

export function getStaticBrandParams(): { slug: string }[] {
  return getBrands().map((brand) => ({ slug: buildBrandSlug(brand) }));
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

function stripHyphenSuffixes(raw: string): string[] {
  const parts = raw
    .normalize("NFKC")
    .trim()
    .split(/-+/)
    .filter(Boolean);
  if (parts.length <= 1) return [];
  const out: string[] = [];
  for (let i = parts.length - 1; i >= 1; i--) {
    out.push(parts.slice(0, i).join("-"));
  }
  return out;
}

/**
 * 型番検索。完全一致 → 前方一致 → 部分一致の順。
 * 4桁数字はタイプ番号としても検索。
 * 本体エイリアスで 0 件なら has_variants フォールバック、部品品番、後継品番の順。
 */
export function searchByModelNumber(query: string): SearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const deviceNeedle = normalizeModelNumber(trimmed);
  const partNeedle = normalizePartNumber(trimmed);

  // タイプ番号（数字4桁）
  if (/^\d{4}$/.test(trimmed)) {
    const ids =
      searchIndex.type_number_to_device_ids?.[deviceNeedle] ??
      searchIndex.type_number_to_device_ids?.[trimmed] ??
      [];
    const typeHits: DeviceSearchHit[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      const device = devicesById.get(id);
      if (device) {
        typeHits.push({ kind: "device", match: "type_number", device });
        seen.add(id);
      }
    }
    if (typeHits.length > 0) {
      return typeHits;
    }
  }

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

  // has_variants フォールバック: 3010s-BT → 3010s
  for (const candidate of stripHyphenSuffixes(trimmed)) {
    const needle = normalizeModelNumber(candidate);
    const id = searchIndex.alias_to_device_id[needle];
    if (!id) continue;
    const device = devicesById.get(id);
    if (device?.has_variants) {
      return [{ kind: "device", match: "variant_fallback", device }];
    }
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

  if (partHits.length > 0) {
    return partHits;
  }

  // 後継品（parts 未登録の旧品番でも案内）
  const successorIds =
    searchIndex.successor_part_number_to_part_ids?.[partNeedle] ?? [];
  const successorHits: SuccessorSearchHit[] = [];
  for (const id of successorIds) {
    const successor = partsById.get(id);
    if (successor) {
      successorHits.push({
        kind: "successor",
        match: "exact",
        old_part_number: trimmed,
        successor,
      });
    }
  }

  return successorHits;
}
