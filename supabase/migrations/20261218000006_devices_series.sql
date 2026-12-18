-- devices.series: PDF 見出し由来のシリーズ名（推測・型番プレフィックスは使わない）
-- null = 見出しなし（UI では「その他のモデル」）

alter table public.devices
  add column if not exists series text;

comment on column public.devices.series is
  'シリーズ名（抽出元 PDF の見出し）。null は見出しなし（その他のモデル）';

create index if not exists devices_brand_series_idx
  on public.devices (brand, series);
