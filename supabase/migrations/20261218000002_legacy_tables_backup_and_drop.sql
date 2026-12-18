-- =============================================================================
-- 旧テーブル（phones / cases / marketplace_offers）のバックアップ・削除用
--
-- 【実行しない】このファイルは切り替え完了後の手順メモ兼スクリプト草案です。
-- 新スキーマ適用・データ投入・フロント切替・同期パイプライン移行が終わってから、
-- 手動で内容を確認したうえでに実行してください。自動マイグレーションに含めないこと。
-- =============================================================================

-- 1) バックアップ（同一プロジェクト内に legacy_* として複製）
--    必要なら事前に pg_dump でも可。
/*
create table public.legacy_phones as table public.phones;
create table public.legacy_cases as table public.cases;
create table public.legacy_marketplace_offers as table public.marketplace_offers;
*/

-- 2) 旧テーブル削除（依存順: offers → cases → phones）
--    ポリシー・インデックスは DROP TABLE に従う。
/*
drop table if exists public.marketplace_offers;
drop table if exists public.cases;
drop table if exists public.phones;
*/

-- 3) バックアップも不要になったら（任意）
/*
drop table if exists public.legacy_marketplace_offers;
drop table if exists public.legacy_cases;
drop table if exists public.legacy_phones;
*/
