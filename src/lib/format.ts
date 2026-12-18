/** 円表示（例: ¥1,980） */
export function formatYen(amount: number): string {
  return new Intl.NumberFormat("ja-JP", {
    style: "currency",
    currency: "JPY",
    maximumFractionDigits: 0,
  }).format(amount);
}

/** 1か月あたりコスト（小数は四捨五入して円表示） */
export function formatMonthlyCost(amount: number): string {
  return `${formatYen(Math.round(amount))}/月`;
}

/** ISO 日時を日本語の年月日に */
export function formatJaDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Tokyo",
  }).format(date);
}
