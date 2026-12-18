import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { JsonLd } from "@/components/JsonLd";
import { OfferPriceList } from "@/components/OfferPriceList";
import { ProductImage } from "@/components/ProductImage";
import { SourceLink } from "@/components/SourceLink";
import {
  getDevice,
  getMonthlyCost,
  getStaticDeviceParams,
  type CatalogDevicePart,
} from "@/lib/catalog";
import { formatMonthlyCost, formatYen } from "@/lib/format";
import { buildDeviceProductJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/metadata";
import { buildBrandSlug } from "@/lib/normalize-model-number";
import { roleLabel } from "@/lib/part-labels";
import type { DevicePartRole } from "@/types/parts-db";

type PageProps = {
  params: Promise<{ slug: string }>;
};

const ROLE_ORDER: DevicePartRole[] = [
  "outer_blade",
  "inner_blade",
  "blade_set",
  "brush_head",
  "nozzle",
  "other",
];

export function generateStaticParams() {
  return getStaticDeviceParams();
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const device = getDevice(slug);

  if (!device) {
    return buildPageMetadata({
      title: "本体が見つかりません",
      description: "指定された本体は見つかりませんでした。",
    });
  }

  return buildPageMetadata({
    title: `${device.name} の交換部品`,
    description: `${device.brand} ${device.model_number}（${device.name}）に対応する純正交換部品とショップ別の価格一覧です。`,
    path: `/models/${slug}`,
  });
}

function groupPartsByRole(
  parts: CatalogDevicePart[],
): { role: DevicePartRole; parts: CatalogDevicePart[] }[] {
  const map = new Map<DevicePartRole, CatalogDevicePart[]>();
  for (const part of parts) {
    const list = map.get(part.role) ?? [];
    list.push(part);
    map.set(part.role, list);
  }

  return ROLE_ORDER.filter((role) => map.has(role)).map((role) => ({
    role,
    parts: (map.get(role) ?? []).sort(
      (a, b) =>
        a.sort_order - b.sort_order ||
        a.name.localeCompare(b.name, "ja"),
    ),
  }));
}

function PartCard({ part }: { part: CatalogDevicePart }) {
  const monthly = getMonthlyCost(
    part.offers,
    part.replacement_interval_months,
    part.list_price,
  );

  return (
    <article className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-lg font-medium text-gray-900">
            <Link
              href={`/parts/${part.slug}`}
              className="transition-colors hover:text-orange-600"
            >
              {part.name}
            </Link>
          </h3>
          <p className="mt-1 text-sm text-gray-500">
            品番: {part.part_number}
          </p>
          {part.is_discontinued ? (
            <p className="mt-2 inline-block rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">
              生産終了・在庫限り
            </p>
          ) : null}
        </div>
        {part.image_url ? (
          <div className="w-full max-w-[140px] shrink-0 sm:w-28">
            <ProductImage
              src={part.image_url}
              alt={part.name}
              aspectClassName="aspect-square"
              objectFit="contain"
            />
          </div>
        ) : null}
      </div>

      <dl className="mb-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        {part.replacement_interval_text ? (
          <div>
            <dt className="text-gray-400">交換目安</dt>
            <dd className="text-gray-800">{part.replacement_interval_text}</dd>
          </div>
        ) : null}
        {part.list_price != null ? (
          <div>
            <dt className="text-gray-400">希望小売価格（税込）</dt>
            <dd className="text-gray-800">{formatYen(part.list_price)}</dd>
          </div>
        ) : null}
        {monthly != null ? (
          <div>
            <dt className="text-gray-400">1か月あたりコスト</dt>
            <dd className="font-medium text-gray-900">
              {formatMonthlyCost(monthly.amount)}
              <span className="ml-2 text-xs font-normal text-gray-500">
                （
                {monthly.basis === "list_price"
                  ? "希望小売価格ベース"
                  : `最安 ${formatYen(monthly.unitPrice)}`}{" "}
                ÷ {part.replacement_interval_months}か月）
              </span>
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="mb-3">
        <h4 className="mb-2 text-sm font-medium text-gray-800">価格一覧</h4>
        <OfferPriceList
          offers={part.offers}
          isDiscontinued={part.is_discontinued}
          searchPart={{
            part_number: part.part_number,
            jan_code: part.jan_code,
          }}
        />
      </div>

      <SourceLink
        sourceUrl={part.source_url}
        verified={part.verified}
        verifiedAt={part.verified_at}
      />
    </article>
  );
}

export default async function ModelPage({ params }: PageProps) {
  const { slug } = await params;
  const device = getDevice(slug);

  if (!device) {
    notFound();
  }

  const grouped = groupPartsByRole(device.parts);
  const breadcrumbItems = [
    { label: "ホーム", href: "/" },
    ...(device.category
      ? [
          {
            label: device.category.name,
            href: `/categories/${device.category.slug}`,
          },
        ]
      : []),
    { label: device.name, href: `/models/${device.slug}` },
  ];

  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <JsonLd data={buildDeviceProductJsonLd(device)} />
        <Breadcrumbs items={breadcrumbItems} />

        <header className="mb-8">
          {device.category ? (
            <p className="mb-2 text-sm text-orange-600">
              <Link
                href={`/categories/${device.category.slug}`}
                className="hover:underline"
              >
                {device.category.name}
              </Link>
            </p>
          ) : null}
          <h1 className="text-3xl font-semibold tracking-tight text-gray-900">
            {device.name}
          </h1>
          <p className="mt-2 text-sm text-gray-600">
            <Link
              href={`/brands/${buildBrandSlug(device.brand)}`}
              className="transition-colors hover:text-orange-600 hover:underline"
            >
              {device.brand}
            </Link>
            {" · 型番 "}
            {device.model_number}
            {device.release_year ? ` · ${device.release_year}年` : null}
          </p>
          {device.type_numbers && device.type_numbers.length > 0 ? (
            <p className="mt-2 text-sm text-gray-600">
              タイプ番号: {device.type_numbers.join(", ")}
            </p>
          ) : null}
          {device.has_variants ? (
            <p className="mt-2 text-sm text-gray-500">各種派生型番を含む</p>
          ) : null}
          {device.is_new_model ? (
            <p className="mt-3 inline-block rounded border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-900">
              新商品
            </p>
          ) : null}
          {device.description ? (
            <p className="mt-4 text-sm leading-relaxed text-gray-600">
              {device.description}
            </p>
          ) : null}
        </header>

        {grouped.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-10 text-center">
            <p className="text-sm font-medium text-gray-800">
              対応部品はまだ登録されていません
            </p>
            <p className="mt-2 text-sm text-gray-500">
              適合情報が追加され次第、ここに表示されます。
            </p>
          </div>
        ) : (
          <div className="space-y-10">
            {grouped.map(({ role, parts }) => (
              <section key={role} aria-labelledby={`role-${role}`}>
                <h2
                  id={`role-${role}`}
                  className="mb-4 text-xl font-semibold tracking-tight text-gray-900"
                >
                  {roleLabel(role)}
                </h2>
                <ul className="space-y-4">
                  {parts.map((part) => (
                    <li key={part.id}>
                      <PartCard part={part} />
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
