import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import {
  BrandDeviceBrowser,
  type BrandSeriesListItem,
} from "@/components/BrandDeviceBrowser";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { ModelSearchForm } from "@/components/ModelSearchForm";
import { groupDevicesBySeries } from "@/lib/brand-series";
import {
  getBrandBySlug,
  getDevicesByBrand,
  getPartsByBrand,
  getStaticBrandParams,
} from "@/lib/catalog";
import { buildPageMetadata } from "@/lib/metadata";
import { buildBrandSlug } from "@/lib/normalize-model-number";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return getStaticBrandParams();
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const brand = getBrandBySlug(slug);

  if (!brand) {
    return buildPageMetadata({
      title: "メーカーが見つかりません",
      description: "指定されたメーカーは見つかりませんでした。",
    });
  }

  return buildPageMetadata({
    title: `${brand}の替刃を型番で探す`,
    description: `${brand}のシェーバー本体一覧と対応する替刃一覧。シリーズ別・型番から純正交換部品を探せます。`,
    path: `/brands/${buildBrandSlug(brand)}`,
  });
}

export default async function BrandPage({ params }: PageProps) {
  const { slug } = await params;
  const brand = getBrandBySlug(slug);

  if (!brand) {
    notFound();
  }

  const devices = getDevicesByBrand(brand);
  const parts = getPartsByBrand(brand);
  const seriesGroups = groupDevicesBySeries(devices);
  const brandSlug = buildBrandSlug(brand);
  const isBraun = brandSlug === "braun";

  const seriesForClient: BrandSeriesListItem[] = seriesGroups.map((group) => ({
    id: group.id,
    label: group.displayLabel,
    devices: group.devices.map((device) => ({
      id: device.id,
      slug: device.slug,
      name: device.name,
      model_number: device.model_number,
      normalized_model_number: device.normalized_model_number,
      part_numbers: device.parts.map((part) => part.part_number),
    })),
  }));

  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: brand, href: `/brands/${brandSlug}` },
          ]}
        />

        <h1 className="mb-2 text-3xl font-semibold tracking-tight text-gray-900">
          {brand}の替刃を型番で探す
        </h1>
        <p className="mb-6 text-sm text-gray-600">
          シリーズ別の本体一覧と、対応する替刃一覧です。
        </p>

        <dl className="mb-8 grid grid-cols-2 gap-3 rounded-xl border border-gray-200 bg-white p-4 text-sm sm:max-w-sm">
          <div>
            <dt className="text-gray-400">本体</dt>
            <dd className="mt-0.5 text-lg font-semibold text-gray-900">
              {devices.length}
              <span className="ml-1 text-sm font-normal text-gray-500">機種</span>
            </dd>
          </div>
          <div>
            <dt className="text-gray-400">替刃</dt>
            <dd className="mt-0.5 text-lg font-semibold text-gray-900">
              {parts.length}
              <span className="ml-1 text-sm font-normal text-gray-500">品番</span>
            </dd>
          </div>
        </dl>

        {isBraun ? (
          <aside className="mb-10 rounded-xl border border-orange-200 bg-orange-50/60 px-5 py-4">
            <p className="text-sm font-medium text-orange-950">
              シェーバー本体のタイプ番号（4桁）でも探せます
            </p>
            <p className="mt-1 text-sm text-orange-900/80">
              本体に刻印された4桁の数字でも検索できます。下の検索ボックスからお試しください。
            </p>
            <div className="mt-3">
              <ModelSearchForm size="compact" />
            </div>
          </aside>
        ) : null}

        <section aria-labelledby="brand-devices-heading" className="mb-14">
          <h2
            id="brand-devices-heading"
            className="mb-4 text-xl font-semibold tracking-tight text-gray-900"
          >
            本体一覧
          </h2>
          {devices.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center text-sm text-gray-500">
              このメーカーの本体はまだ登録されていません。
            </p>
          ) : (
            <BrandDeviceBrowser series={seriesForClient} />
          )}
        </section>

        <section aria-labelledby="brand-parts-heading">
          <h2
            id="brand-parts-heading"
            className="mb-4 text-xl font-semibold tracking-tight text-gray-900"
          >
            替刃一覧
          </h2>
          {parts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center text-sm text-gray-500">
              このメーカーの替刃はまだ登録されていません。
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
              {parts.map((part) => (
                <li key={part.id}>
                  <Link
                    href={`/parts/${part.slug}`}
                    className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-orange-50/40 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="min-w-0">
                      <span className="font-medium text-gray-900">
                        {part.part_number}
                      </span>
                      <span className="mt-0.5 block text-sm text-gray-500">
                        {part.name}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-gray-500 sm:justify-end">
                      {part.is_discontinued ? (
                        <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-medium text-amber-900">
                          生産終了
                        </span>
                      ) : null}
                      {part.replacement_interval_text ? (
                        <span>交換目安: {part.replacement_interval_text}</span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
