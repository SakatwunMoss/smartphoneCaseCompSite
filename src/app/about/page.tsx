import type { Metadata } from "next";
import Link from "next/link";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { buildPageMetadata } from "@/lib/metadata";
import { SITE_CATCH, SITE_NAME } from "@/lib/site";

export const metadata: Metadata = buildPageMetadata({
  title: "運営者情報",
  description: `${SITE_NAME}の運営者情報`,
  path: "/about",
});

export default function AboutPage() {
  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: "運営者情報", href: "/about" },
          ]}
        />

        <h1 className="mb-8 text-3xl font-semibold tracking-tight text-gray-900">
          運営者情報
        </h1>

        <div className="space-y-8 text-sm leading-relaxed text-gray-600">
          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              サイト名
            </h2>
            <p>{SITE_NAME}</p>
            <p className="mt-1 text-gray-500">{SITE_CATCH}</p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              サイトの目的
            </h2>
            <p>
              当サイトは、シェーバーの替刃や電動歯ブラシの替えブラシなど、家電の交換部品を本体型番から探しやすくすることを目的としています。純正部品の適合情報とショップ別の価格を一覧で確認し、購入の参考にしていただくための情報サイトです。
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              運営方針
            </h2>
            <p>
              適合情報はメーカー公式の出典 URL
              を確認したうえで掲載します。価格情報は楽天・Yahoo!ショッピング等の公開APIをもとに更新する予定です。特定のメーカーや商品を優先的に掲載することはなく、利用者が正しい部品を比較・選べることを重視しています。
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              情報の更新頻度
            </h2>
            <ul className="list-inside list-disc space-y-1">
              <li>適合・型番データ：随時（出典確認後に反映）</li>
              <li>価格情報：定期的な自動同期を予定</li>
              <li>コラム等の編集コンテンツ：必要に応じて更新</li>
            </ul>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              お問い合わせ
            </h2>
            <p>
              掲載内容に関するご質問・修正依頼は{" "}
              <Link
                href="/contact"
                className="text-orange-600 underline-offset-2 hover:underline"
              >
                お問い合わせフォーム
              </Link>
              よりご連絡ください。
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">免責事項</h2>
            <p>
              掲載している適合・価格・在庫などの情報は変動する可能性があり、その正確性・完全性を保証するものではありません。購入前に、必ずメーカー公式および各販売元の最新情報をご確認ください。
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
