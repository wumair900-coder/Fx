import {
  KSA_TIMEZONE,
  formatKsaChartTick,
  formatKsaChartTime,
  formatKsaDateTime,
  formatKsaShortDateTime,
  formatKsaTime,
} from "../src/lib/ksaTime.ts";
import { formatTime } from "../src/lib/format.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const utcStamp = "2026-12-27T07:00:00Z";
const epochSeconds = Math.floor(new Date(utcStamp).getTime() / 1000);

assert(KSA_TIMEZONE === "Asia/Riyadh", "KSA timezone must be Asia/Riyadh");
assert(formatKsaTime(utcStamp).startsWith("10:00:00"), `07:00 UTC must be 10:00 KSA, got ${formatKsaTime(utcStamp)}`);
assert(formatKsaDateTime(utcStamp).includes("10:00:00"), `datetime must show 10:00:00 KSA, got ${formatKsaDateTime(utcStamp)}`);
assert(formatKsaDateTime(utcStamp).includes("KSA"), "datetime must label KSA");
assert(formatKsaShortDateTime(utcStamp).includes("10:00"), `short datetime must show 10:00 KSA, got ${formatKsaShortDateTime(utcStamp)}`);
assert(formatKsaChartTime(epochSeconds).includes("10:00:00"), `chart time must show 10:00:00 KSA, got ${formatKsaChartTime(epochSeconds)}`);
assert(formatKsaChartTick(epochSeconds, 3) === "10:00", `chart tick must show 10:00 KSA, got ${formatKsaChartTick(epochSeconds, 3)}`);
assert(formatTime(utcStamp).includes("10:00:00"), `shared formatTime must show KSA clock, got ${formatTime(utcStamp)}`);
assert(formatTime(utcStamp).includes("KSA"), "shared formatTime must label KSA");
assert(!formatTime(utcStamp).includes("UTC"), "shared formatTime must not keep the UTC label");
assert(formatKsaDateTime("not-a-date") === "—", "invalid timestamps stay dashed");

console.log("ksa time tests passed");
