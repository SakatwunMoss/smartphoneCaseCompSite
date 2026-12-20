import Link from "next/link";
import type { Metadata } from "next";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { ModelSearchForm } from "@/components/ModelSearchForm";
import { searchByModelNumber, type SearchHit } from "@/lib/catalog";
import { roleLabel } from "@/lib/part-labels";
import { buildPageMetadata } from "@/lib/metadata";

type SearchPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function generateMetadata({
  searchParams,
}: SearchPageProps): Promise<Metadata> {
  const params = await searchParams;
  const q = firstParam(params.q).trim();
  const title = q ? `「${q}」の検索結果` : "型番検索";
  const description = q
    ? `「${q}」に一致する本体・交換部品の検索結果です。`
    : "本体型番・部品品番から交換部品を検索します。";

  const metadata = buildPageMetadata({
    title,
    description,
    path: "/search",
  });

  // クエリ付きの検索結果は薄いページが無数に生まれるため noindex（リンクはたどらせる）
  return q
    ? { ...metadata, robots: { index: false, follow: true } }
    : metadata;
}

function DeviceResultCard({ hit }: { hit: Extract<SearchHit, { kind: "device" }> }) {
  const { device, match } = hit;
  return (
    <Link
      href={`/models/${device.slug}`}
      className="block rounded-xl border border-gray-200 bg-white p-5 transition-colors hover:border-orange-300 hover:bg-orange-50/30"
    >
      <p className="mb-1 text-xs font-medium text-orange-600">
        本体
        {match === "type_number" ? " · タイプ番号" : null}
        {match === "variant_fallback" ? " · 各種派生を含む" : null}
      </p>
      <h2 className="text-lg font-medium text-gray-900">{device.name}</h2>
      <dl className="mt-3 grid grid-cols-1 gap-1 text-sm text-gray-600 sm:grid-cols-3">
        <div>
          <dt className="inline text-gray-400">メーカー: </dt>
          <dd className="inline">{device.brand}</dd>
        </div>
        <div>
          <dt className="inline text-gray-400">カテゴリ: </dt>
          <dd className="inline">{device.category?.name ?? "—"}</dd>
        </div>
        <div>
          <dt className="inline text-gray-400">型番: </dt>
          <dd className="inline">{device.model_number}</dd>
        </div>
      </dl>
      {device.has_variants ? (
        <p className="mt-2 text-xs text-gray-500">各種派生型番を含む</p>
      ) : null}
      {device.type_numbers && device.type_numbers.length > 0 ? (
        <p className="mt-1 text-xs text-gray-500">
          タイプ番号: {device.type_numbers.join(", ")}
        </p>
      ) : null}
    </Link>
  );
}

function PartResultCard({ hit }: { hit: Extract<SearchHit, { kind: "part" }> }) {
  const { part } = hit;
  return (
    <Link
      href={`/parts/${part.slug}`}
      className="block rounded-xl border border-gray-200 bg-white p-5 transition-colors hover:border-orange-300 hover:bg-orange-50/30"
    >
      <p className="mb-1 text-xs font-medium text-orange-600">
        部品 · {roleLabel(part.part_type)}
      </p>
      <h2 className="text-lg font-medium text-gray-900">{part.name}</h2>
      <dl className="mt-3 grid grid-cols-1 gap-1 text-sm text-gray-600 sm:grid-cols-3">
        <div>
          <dt className="inline text-gray-400">メーカー: </dt>
          <dd className="inline">{part.brand}</dd>
        </div>
        <div>
          <dt className="inline text-gray-400">カテゴリ: </dt>
          <dd className="inline">{part.category?.name ?? "—"}</dd>
        </div>
        <div>
          <dt className="inline text-gray-400">品番: </dt>
          <dd className="inline">{part.part_number}</dd>
        </div>
      </dl>
    </Link>
  );
}

function SuccessorResultCard({
  hit,
}: {
  hit: Extract<SearchHit, { kind: "successor" }>;
}) {
  const { successor, old_part_number } = hit;
  return (
    <Link
      href={`/parts/${successor.slug}`}
      className="block rounded-xl border border-amber-300 bg-amber-50/40 p-5 transition-colors hover:border-orange-300 hover:bg-orange-50/30"
    >
      <p className="mb-1 text-xs font-medium text-amber-800">販売終了 · 後継品あり</p>
      <h2 className="text-lg font-medium text-gray-900">{successor.name}</h2>
      <p className="mt-2 text-sm text-gray-700">
        この替刃（{old_part_number}）は販売終了しています。後継品は{" "}
        <span className="font-medium">{successor.part_number}</span> です。
      </p>
    </Link>
  );
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const params = await searchParams;
  const q = firstParam(params.q).trim();
  const hits = q ? searchByModelNumber(q) : [];

  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: "検索", href: "/search" },
          ]}
        />

        <h1 className="mb-2 text-3xl font-semibold tracking-tight text-gray-900">
          型番検索
        </h1>
        <p className="mb-6 text-sm text-gray-600">
          本体型番、または部品の品番で検索できます。複数候補がある場合はメーカー・カテゴリ・名称を確認して選んでください。
        </p>

        <ModelSearchForm defaultQuery={q} size="compact" className="mb-8" />

        {!q ? (
          <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center text-sm text-gray-500">
            型番を入力して検索してください。
          </p>
        ) : hits.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center">
            <p className="text-sm font-medium text-gray-800">
              「{q}」に一致する結果はありません
            </p>
            <p className="mt-2 text-sm text-gray-500">
              表記ゆれがある場合はハイフンや空白を除いて再度お試しください。
              型番の場所は{" "}
              <Link
                href="/guide"
                className="text-orange-600 underline-offset-2 hover:underline"
              >
                型番の探し方
              </Link>
              をご覧ください。
            </p>
          </div>
        ) : (
          <section aria-labelledby="results-heading">
            <h2 id="results-heading" className="sr-only">
              検索結果
            </h2>
            <p className="mb-4 text-sm text-gray-600">
              {hits.length}件の候補が見つかりました
              {hits.length > 1
                ? "。正しい本体・部品を選んでください。"
                : "。"}
            </p>
            <ul className="space-y-3">
              {hits.map((hit) => (
                <li
                  key={
                    hit.kind === "device"
                      ? `device-${hit.device.id}`
                      : hit.kind === "part"
                        ? `part-${hit.part.id}`
                        : `successor-${hit.old_part_number}-${hit.successor.id}`
                  }
                >
                  {hit.kind === "device" ? (
                    <DeviceResultCard hit={hit} />
                  ) : hit.kind === "part" ? (
                    <PartResultCard hit={hit} />
                  ) : (
                    <SuccessorResultCard hit={hit} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
