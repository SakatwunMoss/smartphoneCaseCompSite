-- =============================================================================
-- Braun 対応: alias_type=variant / devices.has_variants /
--             device_type_numbers / part_successors
-- =============================================================================

-- -----------------------------------------------------------------------------
-- device_aliases: variant を追加
-- -----------------------------------------------------------------------------
alter table public.device_aliases
  drop constraint if exists device_aliases_alias_type_check;

alter table public.device_aliases
  add constraint device_aliases_alias_type_check check (
    alias_type in (
      'model_number',
      'color_variant',
      'variant',
      'retailer_sku',
      'other'
    )
  );

comment on column public.device_aliases.alias_type is
  'model_number / color_variant / variant（括弧サフィックス展開） / retailer_sku / other';

-- -----------------------------------------------------------------------------
-- devices.has_variants（「各種」表記の基本型番）
-- -----------------------------------------------------------------------------
alter table public.devices
  add column if not exists has_variants boolean not null default false;

comment on column public.devices.has_variants is
  'PDF で「各種」とある基本型番。検索時にハイフン区切りサフィックスを削って一致させる';

-- -----------------------------------------------------------------------------
-- device_type_numbers（ブラウンの本体タイプ番号）
-- -----------------------------------------------------------------------------
create table if not exists public.device_type_numbers (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  type_number text not null,
  device_id uuid not null references public.devices (id) on delete cascade,
  source_url text not null,
  created_at timestamptz not null default now(),
  constraint device_type_numbers_brand_type_device_key
    unique (brand, type_number, device_id),
  constraint device_type_numbers_source_url_nonempty
    check (length(trim(source_url)) > 0)
);

comment on table public.device_type_numbers is
  '本体のタイプ番号（ブラウン早見表の4桁など）。同一タイプに複数カードがあり得る';

create index if not exists device_type_numbers_type_number_idx
  on public.device_type_numbers (type_number);
create index if not exists device_type_numbers_device_id_idx
  on public.device_type_numbers (device_id);
create index if not exists device_type_numbers_brand_idx
  on public.device_type_numbers (brand);

alter table public.device_type_numbers enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'device_type_numbers'
      and policyname = 'device_type_numbers_select_public'
  ) then
    create policy device_type_numbers_select_public
      on public.device_type_numbers
      for select
      using (true);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- part_successors（廃番替刃 → 後継品）
-- old 側は parts に無くてもよい（検索案内用）
-- -----------------------------------------------------------------------------
create table if not exists public.part_successors (
  id uuid primary key default gen_random_uuid(),
  old_part_number text not null,
  old_brand text not null,
  successor_part_id uuid not null references public.parts (id) on delete cascade,
  source_url text not null,
  note text,
  created_at timestamptz not null default now(),
  constraint part_successors_old_brand_part_successor_key
    unique (old_brand, old_part_number, successor_part_id),
  constraint part_successors_source_url_nonempty
    check (length(trim(source_url)) > 0)
);

comment on table public.part_successors is
  '販売終了替刃の後継案内。old_part_number は parts 未登録でも可';

create index if not exists part_successors_old_part_number_idx
  on public.part_successors (old_brand, old_part_number);
create index if not exists part_successors_successor_part_id_idx
  on public.part_successors (successor_part_id);

alter table public.part_successors enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'part_successors'
      and policyname = 'part_successors_select_public'
  ) then
    create policy part_successors_select_public
      on public.part_successors
      for select
      using (true);
  end if;
end $$;
