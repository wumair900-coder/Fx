import { MAINTENANCE_MARGIN_RATE } from "../config/trading";
import { liquidationPrice } from "./leverage";
import type { Candle, DataStamp } from "./types";

export const HEATMAP_LEVERAGE_TIERS = [5, 10, 20, 50] as const;
export const HEATMAP_MODEL_LABEL =
  "Estimated from live MEXC OI, swings & leverage tiers";

export type HeatmapSide = "long" | "short";

export type LiquidationZone = {
  leverage: number;
  side: HeatmapSide;
  price: number;
  distancePct: number;
  estimatedOiShare: number;
  intensity: number;
  nearSwing: boolean;
};

export type HeatmapBin = {
  priceLow: number;
  priceHigh: number;
  mid: number;
  intensity: number;
  longIntensity: number;
  shortIntensity: number;
  cluster: boolean;
  sweepArea: boolean;
};

export type LiquidityCluster = {
  side: HeatmapSide;
  price: number;
  intensity: number;
  label: string;
};

export type SweepArea = {
  side: "buy_side" | "sell_side";
  price: number;
  swing: number;
  label: string;
};

export type LiquidationHeatmap = {
  symbol: string;
  lastPrice: number;
  markPrice: number;
  holdVol: number;
  contractSize: number;
  estimatedNotionalOi: number;
  swingHigh: number;
  swingLow: number;
  zones: LiquidationZone[];
  bins: HeatmapBin[];
  clusters: LiquidityCluster[];
  sweepAreas: SweepArea[];
  modelLabel: string;
  lastUpdated: string;
  stamp: DataStamp;
  priceStamp: DataStamp;
  oiStamp: DataStamp;
};

function finitePositive(value: number) {
  return Number.isFinite(value) && value > 0;
}

export function recentSwings(candles: Candle[], lookback = 40) {
  const window = candles.slice(-Math.max(10, lookback));
  if (!window.length) {
    return { swingHigh: Number.NaN, swingLow: Number.NaN };
  }
  return {
    swingHigh: Math.max(...window.map((candle) => candle.high)),
    swingLow: Math.min(...window.map((candle) => candle.low)),
  };
}

export function estimatedOiShare(holdVol: number, leverage: number, tiers: readonly number[] = HEATMAP_LEVERAGE_TIERS) {
  if (!finitePositive(holdVol) || !finitePositive(leverage) || !tiers.length) return 0;
  // Transparent assumption: live holdVol is split evenly across the published leverage tiers.
  return holdVol / tiers.length;
}

export function zoneIntensity(input: {
  estimatedOiShare: number;
  leverage: number;
  nearSwing: boolean;
}) {
  const leverageWeight = Math.min(1, input.leverage / 50);
  const swingBoost = input.nearSwing ? 1.35 : 1;
  return Number((input.estimatedOiShare * (0.55 + 0.45 * leverageWeight) * swingBoost).toFixed(4));
}

export function buildLiquidationZones(input: {
  markPrice: number;
  holdVol: number;
  swingHigh: number;
  swingLow: number;
  leverages?: readonly number[];
}): LiquidationZone[] {
  const mark = input.markPrice;
  const leverages = input.leverages ?? HEATMAP_LEVERAGE_TIERS;
  const swingBand = mark * 0.004;
  const zones: LiquidationZone[] = [];
  for (const leverage of leverages) {
    const share = estimatedOiShare(input.holdVol, leverage, leverages);
    const longPrice = liquidationPrice("LONG", mark, leverage);
    const shortPrice = liquidationPrice("SHORT", mark, leverage);
    const longNear =
      finitePositive(input.swingLow) && Math.abs(longPrice - input.swingLow) <= swingBand;
    const shortNear =
      finitePositive(input.swingHigh) && Math.abs(shortPrice - input.swingHigh) <= swingBand;
    zones.push({
      leverage,
      side: "long",
      price: longPrice,
      distancePct: Number((((mark - longPrice) / mark) * 100).toFixed(4)),
      estimatedOiShare: Number(share.toFixed(4)),
      intensity: zoneIntensity({ estimatedOiShare: share, leverage, nearSwing: longNear }),
      nearSwing: longNear,
    });
    zones.push({
      leverage,
      side: "short",
      price: shortPrice,
      distancePct: Number((((shortPrice - mark) / mark) * 100).toFixed(4)),
      estimatedOiShare: Number(share.toFixed(4)),
      intensity: zoneIntensity({ estimatedOiShare: share, leverage, nearSwing: shortNear }),
      nearSwing: shortNear,
    });
  }
  return zones.sort((a, b) => b.price - a.price);
}

