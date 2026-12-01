export type AnalyticsDateRangePreset =
  | "today"
  | "yesterday"
  | "last-7-days"
  | "last-30-days"
  | "last-month"
  | "this-year"
  | "custom";

export const analyticsDateRangePresets: { id: AnalyticsDateRangePreset; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last-7-days", label: "Last 7 days" },
  { id: "last-30-days", label: "Last 30 days" },
  { id: "last-month", label: "Last month" },
  { id: "this-year", label: "This year" },
  { id: "custom", label: "Custom range" },
];

export function toDateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addCalendarDays(value: string, amount: number) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return toDateInputValue(date);
}

export function getAnalyticsPresetRange(
  preset: Exclude<AnalyticsDateRangePreset, "custom">,
  today: string,
) {
  const todayDate = new Date(`${today}T12:00:00`);
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const yesterday = addCalendarDays(today, -1);
      return { from: yesterday, to: yesterday };
    }
    case "last-7-days":
      return { from: addCalendarDays(today, -6), to: today };
    case "last-30-days":
      return { from: addCalendarDays(today, -29), to: today };
    case "last-month": {
      const from = new Date(todayDate.getFullYear(), todayDate.getMonth() - 1, 1, 12);
      const to = new Date(todayDate.getFullYear(), todayDate.getMonth(), 0, 12);
      return { from: toDateInputValue(from), to: toDateInputValue(to) };
    }
    case "this-year":
      return { from: `${todayDate.getFullYear()}-01-01`, to: today };
    default: {
      const unexpectedPreset: never = preset;
      throw new Error(`Unsupported date range preset: ${unexpectedPreset}`);
    }
  }
}

export function getMatchingAnalyticsPreset(from: string, to: string, today: string) {
  for (const preset of analyticsDateRangePresets) {
    if (preset.id === "custom") continue;
    const range = getAnalyticsPresetRange(preset.id, today);
    if (range.from === from && range.to === to) return preset.id;
  }
  return "custom";
}

export function getInclusiveAnalyticsDayCount(from: string, to: string) {
  const fromTime = new Date(`${from}T00:00:00Z`).getTime();
  const toTime = new Date(`${to}T00:00:00Z`).getTime();
  return Math.floor((Math.max(fromTime, toTime) - Math.min(fromTime, toTime)) / 86_400_000) + 1;
}
