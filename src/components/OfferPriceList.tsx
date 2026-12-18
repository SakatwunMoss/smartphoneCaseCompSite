import { AffiliateBadge } from "@/components/AffiliateBadge";
import { offerSourceLabel } from "@/lib/part-labels";
import { formatYen } from "@/lib/format";
import { AFFILIATE_LINK_REL } from "@/lib/affiliate";
import type { CatalogOffer } from "@/lib/catalog";

type OfferPriceListProps = {
  offers: CatalogOffer[];
  emptyMessage?: string;
};

export function OfferPriceList({
  offers,
  emptyMessage = "現在、掲載中の価格情報はありません。",
}: OfferPriceListProps) {
  if (offers.length === 0) {
    return <p className="text-sm text-gray-500">{emptyMessage}</p>;
  }

  const sorted = [...offers].sort(
    (a, b) =>
      a.price - b.price || a.name.localeCompare(b.name, "ja"),
  );

  return (
    <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
      {sorted.map((offer) => (
        <li key={offer.id}>
          <a
            href={offer.url}
            target="_blank"
            rel={AFFILIATE_LINK_REL}
            className="flex items-start justify-between gap-3 px-4 py-3 transition-colors hover:bg-orange-50/50"
          >
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-gray-500">
                  {offerSourceLabel(offer.source)}
                </span>
                <AffiliateBadge />
              </div>
              <p className="truncate text-sm text-gray-800">{offer.name}</p>
            </div>
            <p className="shrink-0 text-base font-semibold text-orange-600">
              {formatYen(offer.price)}
            </p>
          </a>
        </li>
      ))}
    </ul>
  );
}
