import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { buildMonthGrid, localDayKey } from '../../shared/calendar';

interface DateJumpCalendarProps {
  countsByDay: Record<string, number>;
  initialMonth: { year: number; month: number };
  onSelect: (dayKey: string) => void;
  onClose: () => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

export function DateJumpCalendar({ countsByDay, initialMonth, onSelect, onClose }: DateJumpCalendarProps) {
  const [year, setYear] = useState(initialMonth.year);
  const [month, setMonth] = useState(initialMonth.month);
  const [mode, setMode] = useState<'days' | 'months'>('days');
  const popoverRef = useRef<HTMLDivElement>(null);

  const cells = useMemo(() => buildMonthGrid(year, month, countsByDay), [year, month, countsByDay]);
  const monthsWithMedia = useMemo(() => {
    const result = new Set<string>();
    for (const [key, count] of Object.entries(countsByDay)) {
      if (count > 0) result.add(key.slice(0, 7));
    }
    return result;
  }, [countsByDay]);
  const hasAnyThisMonth = monthsWithMedia.has(`${year}-${String(month).padStart(2, '0')}`);
  const now = new Date();
  const todayKey = localDayKey(now.getFullYear(), now.getMonth() + 1, now.getDate());

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      // The anchor button toggles the popover itself; clicks on it must not be
      // treated as an outside-click (otherwise the button could never close it).
      if (target?.closest?.('.calendar-anchor')) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const shiftMonth = (delta: number) => {
    let nextMonth = month + delta;
    let nextYear = year;
    while (nextMonth < 1) {
      nextMonth += 12;
      nextYear -= 1;
    }
    while (nextMonth > 12) {
      nextMonth -= 12;
      nextYear += 1;
    }
    setYear(nextYear);
    setMonth(nextMonth);
    setMode('days');
  };

  const goToday = () => {
    if (countsByDay[todayKey]) {
      onSelect(todayKey);
      return;
    }
    setYear(now.getFullYear());
    setMonth(now.getMonth() + 1);
    setMode('days');
  };

  return (
    <div className="calendar-popover" ref={popoverRef} role="dialog" aria-label="日历：按日期定位">
      <div className="calendar-head">
        {mode === 'days' ? (
          <>
            <button type="button" className="calendar-nav" onClick={() => shiftMonth(-1)} aria-label="上个月" title="上个月">
              <ChevronLeft size={17} />
            </button>
            <button
              type="button"
              className="calendar-title"
              onClick={() => setMode('months')}
              aria-label={`选择年份和月份，当前是 ${year}年${month}月`}
              title="选择年份和月份"
            >
              {year}年{month}月
              <ChevronDown size={13} />
            </button>
            <button type="button" className="calendar-nav" onClick={() => shiftMonth(1)} aria-label="下个月" title="下个月">
              <ChevronRight size={17} />
            </button>
          </>
        ) : (
          <>
            <button type="button" className="calendar-nav" onClick={() => setYear((value) => value - 1)} aria-label="上一年" title="上一年">
              <ChevronLeft size={17} />
            </button>
            <button
              type="button"
              className="calendar-title"
              onClick={() => setMode('days')}
              aria-label={`返回 ${year}年 的月历`}
              title="返回月历"
            >
              {year}年
              <CalendarDays size={13} />
            </button>
            <button type="button" className="calendar-nav" onClick={() => setYear((value) => value + 1)} aria-label="下一年" title="下一年">
              <ChevronRight size={17} />
            </button>
          </>
        )}
        <button type="button" className="calendar-close" onClick={onClose} aria-label="关闭日历" title="关闭日历">
          <X size={15} />
        </button>
      </div>

      {mode === 'days' ? (
        <>
          <div className="calendar-weekdays" aria-hidden="true">
            {WEEKDAYS.map((weekday) => (
              <span key={weekday}>{weekday}</span>
            ))}
          </div>
          <div className="calendar-grid">
            {cells.map((cell, index) =>
              cell ? (
                <button
                  key={cell.key}
                  type="button"
                  className={`calendar-day ${cell.count > 0 ? 'has-media' : ''} ${cell.key === todayKey ? 'is-today' : ''}`}
                  disabled={cell.count === 0}
                  onClick={() => onSelect(cell.key)}
                  aria-label={`${year}年${month}月${cell.day}日${cell.count > 0 ? `，${cell.count} 个瞬间` : '，没有内容'}`}
                  title={cell.count > 0 ? `${month}月${cell.day}日 · ${cell.count} 个瞬间` : `${month}月${cell.day}日 · 没有内容`}
                  data-calendar-day={cell.key}
                >
                  <span className="calendar-day-number">{cell.day}</span>
                  {cell.count > 0 && <span className="calendar-day-count">{cell.count > 99 ? '99+' : cell.count}</span>}
                </button>
              ) : (
                <span key={`blank-${index}`} className="calendar-day is-blank" aria-hidden="true" />
              ),
            )}
          </div>
          <div className="calendar-foot">
            <span>{hasAnyThisMonth ? '点亮的日期有照片或视频' : '这个月还没有照片或视频'}</span>
            <button type="button" className="calendar-today" onClick={goToday}>
              今天
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="calendar-months" aria-label={`${year}年月份`}>
            {MONTHS.map((label, index) => {
              const value = index + 1;
              const hasMedia = monthsWithMedia.has(`${year}-${String(value).padStart(2, '0')}`);
              return (
                <button
                  key={label}
                  type="button"
                  className={`calendar-month ${hasMedia ? 'has-media' : ''} ${value === month ? 'is-selected' : ''}`}
                  onClick={() => {
                    setMonth(value);
                    setMode('days');
                  }}
                  aria-label={`${year}年${value}月${hasMedia ? '，有内容' : '，没有内容'}`}
                  title={hasMedia ? '有内容' : '没有内容'}
                >
                  {label}
                  {hasMedia && <i aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <div className="calendar-foot">
            <span>选年月后，再点具体日期</span>
            <button type="button" className="calendar-today" onClick={() => setMode('days')}>
              返回月历
            </button>
          </div>
        </>
      )}
    </div>
  );
}
