import { describe, expect, it } from 'vitest';
import {
  buildMonthGrid,
  calendarCountsFromGroups,
  localDayKey,
  parseDayKey,
} from '../src/shared/calendar';

describe('date-jump calendar helpers', () => {
  it('builds local YYYY-MM-DD keys and validates real calendar dates', () => {
    expect(localDayKey(2026, 2, 3)).toBe('2026-02-03');
    expect(parseDayKey('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseDayKey('2023-02-29')).toBeNull();
    expect(parseDayKey('2026-13-01')).toBeNull();
    expect(parseDayKey('unknown')).toBeNull();
    expect(parseDayKey('2026-12-21')).toEqual({ year: 2026, month: 12, day: 21 });
  });

  it('lays out a month Monday-first with leading blanks and media counts', () => {
    // 2026-12-01 is a Tuesday, so the first cell (Monday) is blank.
    const counts = { '2026-12-21': 3, '2026-12-08': 1 };
    const cells = buildMonthGrid(2026, 12, counts);
    expect(cells.length % 7).toBe(0);
    expect(cells[0]).toBeNull();
    expect(cells[1]).toEqual({ day: 1, key: '2026-12-01', count: 0 });
    const day21 = cells.find((cell) => cell?.key === '2026-12-21');
    expect(day21?.count).toBe(3);
    const day8 = cells.find((cell) => cell?.key === '2026-12-08');
    expect(day8?.count).toBe(1);
    expect(cells.filter((cell) => cell !== null)).toHaveLength(31);
    expect(cells.at(-1)?.day ?? 31).toBe(31);
  });

  it('handles leap years and a month that starts on Monday', () => {
    const leap = buildMonthGrid(2024, 2, {});
    expect(leap.find((cell) => cell !== null)?.day).toBe(1);
    expect(leap.find((cell) => cell !== null)?.key).toBe('2024-02-01');
    expect(leap.filter((cell) => cell !== null)).toHaveLength(29);
    const mondayStart = buildMonthGrid(2024, 1, { '2024-01-01': 2 });
    expect(mondayStart[0]).toEqual({ day: 1, key: '2024-01-01', count: 2 });
    expect(mondayStart.filter((cell) => cell !== null)).toHaveLength(31);
  });

  it('derives counts only from dated groups and ignores the unknown bucket', () => {
    expect(
      calendarCountsFromGroups([
        { key: '2026-12-21', entries: [1, 2, 3] },
        { key: '2024-06-15', entries: [1] },
        { key: 'unknown', entries: [1, 2] },
      ]),
    ).toEqual({ '2026-12-21': 3, '2024-06-15': 1 });
  });
});
