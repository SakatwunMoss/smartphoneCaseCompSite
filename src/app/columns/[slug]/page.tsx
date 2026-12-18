import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { JsonLd } from "@/components/JsonLd";
import { getDevice } from "@/lib/catalog";
import { columns, getColumnBySlug } from "@/lib/columns";
import { buildArticleJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/metadata";

type PageProps = {
  params: Promise<{ slug: string }>;
};

function formatDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    return isoDate;
  }
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function generateStaticParams() {
  return columns.map((column) => ({ slug: column.slug }));
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const column = getColumnBySlug(slug);

  if (!column) {
    return buildPageMetadata({
      title: "記事が見つかりません",
      description: "指定された記事は見つかりませんでした。",
    });
  }

  return buildPageMetadata({
    title: column.title,
    description: column.excerpt,
    path: `/columns/${slug}`,
  });
}

export default async function ColumnDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const column = getColumnBySlug(slug);

  if (!column) {
    notFound();
  }

  const relatedDevices = column.relatedDeviceSlugs
    .map((deviceSlug) => getDevice(deviceSlug))
    .filter((device): device is NonNullable<typeof device> => device != null);

  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <JsonLd data={buildArticleJsonLd(column)} />
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: "コラム", href: "/columns" },
            { label: column.title, href: `/columns/${slug}` },
          ]}
        />

        <header className="mb-8">
          <h1 className="mb-4 text-3xl font-semibold tracking-tight text-gray-900">
            {column.title}
          </h1>
          <p className="text-sm text-gray-500">
            {formatDate(column.publishedAt)} · {column.author}
          </p>
        </header>

        <div className="space-y-4 text-sm leading-relaxed text-gray-700">
          {column.body.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>

        {relatedDevices.length > 0 ? (
          <section className="mt-10 border-t border-gray-200 pt-8">
            <h2 className="mb-4 text-lg font-medium text-gray-900">
              関連する本体
            </h2>
            <ul className="space-y-2">
              {relatedDevices.map((device) => (
                <li key={device.id}>
                  <Link
                    href={`/models/${device.slug}`}
                    className="text-orange-600 underline-offset-2 hover:underline"
                  >
                    {device.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </div>
  );
}
