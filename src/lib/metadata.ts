import type { Metadata } from "next";

import { SITE_CATCH, SITE_NAME, SITE_URL } from "@/lib/site";

export { SITE_CATCH, SITE_NAME, SITE_URL };

/** トップページ用（title.template を使わない絶対タイトル） */
export const HOME_TITLE = `${SITE_CATCH} | ${SITE_NAME}`;

export const HOME_DESCRIPTION =
  "シェーバーの替刃・電動歯ブラシの替えブラシを、本体型番から素早く検索。純正部品の適合情報とショップ別の価格を一覧で確認できます。";

export function buildPageMetadata({
  title,
  description,
  path,
  absoluteTitle = false,
}: {
  /** title.template 用の短いタイトル（absoluteTitle 時はフルタイトル） */
  title: string;
  description: string;
  path?: string;
  /** true のとき template を適用せず title をそのまま使う */
  absoluteTitle?: boolean;
}): Metadata {
  const url = path ? `${SITE_URL}${path}` : undefined;
  const displayTitle = absoluteTitle ? title : `${title} | ${SITE_NAME}`;

  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      title: displayTitle,
      description,
      ...(url ? { url } : {}),
      siteName: SITE_NAME,
      locale: "ja_JP",
      type: "website",
      images: [
        {
          url: "/images/og-image.jpg",
          width: 1200,
          height: 630,
          alt: `${SITE_NAME} — ${SITE_CATCH}`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: displayTitle,
      description,
      images: ["/images/og-image.jpg"],
    },
  };
}
