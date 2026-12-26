import { tradingConfig } from "../config/trading";
import { closeDb } from "../lib/db";
import { checkHits } from "../lib/store";

let stopping = false;

async function tick() {
  const started = Date.now();
  try {
    const result = await checkHits();
    console.info(
      JSON.stringify({
        event: "tracker_tick",
        checked: result.checked,
        updated: result.updated,
        events: result.events,
        ms: Date.now() - started,
        at: new Date().toISOString(),
      }),
    );
  } catch (error) {
    console.error("[tracker]", error instanceof Error ? error.message : error);
  }
}

async function main() {
  console.info(`[tracker] starting, interval ${tradingConfig.trackerIntervalMs}ms`);
  await tick();
  const timer = setInterval(() => {
    if (!stopping) void tick();
  }, tradingConfig.trackerIntervalMs);

  const shutdown = async () => {
    stopping = true;
    clearInterval(timer);
    await closeDb();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();
