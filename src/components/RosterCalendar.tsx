import React from 'react';
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { ATTENDANCE_LABEL, AttendanceMark, RosterAttendanceDay, RosterDayInfo, RosterEntryDTO, RosterPeriod, RosterView, addDays, dayLabel, durationText, periodOf, weekEnd, weekStart } from '../shared/roster';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const VIEWS: Array<{ id: RosterView; label: string }> = [
  { id: 'cycle', label: 'Pay cycle' },
  { id: 'month', label: 'Calendar month' },
];

const monthName = (day: string) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' });

/** How far back and forward the arrows go: one period back, and as far as leave can be booked. */
export const canShift = (view: RosterView, today: string, offset: number, lastDay: string) => ({
  back: offset > -1,
  forward: periodOf(view, today, offset + 1).from <= lastDay,
});

/** Arrows and the period's name on the left, the Pay cycle / Calendar month switch on the right. */
export function PeriodBar({ view, offset, today, lastDay, onChange }: { view: RosterView; offset: number; today: string; lastDay: string; onChange: (view: RosterView, offset: number) => void }) {
  const period = periodOf(view, today, offset);
  const can = canShift(view, today, offset, lastDay);
  const arrow = 'w-8 h-8 inline-flex items-center justify-center rounded-full border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover disabled:opacity-30 disabled:cursor-not-allowed';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <button type="button" className={arrow} disabled={!can.back} onClick={() => onChange(view, offset - 1)} aria-label="Previous period">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <h3 className="text-sm font-bold text-slate-950 dark:text-fg text-center min-w-[11rem]" aria-live="polite">{period.label}</h3>
        <button type="button" className={arrow} disabled={!can.forward} onClick={() => onChange(view, offset + 1)} aria-label="Next period">
          <ChevronRight className="w-4 h-4" />
        </button>
        {offset !== 0 && (
          <button type="button" onClick={() => onChange(view, 0)} className="text-xs font-semibold text-accent hover:underline">
            Today
          </button>
        )}
      </div>
      <div className="inline-flex rounded-lg border border-slate-300 dark:border-line p-0.5" role="group" aria-label="View">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => view !== v.id && onChange(v.id, 0)}
            className={`px-3 py-1 rounded-md text-xs font-bold ${view === v.id ? 'bg-brand-900 text-white dark:bg-accent dark:text-on-accent' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-hover'}`}
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const tint = (e: Pick<RosterEntryDTO, 'status' | 'kind' | 'cancelRequested'>) =>
  e.status === 'pending' || e.cancelRequested
    ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200'
    : e.kind === 'PL'
    ? 'bg-indigo-100 text-indigo-900 dark:bg-indigo-500/20 dark:text-indigo-200'
    : e.kind === 'OH'
    ? 'bg-cyan-100 text-cyan-900 dark:bg-cyan-500/20 dark:text-cyan-200'
    : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200';

/** Colours of the attendance marks (shared with the TL grid). */
export const MARK_CLASS: Record<AttendanceMark, string> = {
  P: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  HD: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  A: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300',
  UPL: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-500/15 dark:text-fuchsia-300',
};

interface MonthGridProps {
  period: RosterPeriod;
  today: string;
  days: Map<string, RosterDayInfo>;
  /** the agent's pending or approved entry on a day */
  entryOn: (day: string) => RosterEntryDTO | undefined;
  selected: string | null;
  onSelect: (day: string) => void;
  /** past days: the attendance mark from staffed time */
  markOn?: (day: string) => RosterAttendanceDay | undefined;
  /** the optional holiday listed on a day, if any */
  holidayOn?: (day: string) => string | undefined;
  /** past days with a mark or a day off can be opened (to read them and ask the TL to check) */
  pastClickable?: boolean;
}

