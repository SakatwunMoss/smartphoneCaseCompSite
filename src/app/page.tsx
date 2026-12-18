import Link from "next/link";
import type { Metadata } from "next";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { ModelSearchForm } from "@/components/ModelSearchForm";
import {
  getAllCategories,
  getAllDevices,
  getBrands,
  getDevicesByCategory,
} from "@/lib/catalog";
import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  buildPageMetadata,
} from "@/lib/metadata";
import { SITE_CATCH, SITE_NAME } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  return buildPageMetadata({
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    path: "/",
    absoluteTitle: true,
  });
}

export default function Home() {
  const categories = getAllCategories();
  const brands = getBrands();
  const deviceCount = getAllDevices().length;
  const isEmpty = deviceCount === 0;

  return (
    <div className="flex flex-1 flex-col">
      <section
        aria-labelledby="hero-heading"
        className="relative overflow-hidden bg-gradient-to-b from-orange-50 via-amber-50/80 to-white"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 20%, rgba(249,115,22,0.18), transparent 45%), radial-gradient(circle at 80% 0%, rgba(251,191,36,0.22), transparent 40%)",
          }}
        />
        <div className="relative mx-auto w-full max-w-3xl px-6 py-14 text-center sm:py-20">
          <p className="mb-3 text-sm font-semibold tracking-wide text-orange-600 sm:text-base">
            {SITE_NAME}
          </p>
          <h1
            id="hero-heading"
            className="mb-4 text-3xl font-semibold tracking-tight text-gray-900 sm:text-4xl"
          >
            {SITE_CATCH}
          </h1>
          <p className="mx-auto mb-8 max-w-xl text-sm leading-relaxed text-gray-600 sm:text-base">
            本体の型番を入れるだけで、純正の替刃・替えブラシとショップ別の価格を確認できます。
          </p>
          <ModelSearchForm autoFocus className="mx-auto max-w-xl" />
          <p className="mt-4 text-sm text-gray-500">
            型番の場所がわからない方は{" "}
            <Link
              href="/guide"
              className="font-medium text-orange-600 underline-offset-2 hover:underline"
            >
              型番の探し方
            </Link>
          </p>
        </div>
      </section>

      <div className="mx-auto w-full max-w-6xl px-6 py-10">
        <Breadcrumbs items={[{ label: "ホーム", href: "/" }]} />

        <div className="space-y-12">
          {isEmpty ? (
            <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 px-6 py-10 text-center">
              <p className="text-base font-medium text-gray-800">
                掲載データ準備中です
              </p>
              <p className="mt-2 text-sm text-gray-500">
                本体・部品のデータが登録されると、メーカー一覧や検索結果に反映されます。
              </p>
            </div>
          ) : null}

          <section aria-labelledby="categories-heading">
            <h2
              id="categories-heading"
              className="mb-2 text-xl font-semibold tracking-tight text-gray-900"
            >
              カテゴリから探す
            </h2>
            <p className="mb-5 text-sm text-gray-600">
              商品カテゴリを選んで、対応する本体を一覧できます。
            </p>
            {categories.length === 0 ? (
              <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center text-sm text-gray-500">
                カテゴリはまだ登録されていません。
              </p>
            ) : (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {categories.map((category) => {
                  const count = getDevicesByCategory(category.slug).length;
                  return (
                    <li key={category.id}>
                      <Link
                        href={`/categories/${category.slug}`}
                        className="flex items-center justify-between rounded-xl border border-gray-200 bg-white px-5 py-4 transition-colors hover:border-orange-300 hover:bg-orange-50/40"
                      >
                        <span className="font-medium text-gray-900">
                          {category.name}
                        </span>
                        <span className="text-sm text-gray-500">
                          {count}機種
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="brands-heading">
            <h2
              id="brands-heading"
              className="mb-2 text-xl font-semibold tracking-tight text-gray-900"
            >
              メーカーから探す
            </h2>
            <p className="mb-5 text-sm text-gray-600">
              登録済みメーカーです。本体一覧は各カテゴリページから確認できます。
            </p>
            {brands.length === 0 ? (
              <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center text-sm text-gray-500">
                メーカーはまだ登録されていません。
              </p>
            ) : (
              <>
                <ul className="flex flex-wrap gap-2">
                  {brands.map((brand) => (
                    <li key={brand}>
                      <span className="inline-flex rounded-full border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-800">
                        {brand}
                      </span>
                    </li>
                  ))}
                </ul>
                {categories.length > 0 ? (
                  <p className="mt-4 text-sm text-gray-500">
                    メーカー別の本体一覧は各{" "}
                    <Link
                      href={`/categories/${categories[0].slug}`}
                      className="text-orange-600 underline-offset-2 hover:underline"
                    >
                      カテゴリページ
                    </Link>
                    から確認できます。
                  </p>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
