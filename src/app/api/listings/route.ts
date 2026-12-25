import { attachBiases, getMarketSnapshot } from "@/lib/market";
import type { Direction, Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim().toUpperCase();
    const scope = url.searchParams.get("scope") === "all" ? "all" : "usdt";
    const onlyNew = url.searchParams.get("new") === "1";
    const bias = url.searchParams.get("bias") as Direction | null;
    const minVolume = Number(url.searchParams.get("minVolume") || 0);
    const minChange = url.searchParams.get("minChange");
    const maxChange = url.searchParams.get("maxChange");
    const funding = url.searchParams.get("funding");
    const sort = url.searchParams.get("sort") || "volume";
    const tfParam = url.searchParams.get("tf") || "1h";
    const timeframe: Timeframe = TIMEFRAMES.includes(tfParam as Timeframe) ? (tfParam as Timeframe) : "1h";
    const withBias = url.searchParams.get("biasScan") === "1" || bias === "LONG" || bias === "SHORT";

    const snapshot = await getMarketSnapshot(scope);
    let listings = snapshot.listings.filter((item) => {
      if (q && !item.symbol.includes(q) && !item.baseCoin.toUpperCase().includes(q)) return false;
      if (onlyNew && !item.isNew) return false;
      if (minVolume && item.amount24 < minVolume) return false;
      if (minChange != null && minChange !== "") {
        const threshold = Number(minChange);
        if (threshold < 0) {
          if (item.change24h * 100 > threshold) return false;
        } else if (item.change24h * 100 < threshold) {
          return false;
        }
      }
      if (maxChange != null && maxChange !== "" && item.change24h * 100 > Number(maxChange)) return false;
      if (funding === "positive" && !(item.fundingRate > 0)) return false;
      if (funding === "negative" && !(item.fundingRate < 0)) return false;
      return true;
    });

    if (sort === "change") listings.sort((a, b) => b.change24h - a.change24h);
    else if (sort === "changeAsc") listings.sort((a, b) => a.change24h - b.change24h);
    else if (sort === "funding") listings.sort((a, b) => b.fundingRate - a.fundingRate);
    else if (sort === "fundingAsc") listings.sort((a, b) => a.fundingRate - b.fundingRate);
    else if (sort === "new") listings.sort((a, b) => b.createTime - a.createTime);
    else listings.sort((a, b) => b.amount24 - a.amount24);

    if (withBias) {
      const scanSet = listings.slice(0, 40);
      await attachBiases(scanSet, timeframe, 40);
      if (bias === "LONG" || bias === "SHORT") {
        listings = scanSet.filter((item) => item.bias === bias);
      } else {
        listings = [...scanSet, ...listings.slice(40)];
      }
    }

    return Response.json({
      listings,
      total: snapshot.listings.length,
      matched: listings.length,
      overview: snapshot.overview,
      meta: snapshot.meta,
      biasScan: withBias,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load listings";
    return Response.json({ error: message, listings: [], meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() } }, { status: 503 });
  }
}