/** The whole period on one screen: full weeks (Monday first), with the days outside the period greyed out. */
export function MonthGrid({ period, today, days, entryOn, selected, onSelect, markOn, holidayOn, pastClickable }: MonthGridProps) {
  const cells: string[] = [];
  for (let d = weekStart(period.from); d <= weekEnd(period.to); d = addDays(d, 1)) cells.push(d);

  return (
    <div>
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5">
        {WEEKDAYS.map((n, i) => (
          <div key={n} className={`text-center text-[11px] uppercase tracking-wide font-bold ${i >= 5 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}>
            {n}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((day) => {
          const d = Number(day.slice(8));
          const outside = day < period.from || day > period.to;
          if (outside) {
            return (
              <div key={day} aria-hidden className="min-h-[56px] sm:min-h-[68px] rounded-lg bg-slate-100/70 dark:bg-raised/40 p-1.5 sm:p-2">
                <span className="text-xs font-mono text-slate-400 dark:text-slate-600">{d}</span>
              </div>
            );
          }
          const info = days.get(day);
          const entry = entryOn(day);
          const past = day < today;
          const full = !past && info && !info.weekend && info.left === 0;
          const mark = past && !entry ? markOn?.(day) : undefined;
          const holiday = !past && !entry ? holidayOn?.(day) : undefined;
          return (
            <button
              key={day}
              type="button"
              disabled={past ? !(pastClickable && (entry || mark)) : !info}
              onClick={() => onSelect(day)}
              aria-label={`${dayLabel(day)}${entry ? `, ${entry.kind}${entry.cancelRequested ? ' cancel waiting for TL' : entry.status === 'pending' ? ' waiting for TL' : ''}` : ''}`}
              aria-pressed={selected === day}
              className={`min-h-[56px] sm:min-h-[68px] min-w-0 rounded-lg border p-1.5 sm:p-2 text-left flex flex-col justify-between gap-1 transition ${
                selected === day ? 'border-accent ring-2 ring-accent/60' : day === today ? 'border-accent' : entry ? 'border-transparent' : 'border-slate-200 dark:border-line'
              } ${entry ? tint(entry) : full ? 'bg-rose-50 dark:bg-rose-500/10' : info?.weekend ? 'bg-amber-50/60 dark:bg-amber-500/5' : 'bg-white dark:bg-panel'} ${
                past ? `cursor-default ${entry || mark ? 'opacity-80' : 'opacity-50'}` : 'hover:shadow-sm hover:border-slate-400 dark:hover:border-slate-500'
              }`}
            >
              <span className="flex items-center justify-between gap-1">
                <span className="text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-fg">
                  {d}
                  {(d === 1 || day === period.from) && <span className="ml-1 text-[9px] font-semibold uppercase text-slate-500 dark:text-slate-400">{monthName(day)}</span>}
                </span>
                {info?.locked && !past && <Lock className="w-3 h-3 shrink-0 text-slate-400" aria-hidden />}
              </span>
              {entry ? (
                <span className="text-[10px] sm:text-[11px] font-extrabold leading-tight whitespace-nowrap">
                  {entry.kind}
                  {(entry.status === 'pending' || entry.cancelRequested) && <span aria-hidden>?</span>}
                </span>
              ) : mark ? (
                <span title={`${ATTENDANCE_LABEL[mark.mark]}${mark.staffed ? `, staffed ${durationText(mark.staffed)}` : ''}`} className={`self-start px-1 rounded text-[10px] font-extrabold leading-tight ${MARK_CLASS[mark.mark]}`}>
                  {mark.mark}
                </span>
              ) : holiday ? (
                <span title={`Optional holiday: ${holiday}`} className="text-[10px] font-bold leading-tight truncate text-cyan-700 dark:text-cyan-300">
                  OH<span className="hidden sm:inline font-normal"> {holiday}</span>
                </span>
              ) : info && !past ? (
                <span className={`text-[10px] leading-tight truncate ${info.weekend ? 'text-slate-400 dark:text-slate-500' : full ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500 dark:text-slate-400'}`}>
                  {info.weekend ? (
                    <>
                      TL<span className="hidden sm:inline"> OK</span>
                    </>
                  ) : full ? 'Full' : `${info.left} left`}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
