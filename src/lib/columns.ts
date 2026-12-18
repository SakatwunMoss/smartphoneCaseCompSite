import { SITE_NAME } from "@/lib/site";

type ColumnContent = {
  slug: string;
  title: string;
  excerpt: string;
  body: string[];
};

export type Column = ColumnContent & {
  publishedAt: string;
  updatedAt: string;
  author: string;
  /** 関連本体の slug（空でも可） */
  relatedDeviceSlugs: string[];
};

/** TODO: 実著者名に差し替え */
const PLACEHOLDER_AUTHOR = `${SITE_NAME} 編集部`;

/**
 * コラム記事データ。仕組み（型・一覧/詳細）は維持し、記事は空。
 * 新サイト向けの記事は別途追加する。
 */
const columnContents: ColumnContent[] = [];

const RELATED_DEVICE_SLUGS_BY_SLUG: Record<string, string[]> = {};

/**
 * publishedAt / updatedAt / author / relatedDeviceSlugs は仮値または空。
 * 記事追加時に差し替える。
 */
export const columns: Column[] = columnContents.map((content) => ({
  ...content,
  publishedAt: "2026-01-01",
  updatedAt: "2026-01-01",
  author: PLACEHOLDER_AUTHOR,
  relatedDeviceSlugs: RELATED_DEVICE_SLUGS_BY_SLUG[content.slug] ?? [],
}));

export function getColumnBySlug(slug: string): Column | null {
  return columns.find((column) => column.slug === slug) ?? null;
}
