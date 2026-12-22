export interface CalendarDayCell {
  day: number;
  key: string;
  count: number;
}

export function localDayKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseDayKey(key: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(year, month, 0).getDate()) return null;
  return { year, month, day };
}

/**
 * Monday-first calendar rows for a month. Leading/trailing blanks are null so the
 * result is always a multiple of seven cells. Counts come from the filtered timeline
 * (so the calendar reflects exactly what the user is looking at).
 */
export function buildMonthGrid(
  year: number,
  month: number,
  countsByDay: Record<string, number>,
): (CalendarDayCell | null)[] {
  const firstWeekday = new Date(year, month - 1, 1).getDay(); // 0 = Sunday
  const offset = (firstWeekday + 6) % 7; // Monday-first
  const days = new Date(year, month, 0).getDate();
  const total = Math.ceil((offset + days) / 7) * 7;
  return Array.from({ length: total }, (_, index) => {
    const day = index - offset + 1;
    if (day < 1 || day > days) return null;
    const key = localDayKey(year, month, day);
    return { day, key, count: countsByDay[key] ?? 0 };
  });
}

/** Keys look like YYYY-MM-DD; invalid/unknown groups are ignored. */
export function calendarCountsFromGroups(
  groups: { key: string; entries: unknown[] }[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const group of groups) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(group.key)) counts[group.key] = group.entries.length;
  }
  return counts;
}
