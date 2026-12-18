import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import {
  getCategory,
  getDevicesByCategory,
  getStaticCategoryParams,
} from "@/lib/catalog";
import { buildPageMetadata } from "@/lib/metadata";
import { buildBrandSlug } from "@/lib/normalize-model-number";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return getStaticCategoryParams();
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const category = getCategory(slug);

  if (!category) {
    return buildPageMetadata({
      title: "カテゴリが見つかりません",
      description: "指定されたカテゴリは見つかりませんでした。",
    });
  }

  return buildPageMetadata({
    title: `${category.name}の本体一覧`,
    description: `${category.name}のメーカー別・本体一覧。型番から対応する交換部品を探せます。`,
    path: `/categories/${slug}`,
  });
}

export default async function CategoryPage({ params }: PageProps) {
  const { slug } = await params;
  const category = getCategory(slug);

  if (!category) {
    notFound();
  }

  const devices = getDevicesByCategory(slug);
  const byBrand = new Map<string, typeof devices>();
  for (const device of devices) {
    const list = byBrand.get(device.brand) ?? [];
    list.push(device);
    byBrand.set(device.brand, list);
  }
  const brands = [...byBrand.keys()].sort((a, b) => a.localeCompare(b, "ja"));

  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: category.name, href: `/categories/${category.slug}` },
          ]}
        />

        <h1 className="mb-2 text-3xl font-semibold tracking-tight text-gray-900">
          {category.name}
        </h1>
        <p className="mb-8 text-sm text-gray-600">
          メーカー別の本体一覧です。型番を選ぶと対応する交換部品を確認できます。
        </p>

        {devices.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-10 text-center">
            <p className="text-sm font-medium text-gray-800">
              このカテゴリの本体はまだ登録されていません
            </p>
            <p className="mt-2 text-sm text-gray-500">
              データ投入後に、メーカー・本体の一覧が表示されます。
            </p>
          </div>
        ) : (
          <div className="space-y-10">
            {brands.map((brand) => (
              <section key={brand} aria-labelledby={`brand-${brand}`}>
                <h2
                  id={`brand-${brand}`}
                  className="mb-3 text-xl font-semibold tracking-tight text-gray-900"
                >
                  <Link
                    href={`/brands/${buildBrandSlug(brand)}`}
                    className="transition-colors hover:text-orange-600"
                  >
                    {brand}
                  </Link>
                </h2>
                <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
                  {(byBrand.get(brand) ?? []).map((device) => (
                    <li key={device.id}>
                      <Link
                        href={`/models/${device.slug}`}
                        className="flex flex-col gap-0.5 px-4 py-3 transition-colors hover:bg-orange-50/40 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <span className="font-medium text-gray-900">
                          {device.name}
                        </span>
                        <span className="text-sm text-gray-500">
                          {device.model_number}
                          {device.release_year
                            ? ` · ${device.release_year}`
                            : null}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
