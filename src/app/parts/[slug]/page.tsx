import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { JsonLd } from "@/components/JsonLd";
import { OfferPriceList } from "@/components/OfferPriceList";
import { ProductImage } from "@/components/ProductImage";
import { SourceLink } from "@/components/SourceLink";
import {
  getInterchangeableParts,
  getMonthlyCost,
  getPart,
  getStaticPartParams,
} from "@/lib/catalog";
import { formatMonthlyCost, formatYen } from "@/lib/format";
import { buildPartProductJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/metadata";
import { buildBrandSlug } from "@/lib/normalize-model-number";
import { AUTHENTICITY_LABELS, roleLabel } from "@/lib/part-labels";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return getStaticPartParams();
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const part = getPart(slug);

  if (!part) {
    return buildPageMetadata({
      title: "部品が見つかりません",
      description: "指定された部品は見つかりませんでした。",
    });
  }

  return buildPageMetadata({
    title: `${part.name}（${part.part_number}）`,
    description: `${part.brand} ${part.part_number} の対応本体・交換目安・ショップ別価格です。`,
    path: `/parts/${slug}`,
  });
}

export default async function PartPage({ params }: PageProps) {
  const { slug } = await params;
  const part = getPart(slug);

  if (!part) {
    notFound();
  }

  const monthly = getMonthlyCost(
    part.offers,
    part.replacement_interval_months,
    part.list_price,
  );
  const interchangeable = getInterchangeableParts(part);

  const breadcrumbItems = [
    { label: "ホーム", href: "/" },
    ...(part.category
      ? [
          {
            label: part.category.name,
            href: `/categories/${part.category.slug}`,
          },
        ]
      : []),
    { label: part.name, href: `/parts/${part.slug}` },
  ];

  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <JsonLd data={buildPartProductJsonLd(part)} />
        <Breadcrumbs items={breadcrumbItems} />

        <header className="mb-8">
          <p className="mb-2 text-sm text-orange-600">
            {roleLabel(part.part_type)} ·{" "}
            {AUTHENTICITY_LABELS[part.authenticity]}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-gray-900">
            {part.name}
          </h1>
          <p className="mt-2 text-sm text-gray-600">
            <Link
              href={`/brands/${buildBrandSlug(part.brand)}`}
              className="transition-colors hover:text-orange-600 hover:underline"
            >
              {part.brand}
            </Link>
            {" · 品番 "}
            {part.part_number}
          </p>
          {part.is_discontinued ? (
            <p className="mt-3 inline-block rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
              生産終了・在庫限り
            </p>
          ) : null}
          {part.image_url ? (
            <div className="mt-4 max-w-xs">
              <ProductImage
                src={part.image_url}
                alt={part.name}
                aspectClassName="aspect-square"
                objectFit="contain"
              />
            </div>
          ) : null}
        </header>

        <dl className="mb-8 grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-white p-5 text-sm sm:grid-cols-2">
          {part.replacement_interval_text ? (
            <div>
              <dt className="text-gray-400">交換目安</dt>
              <dd className="mt-0.5 text-gray-900">
                {part.replacement_interval_text}
              </dd>
            </div>
          ) : null}
          {part.list_price != null ? (
            <div>
              <dt className="text-gray-400">メーカー希望小売価格（税込）</dt>
              <dd className="mt-0.5 text-gray-900">
                {formatYen(part.list_price)}
              </dd>
            </div>
          ) : null}
          {monthly != null ? (
            <div>
              <dt className="text-gray-400">1か月あたりコスト</dt>
              <dd className="mt-0.5 font-medium text-gray-900">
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
          {part.official_url ? (
            <div className="sm:col-span-2">
              <dt className="text-gray-400">公式情報</dt>
              <dd className="mt-0.5">
                <a
                  href={part.official_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-orange-600 underline-offset-2 hover:underline"
                >
                  メーカー公式ページ
                </a>
              </dd>
            </div>
          ) : null}
        </dl>

        <section aria-labelledby="offers-heading" className="mb-10">
          <h2
            id="offers-heading"
            className="mb-3 text-xl font-semibold tracking-tight text-gray-900"
          >
            価格一覧
          </h2>
          <OfferPriceList
            offers={part.offers}
            isDiscontinued={part.is_discontinued}
            searchPart={{
              part_number: part.part_number,
              jan_code: part.jan_code,
            }}
          />
        </section>

        {interchangeable.length > 0 ? (
          <section aria-labelledby="interchange-heading" className="mb-10">
            <h2
              id="interchange-heading"
              className="mb-3 text-xl font-semibold tracking-tight text-gray-900"
            >
              この替刃と互換性のある品番
            </h2>
            <ul className="space-y-2">
              {interchangeable.map((other) => (
                <li key={other.id}>
                  <Link
                    href={`/parts/${other.slug}`}
                    className="text-orange-600 underline-offset-2 hover:underline"
                  >
                    {other.part_number}
                  </Link>
                  <span className="ml-2 text-sm text-gray-500">
                    {other.name}
                    {other.is_discontinued ? " · 生産終了・在庫限り" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="devices-heading" className="mb-8">
          <h2
            id="devices-heading"
            className="mb-3 text-xl font-semibold tracking-tight text-gray-900"
          >
            対応本体
          </h2>
          {part.devices.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center text-sm text-gray-500">
              対応本体はまだ登録されていません。
            </p>
          ) : (
            <ul className="space-y-3">
              {part.devices.map((device) => (
                <li
                  key={device.id}
                  className="rounded-xl border border-gray-200 bg-white p-4"
                >
                  <Link
                    href={`/models/${device.slug}`}
                    className="font-medium text-gray-900 transition-colors hover:text-orange-600"
                  >
                    {device.name}
                  </Link>
                  <p className="mt-1 text-sm text-gray-500">
                    {device.brand} · {device.model_number} ·{" "}
                    {roleLabel(device.role)}
                  </p>
                  <div className="mt-2">
                    <SourceLink
                      sourceUrl={device.source_url}
                      verified={device.verified}
                      verifiedAt={device.verified_at}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
