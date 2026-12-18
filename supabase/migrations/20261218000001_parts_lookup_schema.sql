-- =============================================================================
-- 家電消耗品・交換部品逆引きサイト用スキーマ（新規テーブル）
--
-- 適用タイミング: 切り替え準備が整ってから（この PR / ブランチでは適用しない）
-- 旧 phones / cases / marketplace_offers とは名前が衝突しない。
--
-- 列挙値は PostgreSQL ENUM ではなく CHECK 制約を採用:
--   - 初期は値の追加・見直しが頻繁に起きうる
--   - ENUM は値の削除や並べ替えが ALTER TYPE になり運用コストが高い
--   - CHECK なら ALTER TABLE で制約を差し替えやすく、ダンプ互換も単純
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- categories
-- -----------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  sort_order integer not null default 0,
  constraint categories_slug_key unique (slug)
);

comment on table public.categories is '家電カテゴリ（シェーバー、電動歯ブラシ等）';

-- -----------------------------------------------------------------------------
-- devices（本体）
-- -----------------------------------------------------------------------------
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories (id) on delete restrict,
  brand text not null,
  model_number text not null,
  normalized_model_number text not null,
  slug text not null,
  name text not null,
  release_year integer,
  image_url text,
  official_url text,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint devices_slug_key unique (slug)
);

comment on table public.devices is '家電本体。色違いは別行にせず device_aliases で吸収する';
comment on column public.devices.normalized_model_number is
  'normalizeModelNumber 適用後。例: KI-RS50 → kirs50 / ＥＳ９０１３ → es9013';

create index devices_normalized_model_number_idx
  on public.devices (normalized_model_number);
create index devices_category_id_idx on public.devices (category_id);
create index devices_brand_idx on public.devices (brand);

-- -----------------------------------------------------------------------------
-- device_aliases（型番ゆれ・色違い・販路 SKU）
-- devices.model_number 自身も必ず alias_type = model_number で登録する運用
-- -----------------------------------------------------------------------------
create table public.device_aliases (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  alias text not null,
  normalized_alias text not null,
  alias_type text not null,
  constraint device_aliases_normalized_alias_key unique (normalized_alias),
  constraint device_aliases_alias_type_check check (
    alias_type in ('model_number', 'color_variant', 'retailer_sku', 'other')
  )
);

comment on table public.device_aliases is
  '型番検索用エイリアス。normalized_alias はグローバル一意（検索衝突防止）';
comment on column public.device_aliases.normalized_alias is
  '正規化例: ES-LV9N → eslv9n / ＥＳ９０１３ → es9013 / EW-DL23 → ewdl23';

create index device_aliases_device_id_idx on public.device_aliases (device_id);
-- normalized_alias は UNIQUE 制約によりインデックス済み

-- -----------------------------------------------------------------------------
-- parts（消耗品・交換部品）
-- 初期掲載は authenticity = genuine のみ
-- -----------------------------------------------------------------------------
create table public.parts (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories (id) on delete restrict,
  brand text not null,
  part_number text not null,
  normalized_part_number text not null,
  slug text not null,
  name text not null,
  part_type text not null,
  authenticity text not null default 'genuine',
  replacement_interval_text text,
  replacement_interval_months integer,
  official_url text,
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint parts_slug_key unique (slug),
  constraint parts_brand_part_number_key unique (brand, part_number),
  constraint parts_part_type_check check (
    part_type in (
      'outer_blade',
      'inner_blade',
      'blade_set',
      'brush_head',
      'nozzle',
      'other'
    )
  ),
  constraint parts_authenticity_check check (
    authenticity in ('genuine', 'oem_compatible', 'third_party')
  )
);

comment on table public.parts is '消耗品・交換部品マスタ。初期は純正(genuine)のみ掲載';
comment on column public.parts.normalized_part_number is
  'normalizePartNumber 適用後。本体型番と同じ正規化ルール';

create index parts_normalized_part_number_idx
  on public.parts (normalized_part_number);
create index parts_category_id_idx on public.parts (category_id);
create index parts_brand_idx on public.parts (brand);

-- -----------------------------------------------------------------------------
-- device_parts（適合・多対多）
-- source_url はメーカー公式の出典を必須とする
-- -----------------------------------------------------------------------------
create table public.device_parts (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  part_id uuid not null references public.parts (id) on delete cascade,
  role text not null,
  source_url text not null,
  verified boolean not null default false,
  note text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint device_parts_device_id_part_id_key unique (device_id, part_id),
  constraint device_parts_role_check check (
    role in (
      'outer_blade',
      'inner_blade',
      'blade_set',
      'brush_head',
      'nozzle',
      'other'
    )
  ),
  constraint device_parts_source_url_nonempty check (length(trim(source_url)) > 0)
);

comment on table public.device_parts is
  '本体と部品の適合関係。source_url はメーカー公式ページ必須';
comment on column public.device_parts.role is
  'outer_blade(外刃) / inner_blade(内刃) / blade_set(セット刃) / brush_head(替えブラシ) / nozzle(ノズル・アタッチメント) / other';

create index device_parts_device_id_idx on public.device_parts (device_id);
create index device_parts_part_id_idx on public.device_parts (part_id);

-- -----------------------------------------------------------------------------
-- part_offers（旧 marketplace_offers の部品版）
-- -----------------------------------------------------------------------------
create table public.part_offers (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.parts (id) on delete cascade,
  source text not null,
  item_code text not null,
  name text not null,
  brand text,
  price integer not null,
  url text not null,
  image_url text,
  review_count integer,
  review_rate numeric,
  fetched_at timestamptz not null default now(),
  constraint part_offers_part_id_source_item_code_key
    unique (part_id, source, item_code),
  constraint part_offers_source_check check (
    source in ('rakuten', 'yahoo', 'amazon', 'other')
  )
);

comment on table public.part_offers is
  '楽天/Yahoo/Amazon等のオファー。upsert キーは (part_id, source, item_code)';

create index part_offers_part_id_idx on public.part_offers (part_id);
create index part_offers_source_idx on public.part_offers (source);

-- -----------------------------------------------------------------------------
-- RLS: 全テーブル有効。SELECT は公開。書き込みポリシーなし（service role 前提）
-- -----------------------------------------------------------------------------
alter table public.categories enable row level security;
alter table public.devices enable row level security;
alter table public.device_aliases enable row level security;
alter table public.parts enable row level security;
alter table public.device_parts enable row level security;
alter table public.part_offers enable row level security;

create policy "Public read access" on public.categories
  for select to public using (true);

create policy "Public read access" on public.devices
  for select to public using (true);

create policy "Public read access" on public.device_aliases
  for select to public using (true);

create policy "Public read access" on public.parts
  for select to public using (true);

create policy "Public read access" on public.device_parts
  for select to public using (true);

create policy "Public read access" on public.part_offers
  for select to public using (true);
