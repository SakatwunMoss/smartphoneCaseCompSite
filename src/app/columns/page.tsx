import type { Metadata } from "next";
import Link from "next/link";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { columns } from "@/lib/columns";
import { buildPageMetadata } from "@/lib/metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "コラム",
  description: "交換部品の選び方・型番の確認方法などに関するコラム記事一覧",
  path: "/columns",
});

export default function ColumnsPage() {
  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-6xl">
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: "コラム", href: "/columns" },
          ]}
        />

        <h1 className="mb-2 text-3xl font-semibold tracking-tight text-gray-900">
          コラム
        </h1>
        <p className="mb-8 text-sm text-gray-600">
          交換部品の選び方や型番の確認に役立つ記事をまとめています。
        </p>

        {columns.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-12 text-center">
            <p className="text-sm font-medium text-gray-800">
              記事はまだありません
            </p>
            <p className="mt-2 text-sm text-gray-500">
              公開準備ができ次第、ここに一覧が表示されます。
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {columns.map((column) => (
              <li key={column.slug}>
                <Link
                  href={`/columns/${column.slug}`}
                  className="block h-full rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition-all hover:border-orange-300 hover:shadow-md"
                >
                  <h2 className="mb-2 text-lg font-medium tracking-tight text-gray-900">
                    {column.title}
                  </h2>
                  <p className="text-sm leading-relaxed text-gray-600">
                    {column.excerpt}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
