import { AffiliateBadge } from "@/components/AffiliateBadge";
import { offerSourceLabel } from "@/lib/part-labels";
import { formatYen } from "@/lib/format";
import { AFFILIATE_LINK_REL } from "@/lib/affiliate";
import type { CatalogOffer } from "@/lib/catalog";
import {
  partMarketplaceSearchQuery,
  rakutenSearchUrl,
  yahooShoppingSearchUrl,
} from "@/lib/marketplace-search";

type OfferPriceListProps = {
  offers: CatalogOffer[];
  emptyMessage?: string;
  /** 生産終了品のとき、オファー0件メッセージとあわせて表示 */
  isDiscontinued?: boolean;
  /** 検索リンク用。品番必須、JAN があれば優先 */
  searchPart?: {
    part_number: string;
    jan_code?: string | null;
  };
};

export function OfferPriceList({
  offers,
  emptyMessage = "取り扱いショップが見つかりませんでした",
  isDiscontinued = false,
  searchPart,
}: OfferPriceListProps) {
  const sorted = [...offers].sort(
    (a, b) =>
      a.price - b.price || a.name.localeCompare(b.name, "ja"),
  );

  const searchQuery = searchPart
    ? partMarketplaceSearchQuery(searchPart)
    : null;

  return (
    <div className="space-y-3">
      {sorted.length === 0 ? (
        <div className="space-y-1 text-sm text-gray-500">
          <p>{emptyMessage}</p>
          {isDiscontinued ? (
            <p>この部品は生産終了品です。在庫があるショップが見つかる場合があります。</p>
          ) : null}
        </div>
      ) : (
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
                    {offer.is_shipping_free ? (
                      <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                        送料無料
                      </span>
                    ) : null}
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
      )}

      {searchQuery ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a
            href={rakutenSearchUrl(searchQuery)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-orange-600 underline-offset-2 hover:underline"
          >
            楽天で探す
          </a>
          <a
            href={yahooShoppingSearchUrl(searchQuery)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-orange-600 underline-offset-2 hover:underline"
          >
            Yahoo!で探す
          </a>
        </p>
      ) : null}
    </div>
  );
}
