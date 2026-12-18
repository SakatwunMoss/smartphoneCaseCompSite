import { formatJaDate } from "@/lib/format";

type SourceLinkProps = {
  sourceUrl: string;
  verified: boolean;
  verifiedAt?: string | null;
};

export function SourceLink({
  sourceUrl,
  verified,
  verifiedAt,
}: SourceLinkProps) {
  const dateLabel = verified ? formatJaDate(verifiedAt) : null;

  return (
    <p className="text-xs text-gray-500">
      出典:{" "}
      <a
        href={sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="text-orange-600 underline-offset-2 hover:underline"
      >
        メーカー情報
      </a>
      {verified ? (
        <span>
          {" "}
          · 確認済み
          {dateLabel ? `（${dateLabel}）` : null}
        </span>
      ) : (
        <span> · 未確認</span>
      )}
    </p>
  );
}
