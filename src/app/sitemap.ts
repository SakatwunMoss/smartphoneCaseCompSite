import type { MetadataRoute } from "next";

import {
  getAllCategories,
  getAllDevices,
  getAllParts,
  getBrands,
  getCatalogGeneratedAt,
} from "@/lib/catalog";
import { columns } from "@/lib/columns";
import { buildBrandSlug } from "@/lib/normalize-model-number";
import { SITE_URL } from "@/lib/site";

/** 静的ページ用の固定 lastModified（コンテンツ大きく変えたら更新する） */
const STATIC_LAST_MODIFIED = new Date("2026-03-18T00:00:00.000Z");

export default function sitemap(): MetadataRoute.Sitemap {
  const devices = getAllDevices();
  const parts = getAllParts();
  const categories = getAllCategories();
  const brands = getBrands();
  const catalogGeneratedAt = new Date(getCatalogGeneratedAt());

  const staticPages: MetadataRoute.Sitemap = [
    {
      url: SITE_URL,
      lastModified: STATIC_LAST_MODIFIED,
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: `${SITE_URL}/search`,
      lastModified: STATIC_LAST_MODIFIED,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/guide`,
      lastModified: STATIC_LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: `${SITE_URL}/columns`,
      lastModified: STATIC_LAST_MODIFIED,
      changeFrequency: "weekly",
      priority: 0.6,
    },
    {
      url: `${SITE_URL}/about`,
      lastModified: STATIC_LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${SITE_URL}/contact`,
      lastModified: STATIC_LAST_MODIFIED,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${SITE_URL}/privacy-policy`,
      lastModified: STATIC_LAST_MODIFIED,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];

  const categoryPages: MetadataRoute.Sitemap = categories.map((category) => ({
    url: `${SITE_URL}/categories/${category.slug}`,
    lastModified: catalogGeneratedAt,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  const brandPages: MetadataRoute.Sitemap = brands.map((brand) => ({
    url: `${SITE_URL}/brands/${buildBrandSlug(brand)}`,
    lastModified: catalogGeneratedAt,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  const devicePages: MetadataRoute.Sitemap = devices.map((device) => ({
    url: `${SITE_URL}/models/${device.slug}`,
    lastModified: catalogGeneratedAt,
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  const partPages: MetadataRoute.Sitemap = parts.map((part) => ({
    url: `${SITE_URL}/parts/${part.slug}`,
    lastModified: catalogGeneratedAt,
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  const columnPages: MetadataRoute.Sitemap = columns.map((column) => ({
    url: `${SITE_URL}/columns/${column.slug}`,
    lastModified: new Date(column.updatedAt),
    changeFrequency: "monthly",
    priority: 0.5,
  }));

  return [
    ...staticPages,
    ...categoryPages,
    ...brandPages,
    ...devicePages,
    ...partPages,
    ...columnPages,
  ];
}
