import {
  LIQUIDATION_BUFFER_PCT,
  MAX_SL_PCT,
  MIN_CONFLUENCE_SCORE,
  MIN_VOLUME_RATIO,
  RSI_LONG_MAX,
  RSI_SHORT_MIN,
  SL_ATR_MIN,
  SL_ATR_MULTIPLIER,
} from "../src/config/trading.ts";
import { liquidationPrice } from "../src/lib/leverage.ts";
import {
  entryFilterReason,
  leverageForNewSignal,
  leverageForStop,
  publishRejection,
  sizeSignalLevels,
  slDistancePct,
  stopClearsLiquidation,
} from "../src/lib/signalRisk.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function main() {
  assert(MIN_CONFLUENCE_SCORE === 78, `default min score should be 78, got ${MIN_CONFLUENCE_SCORE}`);
  assert(MIN_VOLUME_RATIO === 0.9, `default min volume ratio should be 0.9, got ${MIN_VOLUME_RATIO}`);
  assert(MAX_SL_PCT === 5, `default max SL percent should be 5, got ${MAX_SL_PCT}`);
  assert(RSI_LONG_MAX === 70 && RSI_SHORT_MIN === 30, "RSI extreme defaults changed");

  const sized = sizeSignalLevels({ direction: "LONG", entry: 100, atr: 2, scale: 4 });
  assert(!("reject" in sized), "2 ATR on a 100 entry should size");
  const dist = 100 - sized.sl;
  assert(dist >= SL_ATR_MIN * 2 - 1e-9 && dist <= SL_ATR_MULTIPLIER * 2 + 1e-9, `SL distance ${dist} outside 0.8-1.5 ATR`);
  assert(Math.abs(sized.tp1 - (100 + sized.risk)) < 1e-9, "TP1 should be 1R");
  assert(Math.abs(sized.tp2 - (100 + sized.risk * 2)) < 1e-9, "TP2 should be 2R");
  assert(Math.abs(sized.tp3 - (100 + sized.risk * 3)) < 1e-9, "TP3 should be 3R");
  assert(sized.slPct <= MAX_SL_PCT, `sized SL ${sized.slPct}% exceeds cap`);

  const structured = sizeSignalLevels({
    direction: "LONG",
    entry: 100,
    atr: 2,
    scale: 4,
    support: 97.2,
  });
  assert(!("reject" in structured), "support inside the cap should size");
  assert(structured.sl < 97.2, `SL ${structured.sl} should sit beyond support 97.2`);
  assert(structured.slPct <= MAX_SL_PCT, "structural SL exceeded the cap");

  const shortStructured = sizeSignalLevels({
    direction: "SHORT",
    entry: 100,
    atr: 2,
    scale: 4,
    resistance: 102.8,
  });
  assert(!("reject" in shortStructured), "resistance inside the cap should size");
  assert(shortStructured.sl > 102.8, `SL ${shortStructured.sl} should sit beyond resistance 102.8`);

  const wide = sizeSignalLevels({ direction: "LONG", entry: 0.12672, atr: 0.02, scale: 5 });
  assert("reject" in wide && wide.reject === "sl-cap", "a stop wider than 5% of entry must be rejected");

  const banSlPct = slDistancePct(0.12672, 0.09749);
  assert(banSlPct > 20, `BAN example SL should be about 23%, got ${banSlPct}`);
  assert(
    publishRejection({ direction: "LONG", entry: 0.12672, sl: 0.09749, leverage: 20 }) === "sl-cap",
    "BAN-style 23% stop at 20x must be rejected",
  );
  const banLiq = liquidationPrice("LONG", 0.12672, 20);
  assert(0.09749 < banLiq, "BAN stop is beyond the 20x liquidation price");

  const safeLev = leverageForStop({
    direction: "LONG",
    entry: 100,
    sl: sized.sl,
    maxLeverage: 50,
    atrCap: 20,
  });
  assert(safeLev != null && safeLev >= 1, "a capped ATR stop should have a safe leverage");
  assert(stopClearsLiquidation("LONG", 100, sized.sl, safeLev), "derived leverage must clear the stop with a buffer");
  const liq = liquidationPrice("LONG", 100, safeLev);
  assert(liq <= sized.sl - 100 * (LIQUIDATION_BUFFER_PCT / 100) + 1e-9, "liquidation is not comfortably beyond the stop");
  if (safeLev < 20) {
    assert(!stopClearsLiquidation("LONG", 100, sized.sl, safeLev + 1) || safeLev + 1 > 20, "leverage should be the highest safe value under the ATR cap");
  }

  const tightStopLev = leverageForStop({
    direction: "SHORT",
    entry: 100,
    sl: 104.5,
    maxLeverage: 50,
    atrCap: 20,
  });
  assert(tightStopLev != null && tightStopLev < 20, `4.5% short stop should force computed leverage below 20x, got ${tightStopLev}`);
  assert(stopClearsLiquidation("SHORT", 100, 104.5, tightStopLev), "short leverage must keep liquidation beyond the stop");
  assert(publishRejection({ direction: "SHORT", entry: 100, sl: 104.5, leverage: 20 }) === "liquidation", "20x with a 4.5% stop must fail the liquidation check");
  const tightFinal = leverageForNewSignal({
    direction: "SHORT",
    entry: 100,
    sl: 104.5,
    maxLeverage: 50,
    atrCap: 20,
  });
  assert("reject" in tightFinal && tightFinal.reject === "liquidation", "a 4.5% stop must be rejected at the 20x minimum instead of lowering leverage");

  assert(entryFilterReason({ direction: "LONG", rsi: 62, volumeRatio: 1.1, htf: "LONG" }) == null, "aligned long should pass filters");
  assert(entryFilterReason({ direction: "LONG", rsi: 62, volumeRatio: 1.1, htf: "SHORT" }) === "against-4h-long", "long against 4h trend must fail");
  assert(entryFilterReason({ direction: "SHORT", rsi: 40, volumeRatio: 1.1, htf: null }) === "htf-flat", "flat higher timeframe must fail");
  assert(String(entryFilterReason({ direction: "LONG", rsi: 62, volumeRatio: 0.55, htf: "LONG" })).startsWith("volume-ratio"), "0.55x volume must fail");
  assert(String(entryFilterReason({ direction: "LONG", rsi: 74, volumeRatio: 1.2, htf: "LONG" })).startsWith("rsi-extreme"), "long at RSI 74 must fail");
  assert(String(entryFilterReason({ direction: "SHORT", rsi: 26, volumeRatio: 1.2, htf: "SHORT" })).startsWith("rsi-extreme"), "short at RSI 26 must fail");

  console.log("test-signal-quality: ok", {
    minScore: MIN_CONFLUENCE_SCORE,
    minVolumeRatio: MIN_VOLUME_RATIO,
    maxSlPct: MAX_SL_PCT,
    sampleSl: sized.sl,
    sampleLeverage: safeLev,
  });
}

main();
