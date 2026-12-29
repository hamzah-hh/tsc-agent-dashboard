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
  return (
    <div className="row between">
      <div className="row">
        <button type="button" className="btn btn-icon" disabled={!can.back} onClick={() => onChange(view, offset - 1)} aria-label="Previous period">
          <ChevronLeft className="icon" />
        </button>
        <h3 className="center" aria-live="polite">{period.label}</h3>
        <button type="button" className="btn btn-icon" disabled={!can.forward} onClick={() => onChange(view, offset + 1)} aria-label="Next period">
          <ChevronRight className="icon" />
        </button>
        {offset !== 0 && (
          <button type="button" onClick={() => onChange(view, 0)} className="link">
            Today
          </button>
        )}
      </div>
      <div className="segments" role="group" aria-label="View">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => view !== v.id && onChange(v.id, 0)}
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
    ? 'is-waiting'
    : e.kind === 'PL'
    ? 'is-leave'
    : e.kind === 'OH'
    ? 'is-leave'
    : 'is-off';

/** Colours of the attendance marks (shared with the TL grid). */
export const MARK_CLASS: Record<AttendanceMark, string> = {
  P: 'tag tag-good',
  HD: 'tag tag-warn',
  A: 'tag tag-bad',
  UPL: 'tag tag-bad',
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
      <div className="days days-head">
        {WEEKDAYS.map((n, i) => (
          <div key={n} className={i >= 5 ? 'is-weekend' : undefined}>
            {n}
          </div>
        ))}
      </div>
      <div className="days">
        {cells.map((day) => {
          const d = Number(day.slice(8));
          const outside = day < period.from || day > period.to;
          if (outside) {
            return (
              <div key={day} aria-hidden className="day is-outside">
                {d}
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
              className={`day ${entry ? tint(entry) : full ? 'is-full' : info?.weekend ? 'is-weekend' : ''} ${day === today ? 'is-today' : ''} ${past ? 'is-past' : ''}`}
            >
              <span className="day-top">
                <span>
                  {d}
                  {(d === 1 || day === period.from) && <small> {monthName(day)}</small>}
                </span>
                {info?.locked && !past && <Lock className="icon" aria-hidden />}
              </span>
              {entry ? (
                <span className="strong">
                  {entry.kind}
                  {(entry.status === 'pending' || entry.cancelRequested) && <span aria-hidden>?</span>}
                </span>
              ) : mark ? (
                <span title={`${ATTENDANCE_LABEL[mark.mark]}${mark.staffed ? `, staffed ${durationText(mark.staffed)}` : ''}`} className={MARK_CLASS[mark.mark]}>
                  {mark.mark}
                </span>
              ) : holiday ? (
                <span title={`Optional holiday: ${holiday}`} className="truncate strong">
                  OH<span className="wide-only"> {holiday}</span>
                </span>
              ) : info && !past ? (
                <span className={`truncate ${info.weekend ? 'note' : full ? 'is-missed-text' : 'note'}`}>
                  {info.weekend ? (
                    <>
                      TL<span className="wide-only"> OK</span>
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
