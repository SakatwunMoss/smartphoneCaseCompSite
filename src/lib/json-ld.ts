import type { CatalogDevice, CatalogOffer, CatalogPart } from "@/lib/catalog";
import type { Column } from "@/lib/columns";
import { SITE_NAME, SITE_URL } from "@/lib/site";

export type JsonLd = Record<string, unknown>;

export function absoluteUrl(path: string): string {
  return new URL(path, SITE_URL).href;
}

type BreadcrumbLdItem = {
  label: string;
  href?: string;
};

/** BreadcrumbList */
export function buildBreadcrumbListJsonLd(items: BreadcrumbLdItem[]): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => {
      const listItem: Record<string, unknown> = {
        "@type": "ListItem",
        position: index + 1,
        name: item.label,
      };
      if (item.href) {
        listItem.item = absoluteUrl(item.href);
      }
      return listItem;
    }),
  };
}

function buildOffersJsonLd(offers: CatalogOffer[]): JsonLd | JsonLd[] | null {
  if (offers.length === 0) return null;
  const mapped = offers.map((offer) => ({
    "@type": "Offer",
    price: offer.price,
    priceCurrency: "JPY",
    url: offer.url,
  }));
  return mapped.length === 1 ? mapped[0] : mapped;
}

/** 部品・本体ページ用 Product */
export function buildProductJsonLd(input: {
  name: string;
  brand: string | null;
  image?: string | null;
  description?: string | null;
  sku?: string | null;
  url: string;
  offers: CatalogOffer[];
}): JsonLd {
  const jsonLd: JsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name.trim(),
    url: absoluteUrl(input.url),
  };

  if (input.brand?.trim()) {
    jsonLd.brand = {
      "@type": "Brand",
      name: input.brand.trim(),
    };
  }
  if (input.image?.trim()) {
    jsonLd.image = input.image.trim();
  }
  if (input.description?.trim()) {
    jsonLd.description = input.description.trim();
  }
  if (input.sku?.trim()) {
    jsonLd.sku = input.sku.trim();
  }

  const offers = buildOffersJsonLd(input.offers);
  if (offers) {
    jsonLd.offers = offers;
  }

  return jsonLd;
}

export function buildDeviceProductJsonLd(device: CatalogDevice): JsonLd {
  const offers = device.parts.flatMap((p) => p.offers);
  return buildProductJsonLd({
    name: device.name,
    brand: device.brand,
    image: device.image_url,
    description: device.description,
    sku: device.model_number,
    url: `/models/${device.slug}`,
    offers,
  });
}

export function buildPartProductJsonLd(part: CatalogPart): JsonLd {
  return buildProductJsonLd({
    name: part.name,
    brand: part.brand,
    image: part.image_url,
    sku: part.part_number,
    url: `/parts/${part.slug}`,
    offers: part.offers,
  });
}

/** コラム詳細用 BlogPosting（Article） */
export function buildArticleJsonLd(column: Column): JsonLd {
  const url = absoluteUrl(`/columns/${column.slug}`);

  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: column.title,
    description: column.excerpt,
    datePublished: column.publishedAt,
    dateModified: column.updatedAt,
    author: {
      "@type": "Person",
      name: column.author,
    },
    publisher: {
      "@type": "Organization",
      name: SITE_NAME,
      url: SITE_URL,
    },
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": url,
    },
    url,
  };
}
