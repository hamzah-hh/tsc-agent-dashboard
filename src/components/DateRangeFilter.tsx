import { useState } from 'react';

const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** True when a YYYY-MM-DD date is inside the range (an empty end is open). */
export function inDateRange(date: string | undefined, from: string, to: string): boolean {
  if (!date) return !from && !to;
  const d = date.slice(0, 10);
  return (!from || d >= from) && (!to || d <= to);
}

/** Month to date: the 1st of the month of the newest data day (never before the first data day) up to that day. */
export function mtdRange(min: string, max: string): [string, string] {
  if (!max) return ['', ''];
  const start = max.slice(0, 8) + '01';
  return [start < min ? min : start, max];
}

/** The range a page filters by: month to date until the viewer picks another one. */
export function useDateRange(min: string, max: string) {
  const [custom, setCustom] = useState<[string, string] | null>(null);
  const [from, to] = custom ?? mtdRange(min, max);
  return { from, to, set: (f: string, t: string) => setCustom([f, t]) };
}

interface DateRangeFilterProps {
  from: string;
  to: string;
  /** The first and last day that have data: the bounds of the pickers and of the quick buttons. */
  min: string;
  max: string;
  onChange: (from: string, to: string) => void;
}

/** From / to data-date pickers with quick ranges, for tables that list one row per day. */
export function DateRangeFilter({ from, to, min, max, onChange }: DateRangeFilterProps) {
  const last7 = max ? (addDays(max, -6) < min ? min : addDays(max, -6)) : '';
  const [mtdFrom, mtdTo] = mtdRange(min, max);
  const quick: Array<[string, string, string]> = [
    ['Month to date', mtdFrom, mtdTo],
    ['All dates', min, max],
    ['Last 7 days', last7, max],
    ['Latest day', max, max],
  ];
  const isAll = (!from && !to) || (from === min && to === max);
  return (
    <div className="dates" role="group" aria-label="Data dates">
      <div className="segments">
        {quick.map(([label, f, t]) => (
          <button
            key={label}
            type="button"
            disabled={!max}
            onClick={() => onChange(f, t)}
            aria-pressed={label === 'All dates' ? isAll && !(mtdFrom === min) : from === f && to === t}
          >
            {label}
          </button>
        ))}
      </div>
      <input type="date" value={from} min={min || undefined} max={to || max || undefined} onChange={(e) => onChange(e.target.value, to)} aria-label="From data date" />
      <span>to</span>
      <input type="date" value={to} min={from || min || undefined} max={max || undefined} onChange={(e) => onChange(from, e.target.value)} aria-label="To data date" />
    </div>
  );
}
