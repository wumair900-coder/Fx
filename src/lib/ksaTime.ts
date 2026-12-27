export const KSA_TIMEZONE = "Asia/Riyadh";

export type KsaChartTime =
  | number
  | string
  | { year: number; month: number; day: number };

const DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: KSA_TIMEZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const SHORT_DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: KSA_TIMEZONE,
  hourCycle: "h23",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: KSA_TIMEZONE,
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const TIME_MINUTE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: KSA_TIMEZONE,
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});

const DAY_MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: KSA_TIMEZONE,
  day: "2-digit",
  month: "short",
});

const MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: KSA_TIMEZONE,
  month: "short",
});

const YEAR_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: KSA_TIMEZONE,
  year: "numeric",
});

function parseInstant(value: string | number | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const ms = Math.abs(value) < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function chartTimeToDate(time: KsaChartTime): Date | null {
  if (typeof time === "number") {
    if (!Number.isFinite(time) || time <= 0) return null;
    const date = new Date(time * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof time === "string") {
    const businessDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(time);
    if (businessDay) {
      const date = new Date(Date.UTC(Number(businessDay[1]), Number(businessDay[2]) - 1, Number(businessDay[3])));
      return Number.isNaN(date.getTime()) ? null : date;
    }
    return parseInstant(time);
  }
  if (time && typeof time === "object" && "year" in time && "month" in time && "day" in time) {
    const date = new Date(Date.UTC(time.year, time.month - 1, time.day));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export function formatKsaDateTime(value: string | number | Date): string {
  const date = parseInstant(value);
  if (!date) return "—";
  return `${DATE_TIME_FORMAT.format(date)} KSA`;
}

export function formatKsaTime(value: string | number | Date): string {
  const date = parseInstant(value);
  if (!date) return "—";
  return `${TIME_FORMAT.format(date)} KSA`;
}

export function formatKsaShortDateTime(value: string | number | Date): string {
  const date = parseInstant(value);
  if (!date) return "—";
  return `${SHORT_DATE_TIME_FORMAT.format(date)} KSA`;
}

export function formatKsaChartTime(time: KsaChartTime): string {
  const date = chartTimeToDate(time);
  if (!date) return "";
  return `${DATE_TIME_FORMAT.format(date)} KSA`;
}

export function formatKsaChartTick(time: KsaChartTime, tickMarkType: number): string {
  const date = chartTimeToDate(time);
  if (!date) return "";
  if (tickMarkType === 0) return YEAR_FORMAT.format(date);
  if (tickMarkType === 1) return MONTH_FORMAT.format(date);
  if (tickMarkType === 2) return DAY_MONTH_FORMAT.format(date);
  if (tickMarkType === 4) return TIME_FORMAT.format(date);
  return TIME_MINUTE_FORMAT.format(date);
}
