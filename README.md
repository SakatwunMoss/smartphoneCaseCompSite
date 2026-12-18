# 家電消耗品・交換部品 逆引き

本体型番から純正の交換部品（シェーバー替刃など）を探し、希望小売価格・ショップ価格・1か月あたりコストを確認できる Next.js アプリです。

## 技術スタック

- Next.js (App Router)
- TypeScript
- Tailwind CSS
- Supabase（マスタ・オファー）

## セットアップ

```bash
npm install
cp .env.local.example .env.local   # Supabase / API キーを記入
```

## 開発

```bash
npm run dev
npm run lint
npm test
npm run build
```

## Seed（CSV → Supabase → 静的 JSON）

1. メーカー PDF などから下書きを作る（例: パナソニックシェーバー）

```bash
pip install -r scripts/extract/requirements.txt
python3 scripts/extract/panasonic-shaver.py
```

出力先: `data/seed/drafts/panasonic-shaver/`

- `devices.csv` / `parts.csv` / `device_parts.csv`
- `review.html` … 行画像と抽出結果の突合用
- `extract-report.md` … 件数・警告・要確認

PDF 本体は `data/sources/**/*.pdf` で gitignore（コミットしない）。

2. `review.html` を開き、正しければチェック → 「確認OKの行IDを JSON 出力」で `approved-rows.json` を保存

3. 確認済み行だけ seed 本体へマージ（`verified=true` / `verified_at=実行日時`）

```bash
npx tsx scripts/seed/promote-draft.ts \
  --draft data/seed/drafts/panasonic-shaver \
  --approved data/seed/drafts/panasonic-shaver/approved-rows.json
```

4. Supabase へ取り込み → カタログ書き出し

```bash
npm run seed:import:dry
npm run seed:import
npm run export:catalog
```

スキーマ変更（migration）はリポジトリの `supabase/migrations/` を参照し、Supabase 側へ手動適用してください。

### 追加カラム（migration `20261218000003_...`）

| カラム | 意味 |
| --- | --- |
| `device_parts.verified_at` | 画面の確認日（`updated_at` ではない） |
| `parts.list_price` | メーカー希望小売価格（税込）。オープン価格は null |
| `parts.is_discontinued` | 生産終了品 |
| `parts.interchange_group` | メーカー互換グループ |
| `devices.is_new_model` | メーカー資料の新商品 |

1か月あたりコストは、最安オファーがあればそれを、なければ `list_price` を使い、後者の場合は「希望小売価格ベース」と表示します。

## Google Analytics (GA4)

計測 ID は環境変数 `NEXT_PUBLIC_GA_ID` で管理します。`.env.local.example` と Vercel の Environment Variables を参照してください。
