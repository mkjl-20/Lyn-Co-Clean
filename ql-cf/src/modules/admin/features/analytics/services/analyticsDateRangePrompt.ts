export interface AnalyticsDateRangePromptResult {
  from: string;
  to: string;
}

interface ParsedDate {
  value: string;
  hasExplicitYear: boolean;
}

const monthNumbers: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function dateString(year: number, month: number, day: number) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDateToken(token: string, defaultYear: number): ParsedDate | null {
  const value = token.trim().replace(/,/g, "");
  const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const isoDate = dateString(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    return isValidDate(isoDate) ? { value: isoDate, hasExplicitYear: true } : null;
  }

  const monthDayMatch = value.match(/^([a-z]+)\.?\s+(\d{1,2})(?:\s+(\d{4}))?$/i);
  const dayMonthMatch = value.match(/^(\d{1,2})\s+([a-z]+)\.?(?:\s+(\d{4}))?$/i);
  const numericMatch = value.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  let year = defaultYear;
  let month: number;
  let day: number;
  let hasExplicitYear = false;

  if (monthDayMatch) {
    month = monthNumbers[monthDayMatch[1].slice(0, 3).toLowerCase()] ?? 0;
    day = Number(monthDayMatch[2]);
    if (monthDayMatch[3]) {
      year = Number(monthDayMatch[3]);
      hasExplicitYear = true;
    }
  } else if (dayMonthMatch) {
    day = Number(dayMonthMatch[1]);
    month = monthNumbers[dayMonthMatch[2].slice(0, 3).toLowerCase()] ?? 0;
    if (dayMonthMatch[3]) {
      year = Number(dayMonthMatch[3]);
      hasExplicitYear = true;
    }
  } else if (numericMatch) {
    month = Number(numericMatch[1]);
    day = Number(numericMatch[2]);
    if (numericMatch[3]) {
      year = Number(numericMatch[3]);
      hasExplicitYear = true;
    }
  } else {
    return null;
  }

  const parsedDate = dateString(year, month, day);
  return isValidDate(parsedDate) ? { value: parsedDate, hasExplicitYear } : null;
}

function addDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function shiftMonths(value: string, months: number) {
  const date = new Date(`${value}T00:00:00Z`);
  const monthIndex = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
  const year = Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12;
  const day = Math.min(date.getUTCDate(), daysInMonth(year, month + 1));
  return dateString(year, month + 1, day);
}

function shiftYears(value: string, years: number) {
  const date = new Date(`${value}T00:00:00Z`);
  const year = date.getUTCFullYear() + years;
  const month = date.getUTCMonth() + 1;
  const day = Math.min(date.getUTCDate(), daysInMonth(year, month));
  return dateString(year, month, day);
}

function range(from: string, to: string): AnalyticsDateRangePromptResult | null {
  return isValidDate(from) && isValidDate(to) && from <= to ? { from, to } : null;
}

export function parseAnalyticsDateRangePrompt(
  input: string,
  today: string,
): AnalyticsDateRangePromptResult | null {
  if (!isValidDate(today)) return null;
  const command = input.trim().toLowerCase();
  if (!command) return null;

  if (command === "today") return { from: today, to: today };
  if (command === "yesterday") {
    const yesterday = addDays(today, -1);
    return { from: yesterday, to: yesterday };
  }

  const yearSpan = command.match(/^(\d{4})\s*(?:to|through|[-–—])\s*(\d{4})$/);
  if (yearSpan) {
    const firstYear = Number(yearSpan[1]);
    const lastYear = Number(yearSpan[2]);
    if (firstYear < 1 || lastYear < firstYear || lastYear > 9998) return null;
    return range(dateString(firstYear, 1, 1), dateString(lastYear, 12, 31));
  }

  if (/^\d{4}$/.test(command)) {
    const year = Number(command);
    if (year < 1 || year > 9999) return null;
    return { from: dateString(year, 1, 1), to: dateString(year, 12, 31) };
  }

  const todayDate = new Date(`${today}T00:00:00Z`);
  if (command === "last week") {
    const daysSinceMonday = (todayDate.getUTCDay() + 6) % 7;
    const from = addDays(today, -(daysSinceMonday + 7));
    return { from, to: addDays(from, 6) };
  }
  if (command === "last month") {
    const firstOfThisMonth = dateString(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, 1);
    const to = addDays(firstOfThisMonth, -1);
    return { from: dateString(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 1), to };
  }
  if (command === "last year") {
    const year = todayDate.getUTCFullYear() - 1;
    return { from: dateString(year, 1, 1), to: dateString(year, 12, 31) };
  }
  if (command === "this month") {
    return { from: dateString(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, 1), to: today };
  }
  if (command === "this year") {
    return { from: dateString(todayDate.getUTCFullYear(), 1, 1), to: today };
  }

  const rolling = command.match(/^last\s+(\d+)\s+(day|days|week|weeks|month|months|year|years)$/);
  if (rolling) {
    const count = Number(rolling[1]);
    const unit = rolling[2].replace(/s$/, "");
    if (!Number.isSafeInteger(count) || count < 1) return null;
    let from: string;
    if (unit === "day") {
      if (count > 365000) return null;
      from = addDays(today, -(count - 1));
    } else if (unit === "week") {
      if (count > 52000) return null;
      from = addDays(today, -(count * 7 - 1));
    } else if (unit === "month") {
      if (count > 12000) return null;
      from = shiftMonths(today, -count);
    } else {
      if (count > 9999) return null;
      from = shiftYears(today, -count);
    }
    return range(from, today);
  }

  const byTo = command.match(/^(.+?)\s+to\s+(.+)$/);
  const byDash = command.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const span = byTo ?? byDash;
  if (!span) {
    const date = parseDateToken(command, Number(today.slice(0, 4)));
    return date ? { from: date.value, to: date.value } : null;
  }

  const from = parseDateToken(span[1], Number(today.slice(0, 4)));
  const to = parseDateToken(span[2], Number(today.slice(0, 4)));
  if (!from || !to) return null;
  if (to.value < from.value && !from.hasExplicitYear && !to.hasExplicitYear) {
    const nextYear = shiftYears(to.value, 1);
    return range(from.value, nextYear);
  }
  return range(from.value, to.value);
}
