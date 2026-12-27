import { formatTime } from "@/lib/format";
import type { DataStamp } from "@/lib/types";

export default function DataBadge({ stamp }: { stamp?: DataStamp | null }) {
  if (!stamp) return null;
  return (
    <span className={`data-badge ${stamp.kind === "exchange" ? "exchange" : "inferred"}`}>
      {stamp.kind === "exchange" ? "Exchange Data" : "Inferred / Estimated"}
      <small>
        {stamp.source} · {formatTime(stamp.fetchedAt)}
      </small>
    </span>
  );
}
