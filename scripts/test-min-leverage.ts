import { SIGNAL_MIN_LEVERAGE } from "../src/config/trading.ts";
import { liquidationPrice } from "../src/lib/leverage.ts";
import { leverageForNewSignal, leverageForStop, stopClearsLiquidation } from "../src/lib/signalRisk.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function main() {
  assert(SIGNAL_MIN_LEVERAGE === 20, `default SIGNAL_MIN_LEVERAGE should be 20, got ${SIGNAL_MIN_LEVERAGE}`);

  const raised = leverageForNewSignal({
    direction: "LONG",
    entry: 100,
    sl: 97.6,
    maxLeverage: 50,
    atrCap: 10,
  });
  assert(!("reject" in raised), "a stop that clears 20x should be issued");
  assert(raised.leverage >= 20, `new signal leverage should be at least 20x, got ${raised.leverage}`);
  assert(raised.leverageMin === 20, `new signal leverage min should be 20, got ${raised.leverageMin}`);
  assert(stopClearsLiquidation("LONG", 100, 97.6, raised.leverage), "raised leverage must still clear liquidation with the buffer");

  const computed = leverageForStop({
    direction: "LONG",
    entry: 100,
    sl: 97.6,
    maxLeverage: 50,
    atrCap: 10,
  });
  assert(computed != null && computed <= 10, `ATR cap should keep the raw computed leverage at or below 10, got ${computed}`);
  assert(raised.leverage === Math.max(computed, 20), "final leverage should be the max of the computed leverage and 20");

  const wide = leverageForNewSignal({
    direction: "SHORT",
    entry: 100,
    sl: 104.5,
    maxLeverage: 50,
    atrCap: 20,
  });
  assert("reject" in wide && wide.reject === "liquidation", "a stop inside the 20x liquidation buffer must be rejected");
  const liq = liquidationPrice("SHORT", 100, 20);
  assert(104.5 >= liq - 0.4, "fixture stop should sit at or beyond the buffered 20x liquidation");

  const capped = leverageForNewSignal({
    direction: "LONG",
    entry: 100,
    sl: 97.6,
    maxLeverage: 15,
    atrCap: 15,
  });
  assert("reject" in capped && capped.reject === "leverage-max", "a pair whose exchange max is below 20x must be rejected");

  const exchangeCap = leverageForNewSignal({
    direction: "LONG",
    entry: 100,
    sl: 98.2,
    maxLeverage: 25,
    atrCap: 50,
  });
  assert(!("reject" in exchangeCap), "25x exchange max should still allow a safe 20x signal");
  assert(exchangeCap.leverage <= 25, `leverage must respect the exchange max, got ${exchangeCap.leverage}`);
  assert(exchangeCap.leverage >= 20, "exchange-capped leverage should still be at least 20x");

  console.log("test-min-leverage: ok", {
    minLeverage: SIGNAL_MIN_LEVERAGE,
    raised: raised.leverage,
    exchangeCap: exchangeCap.leverage,
  });
}

main();
