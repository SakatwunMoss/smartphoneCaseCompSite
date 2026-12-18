"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { normalizeModelNumber } from "@/lib/normalize-model-number";

export type BrandDeviceListItem = {
  id: string;
  slug: string;
  name: string;
  model_number: string;
  normalized_model_number: string;
  part_numbers: string[];
};

/** label は表示名（series-labels 反映後）。id はアンカー用（元ラベル由来） */
export type BrandSeriesListItem = {
  id: string;
  label: string;
  devices: BrandDeviceListItem[];
};

type BrandDeviceBrowserProps = {
  series: BrandSeriesListItem[];
};

export function BrandDeviceBrowser({ series }: BrandDeviceBrowserProps) {
  const [query, setQuery] = useState("");

  const needle = useMemo(
    () => (query.trim() ? normalizeModelNumber(query) : ""),
    [query],
  );

  const filteredSeries = useMemo(() => {
    if (!needle) return series;
    return series
      .map((group) => ({
        ...group,
        devices: group.devices.filter((device) => {
          if (device.normalized_model_number.includes(needle)) return true;
          if (normalizeModelNumber(device.name).includes(needle)) return true;
          return device.part_numbers.some((pn) =>
            normalizeModelNumber(pn).includes(needle),
          );
        }),
      }))
      .filter((group) => group.devices.length > 0);
  }, [needle, series]);

  const visibleCount = filteredSeries.reduce(
    (sum, group) => sum + group.devices.length,
    0,
  );

  return (
    <div className="space-y-8">
      <div>
        <label
          htmlFor="brand-model-filter"
          className="mb-2 block text-sm font-medium text-gray-800"
        >
          型番で絞り込み
        </label>
        <input
          id="brand-model-filter"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="例: 9465cc / ES-LV9C"
          autoComplete="off"
          spellCheck={false}
          className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-base text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-orange-400 focus:ring-1 focus:ring-orange-400/40"
        />
        <p className="mt-2 text-xs text-gray-500">
          ハイフン・全角半角・大文字小文字の違いは無視して照合します。
          {needle ? (
            <span className="ml-1 text-gray-700">
              {visibleCount}件表示中
            </span>
          ) : null}
        </p>
      </div>

      {!needle && series.length > 1 ? (
        <nav aria-label="シリーズ一覧" className="space-y-2">
          <p className="text-sm font-medium text-gray-800">シリーズからジャンプ</p>
          <ul className="flex flex-wrap gap-2">
            {series.map((group) => (
              <li key={group.id}>
                <a
                  href={`#${group.id}`}
                  className="inline-flex rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-800 transition-colors hover:border-orange-300 hover:bg-orange-50/50 hover:text-orange-800"
                >
                  {group.label}
                  <span className="ml-1.5 text-gray-400">
                    {group.devices.length}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {filteredSeries.length === 0 ? (
        <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-8 text-center text-sm text-gray-500">
          条件に一致する本体が見つかりませんでした。
        </p>
      ) : (
        <div className="space-y-10">
          {filteredSeries.map((group) => (
            <section
              key={group.id}
              id={group.id}
              aria-labelledby={`${group.id}-heading`}
              className="scroll-mt-24"
            >
              <h3
                id={`${group.id}-heading`}
                className="mb-3 text-lg font-semibold tracking-tight text-gray-900"
              >
                {group.label}
                <span className="ml-2 text-sm font-normal text-gray-500">
                  {group.devices.length}機種
                </span>
              </h3>
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
                {group.devices.map((device) => (
                  <li key={device.id}>
                    <Link
                      href={`/models/${device.slug}`}
                      className="flex flex-col gap-0.5 px-4 py-3 transition-colors hover:bg-orange-50/40 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
                    >
                      <span className="min-w-0">
                        <span className="font-medium text-gray-900">
                          {device.model_number}
                        </span>
                        <span className="mt-0.5 block text-sm text-gray-500 sm:mt-0 sm:ml-2 sm:inline">
                          {device.name}
                        </span>
                      </span>
                      {device.part_numbers.length > 0 ? (
                        <span className="shrink-0 text-xs text-gray-400 sm:text-right">
                          替刃 {device.part_numbers.join(" / ")}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
