import Link from "next/link";
import type { Metadata } from "next";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { buildPageMetadata } from "@/lib/metadata";
import { SITE_NAME } from "@/lib/site";

export const metadata: Metadata = buildPageMetadata({
  title: "型番の探し方",
  description: `シェーバー・電動歯ブラシの本体型番の見つけ方。${SITE_NAME}での検索に使う型番の確認方法です。`,
  path: "/guide",
});

export default function GuidePage() {
  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: "型番の探し方", href: "/guide" },
          ]}
        />

        <h1 className="mb-3 text-3xl font-semibold tracking-tight text-gray-900">
          型番の探し方
        </h1>
        <p className="mb-8 text-sm leading-relaxed text-gray-600">
          交換部品を正確に探すには、本体に書かれた型番が必要です。よくある確認場所をまとめました。
        </p>

        <div className="space-y-8 text-sm leading-relaxed text-gray-600">
          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              シェーバーの場合
            </h2>
            <ul className="list-inside list-disc space-y-2">
              <li>本体の背面・底面のシールや刻印</li>
              <li>取扱説明書の表紙・仕様ページ</li>
              <li>購入時の箱に印刷された型番（例: ES-LV9N）</li>
            </ul>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              電動歯ブラシの場合
            </h2>
            <ul className="list-inside list-disc space-y-2">
              <li>本体ハンドルの側面・底面の刻印</li>
              <li>充電台やケースに貼られたシール</li>
              <li>取扱説明書・保証書の型番欄（例: EW-DL23）</li>
            </ul>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              検索のコツ
            </h2>
            <ul className="list-inside list-disc space-y-2">
              <li>ハイフンや空白の有無は自動で正規化して照合します</li>
              <li>色違いの末尾記号がある場合は、そのまま入力してみてください</li>
              <li>本体型番で見つからないときは、部品の品番でも検索できます</li>
              <li>
                ブラウンはシェーバー本体のタイプ番号（4桁の数字）でも探せます
              </li>
            </ul>
          </section>
        </div>

        <p className="mt-10 text-sm text-gray-600">
          型番がわかったら{" "}
          <Link
            href="/"
            className="font-medium text-orange-600 underline-offset-2 hover:underline"
          >
            トップの検索
          </Link>
          からお試しください。
        </p>
      </main>
    </div>
  );
}
