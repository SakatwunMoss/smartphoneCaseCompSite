import type {
  DevicePartRole,
  PartAuthenticity,
  PartOfferSource,
} from "@/types/parts-db";

export const ROLE_LABELS: Record<DevicePartRole, string> = {
  outer_blade: "外刃",
  inner_blade: "内刃",
  blade_set: "セット刃",
  brush_head: "替えブラシ",
  nozzle: "ノズル",
  other: "その他",
};

export const AUTHENTICITY_LABELS: Record<PartAuthenticity, string> = {
  genuine: "純正",
  oem_compatible: "OEM互換",
  third_party: "サードパーティ",
};

export const OFFER_SOURCE_LABELS: Record<PartOfferSource, string> = {
  rakuten: "楽天市場",
  yahoo: "Yahoo!ショッピング",
  amazon: "Amazon",
  other: "その他",
};

export function roleLabel(role: DevicePartRole): string {
  return ROLE_LABELS[role] ?? role;
}

export function offerSourceLabel(source: PartOfferSource): string {
  return OFFER_SOURCE_LABELS[source] ?? source;
}
