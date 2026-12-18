"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type ModelSearchFormProps = {
  /** 初期クエリ（検索結果ページなどで再利用） */
  defaultQuery?: string;
  /** large = ホーム用、compact = 埋め込み用 */
  size?: "large" | "compact";
  className?: string;
  autoFocus?: boolean;
};

export function ModelSearchForm({
  defaultQuery = "",
  size = "large",
  className = "",
  autoFocus = false,
}: ModelSearchFormProps) {
  const router = useRouter();
  const [query, setQuery] = useState(defaultQuery);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    router.push(
      trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : "/search",
    );
  }

  const isLarge = size === "large";

  return (
    <form
      onSubmit={handleSubmit}
      className={`flex w-full items-center gap-2 ${className}`}
      role="search"
    >
      <label htmlFor="model-search" className="sr-only">
        型番で検索
      </label>
      <input
        id="model-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="例: ES-LV9N / EW-DL23"
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        className={`min-w-0 flex-1 border border-gray-200 bg-white text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-orange-400 focus:ring-1 focus:ring-orange-400/40 ${
          isLarge
            ? "rounded-2xl px-4 py-3.5 text-base shadow-sm sm:text-lg"
            : "rounded-xl px-3 py-2 text-sm"
        }`}
      />
      <button
        type="submit"
        className={`shrink-0 bg-orange-500 font-medium text-white transition-colors hover:bg-orange-600 ${
          isLarge
            ? "rounded-2xl px-5 py-3.5 text-base sm:px-6 sm:text-lg"
            : "rounded-xl px-3 py-2 text-sm"
        }`}
      >
        検索
      </button>
    </form>
  );
}
