import Image from "next/image";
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

/** 画像内の文言と同じ意味（アクセシビリティ・SEO用） */
const HERO_ALT = `${SITE_NAME} ${SITE_CATCH}`;

/** data/sources/hero_new.tiff から生成（npm run assets:hero） */
const HERO_DESKTOP_WEBP = "/images/hero-desktop.webp";
const HERO_MOBILE_WEBP = "/images/hero-mobile.webp";
/** public/images/hero-dims.json（desktop）— 縦横比ヒント用。実表示は w-full h-auto */
const HERO_WIDTH = 1493;
const HERO_HEIGHT = 640;

function HeroPicture() {
  return (
    <picture className="block w-full">
      <source
        media="(max-width: 767px)"
        srcSet="/images/hero-mobile.avif"
        type="image/avif"
      />
      <source
        media="(max-width: 767px)"
        srcSet={HERO_MOBILE_WEBP}
        type="image/webp"
      />
      <source
        media="(min-width: 768px)"
        srcSet="/images/hero-desktop.avif"
        type="image/avif"
      />
      <source
        media="(min-width: 768px)"
        srcSet={HERO_DESKTOP_WEBP}
        type="image/webp"
      />
      <Image
        src={HERO_DESKTOP_WEBP}
        alt={HERO_ALT}
        width={HERO_WIDTH}
        height={HERO_HEIGHT}
        priority
        sizes="100vw"
        className="h-auto w-full"
      />
    </picture>
  );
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
        className="bg-stone-900"
      >
        {/* 画像は切り抜かず幅100%・縦横比維持。文字は重ねず下に配置 */}
        <HeroPicture />

        <div className="mx-auto w-full max-w-3xl px-5 pb-8 pt-5 text-center sm:px-6 sm:pb-10 sm:pt-7 md:pb-12 md:pt-8">
          <p className="mb-1.5 text-sm font-semibold tracking-wide text-orange-200 sm:mb-2 sm:text-base">
            {SITE_NAME}
          </p>
          <h1
            id="hero-heading"
            className="mb-2 text-[1.65rem] font-semibold leading-snug tracking-tight text-white sm:mb-3 sm:text-4xl sm:leading-tight"
          >
            {SITE_CATCH}
          </h1>
          <p className="mx-auto mb-5 max-w-xl text-[0.8125rem] leading-relaxed text-white/85 sm:mb-6 sm:text-base sm:leading-relaxed">
            本体の型番を入れるだけで、純正の替刃・替えブラシとショップ別の価格を確認できます。
          </p>
          <ModelSearchForm
            autoFocus
            className="mx-auto w-full max-w-xl rounded-xl bg-white/95 p-3 shadow-lg backdrop-blur"
          />
          <p className="mt-3 text-sm text-white/75 sm:mt-4">
            型番の場所がわからない方は{" "}
            <Link
              href="/guide"
              className="font-medium text-orange-200 underline-offset-2 hover:underline"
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
