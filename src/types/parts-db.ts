/**
 * 家電消耗品・交換部品逆引き用の新スキーマ型。
 * 旧 phones / cases / marketplace_offers 型（database.ts）は切り替え完了まで残す。
 */

export type AliasType =
  | "model_number"
  | "color_variant"
  | "variant"
  | "retailer_sku"
  | "other";

export type PartAuthenticity = "genuine" | "oem_compatible" | "third_party";

export type DevicePartRole =
  | "outer_blade"
  | "inner_blade"
  | "blade_set"
  | "brush_head"
  | "nozzle"
  | "other";

export type PartOfferSource = "rakuten" | "yahoo" | "amazon" | "other";

export type Category = {
  id: string;
  slug: string;
  name: string;
  sort_order: number;
};

export type Device = {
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
  /** メーカー資料で新商品と表記されたもの */
  is_new_model: boolean;
  /** PDF で「各種」とある基本型番。検索時にサフィックスを削って一致させる */
  has_variants: boolean;
  created_at: string;
  updated_at: string;
};

export type DeviceTypeNumber = {
  id: string;
  brand: string;
  type_number: string;
  device_id: string;
  source_url: string;
  created_at: string;
};

export type PartSuccessor = {
  id: string;
  old_part_number: string;
  old_brand: string;
  successor_part_id: string;
  source_url: string;
  note: string | null;
  created_at: string;
};

export type DeviceAlias = {
  id: string;
  device_id: string;
  alias: string;
  normalized_alias: string;
  alias_type: AliasType;
};

export type Part = {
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
  /** メーカー希望小売価格（税込）。オープン価格は null */
  list_price: number | null;
  /** 生産終了品（在庫限り） */
  is_discontinued: boolean;
  /** メーカーが互換性ありとしているグループ名 */
  interchange_group: string | null;
  /** JANコード（13桁）。未取得は null */
  jan_code: string | null;
  official_url: string | null;
  image_url: string | null;
  created_at: string;
  updated_at: string;
};

export type DevicePart = {
  id: string;
  device_id: string;
  part_id: string;
  role: DevicePartRole;
  /** メーカー公式の適合出典 URL（必須） */
  source_url: string;
  verified: boolean;
  /** 適合を人間が確認した日時（画面の確認日はこちら） */
  verified_at: string | null;
  note: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type PartOffer = {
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
  /** 送料無料（または送料込み）。不明は null */
  is_shipping_free: boolean | null;
  fetched_at: string;
};

export type PartsDatabase = {
  public: {
    Tables: {
      categories: {
        Row: Category;
        Insert: Omit<Category, "id"> & { id?: string };
        Update: Partial<Omit<Category, "id">>;
      };
      devices: {
        Row: Device;
        Insert: Omit<Device, "id" | "created_at" | "updated_at"> & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<Device, "id">>;
      };
      device_aliases: {
        Row: DeviceAlias;
        Insert: Omit<DeviceAlias, "id"> & { id?: string };
        Update: Partial<Omit<DeviceAlias, "id">>;
      };
      parts: {
        Row: Part;
        Insert: Omit<Part, "id" | "created_at" | "updated_at"> & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<Part, "id">>;
      };
      device_parts: {
        Row: DevicePart;
        Insert: Omit<DevicePart, "id" | "created_at" | "updated_at"> & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<DevicePart, "id">>;
      };
      part_offers: {
        Row: PartOffer;
        Insert: Omit<PartOffer, "id"> & { id?: string };
        Update: Partial<Omit<PartOffer, "id">>;
      };
    };
  };
};
