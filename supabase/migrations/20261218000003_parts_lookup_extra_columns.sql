-- =============================================================================
-- parts-lookup 追加カラム
--   - device_parts.verified_at: 表示用の確認日（updated_at とは独立）
--   - parts.list_price / is_discontinued / interchange_group
--   - devices.is_new_model
-- 適用は手元の Supabase で行う（このリポジトリからは適用しない）
-- =============================================================================

alter table public.device_parts
  add column if not exists verified_at timestamptz;

comment on column public.device_parts.verified_at is
  '適合を人間が確認した日時。画面の確認日表示は updated_at ではなくこちらを使う';

alter table public.parts
  add column if not exists list_price integer,
  add column if not exists is_discontinued boolean not null default false,
  add column if not exists interchange_group text;

comment on column public.parts.list_price is
  'メーカー希望小売価格（税込）。オープン価格は null';
comment on column public.parts.is_discontinued is
  '生産終了品（在庫限り）';
comment on column public.parts.interchange_group is
  'メーカーが互換性ありとしているグループ名（例: outer_blade_es917x）';

alter table public.devices
  add column if not exists is_new_model boolean not null default false;

comment on column public.devices.is_new_model is
  'メーカー資料で新商品と表記されたもの';
