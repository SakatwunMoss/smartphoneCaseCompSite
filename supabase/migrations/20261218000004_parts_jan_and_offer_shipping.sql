-- =============================================================================
-- parts.jan_code / part_offers.is_shipping_free
-- 適用は手元の Supabase で行う（このリポジトリからは適用しない）
-- =============================================================================

alter table public.parts
  add column if not exists jan_code text;

comment on column public.parts.jan_code is
  'JANコード（13桁）。メーカー資料のバーコードから取得。未取得は null';

-- 既存行に重複が無い前提で unique（null は複数可）
create unique index if not exists parts_jan_code_key
  on public.parts (jan_code)
  where jan_code is not null;

alter table public.part_offers
  add column if not exists is_shipping_free boolean;

comment on column public.part_offers.is_shipping_free is
  '送料無料（または送料込み）かどうか。APIの postageFlag / shipping.code から判定。不明は null';