export function buildHeatmapBins(input: {
  markPrice: number;
  zones: LiquidationZone[];
  swingHigh: number;
  swingLow: number;
  binCount?: number;
}): HeatmapBin[] {
  const prices = input.zones.map((zone) => zone.price).filter(finitePositive);
  if (!prices.length || !finitePositive(input.markPrice)) return [];
  const min = Math.min(...prices, input.markPrice) * 0.995;
  const max = Math.max(...prices, input.markPrice) * 1.005;
  const count = Math.max(12, Math.min(36, input.binCount ?? 24));
  const width = (max - min) / count || 1;
  const bins: HeatmapBin[] = Array.from({ length: count }, (_, index) => {
    const priceLow = min + index * width;
    const priceHigh = priceLow + width;
    return {
      priceLow,
      priceHigh,
      mid: (priceLow + priceHigh) / 2,
      intensity: 0,
      longIntensity: 0,
      shortIntensity: 0,
      cluster: false,
      sweepArea: false,
    };
  });

  for (const zone of input.zones) {
    const idx = Math.max(0, Math.min(count - 1, Math.floor((zone.price - min) / width)));
    const bin = bins[idx];
    bin.intensity += zone.intensity;
    if (zone.side === "long") bin.longIntensity += zone.intensity;
    else bin.shortIntensity += zone.intensity;
  }

  const maxIntensity = Math.max(...bins.map((bin) => bin.intensity), 0);
  const clusterCutoff = maxIntensity * 0.62;
  const sweepPad = input.markPrice * 0.003;
  for (const bin of bins) {
    bin.intensity = Number(bin.intensity.toFixed(4));
    bin.longIntensity = Number(bin.longIntensity.toFixed(4));
    bin.shortIntensity = Number(bin.shortIntensity.toFixed(4));
    bin.cluster = maxIntensity > 0 && bin.intensity >= clusterCutoff;
    const nearHigh =
      finitePositive(input.swingHigh) &&
      bin.priceHigh >= input.swingHigh &&
      bin.priceLow <= input.swingHigh + sweepPad;
    const nearLow =
      finitePositive(input.swingLow) &&
      bin.priceLow <= input.swingLow &&
      bin.priceHigh >= input.swingLow - sweepPad;
    bin.sweepArea = Boolean(nearHigh || nearLow);
  }
  return bins.sort((a, b) => b.mid - a.mid);
}

export function identifyClusters(bins: HeatmapBin[], markPrice: number): LiquidityCluster[] {
  return bins
    .filter((bin) => bin.cluster && bin.intensity > 0)
    .map((bin) => {
      const side: HeatmapSide = bin.mid >= markPrice ? "short" : "long";
      return {
        side,
        price: Number(bin.mid.toFixed(8)),
        intensity: bin.intensity,
        label:
          side === "short"
            ? "Short-liquidation liquidity cluster above price"
            : "Long-liquidation liquidity cluster below price",
      };
    });
}

export function identifySweepAreas(input: {
  swingHigh: number;
  swingLow: number;
  markPrice: number;
}): SweepArea[] {
  const areas: SweepArea[] = [];
  if (finitePositive(input.swingHigh)) {
    areas.push({
      side: "buy_side",
      price: Number((input.swingHigh * 1.0015).toFixed(8)),
      swing: input.swingHigh,
      label: "Potential buy-side liquidity sweep above the recent swing high",
    });
  }
  if (finitePositive(input.swingLow)) {
    areas.push({
      side: "sell_side",
      price: Number((input.swingLow * 0.9985).toFixed(8)),
      swing: input.swingLow,
      label: "Potential sell-side liquidity sweep below the recent swing low",
    });
  }
  return areas;
}

export function buildLiquidationHeatmap(input: {
  symbol: string;
  lastPrice: number;
  markPrice: number;
  holdVol: number;
  contractSize?: number;
  candles: Candle[];
  fetchedAt: string;
  priceSource: string;
  oiSource: string;
}): LiquidationHeatmap {
  const markPrice = finitePositive(input.markPrice) ? input.markPrice : input.lastPrice;
  if (!finitePositive(markPrice) || !finitePositive(input.lastPrice)) {
    throw new Error("Live MEXC mark/last price is required for the estimated liquidation heatmap");
  }
  if (!Number.isFinite(input.holdVol) || input.holdVol < 0) {
    throw new Error("Live MEXC open interest is required for the estimated liquidation heatmap");
  }
  const contractSize = finitePositive(input.contractSize ?? 1) ? Number(input.contractSize ?? 1) : 1;
  const swings = recentSwings(input.candles);
  const zones = buildLiquidationZones({
    markPrice,
    holdVol: input.holdVol,
    swingHigh: swings.swingHigh,
    swingLow: swings.swingLow,
  });
  const bins = buildHeatmapBins({
    markPrice,
    zones,
    swingHigh: swings.swingHigh,
    swingLow: swings.swingLow,
  });
  return {
    symbol: input.symbol,
    lastPrice: input.lastPrice,
    markPrice,
    holdVol: input.holdVol,
    contractSize,
    estimatedNotionalOi: Number((input.holdVol * contractSize * markPrice).toFixed(4)),
    swingHigh: swings.swingHigh,
    swingLow: swings.swingLow,
    zones,
    bins,
    clusters: identifyClusters(bins, markPrice),
    sweepAreas: identifySweepAreas({
      swingHigh: swings.swingHigh,
      swingLow: swings.swingLow,
      markPrice,
    }),
    modelLabel: HEATMAP_MODEL_LABEL,
    lastUpdated: input.fetchedAt,
    stamp: {
      kind: "inferred",
      source: `${HEATMAP_MODEL_LABEL}. Not an exchange-private liquidation book. Maintenance margin ${MAINTENANCE_MARGIN_RATE}.`,
      fetchedAt: input.fetchedAt,
    },
    priceStamp: {
      kind: "exchange",
      source: input.priceSource,
      fetchedAt: input.fetchedAt,
    },
    oiStamp: {
      kind: "exchange",
      source: input.oiSource,
      fetchedAt: input.fetchedAt,
    },
  };
}
