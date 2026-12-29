import React from 'react';
import { ExportCsvButton } from './ExportCsvButton';
import { SortTh } from './SortTh';
import { useSort } from '../utils/useSort';
import { csvName, csvStamp } from '../utils/csv';
import { AGENT_BREAK_COLUMNS as BREAK_COLUMNS, BreakDay, hms, idleAcwPct } from '../shared/teamOps';

interface AgentBreaksSectionProps {
  /** The agent's break days in the chosen date range, newest first; null while loading. */
  days: BreakDay[] | null;
  error: string | null;
  agentName: string;
  /** Summary tiles shown above the table. */
  summary?: React.ReactNode;
}


/** The agent's own Breaks tab days, newest first; a value past its daily limit is red. */
export function AgentBreaksSection({ days, error, agentName, summary }: AgentBreaksSectionProps) {
  const valueOf = (d: BreakDay, key: (typeof BREAK_COLUMNS)[number]['key']): number | null =>
    key === 'idleAcwPct' ? idleAcwPct(d.idleAcw, d.staffed) : d[key];
  const show = (key: (typeof BREAK_COLUMNS)[number]['key'], v: number | null) =>
    v === null ? '-' : key === 'idleAcwPct' ? `${v.toFixed(1)}%` : hms(v);
  const isRed = (col: (typeof BREAK_COLUMNS)[number], v: number | null) =>
    v !== null && ((col.limitSec !== undefined && Math.round(v) > col.limitSec) || (col.limitPct !== undefined && v > col.limitPct));

  const sort = useSort<BreakDay>(days || [], {
    date: (d) => d.date,
    day: (d) => d.dayType,
    ...Object.fromEntries(BREAK_COLUMNS.map((c) => [c.key, (d: BreakDay) => valueOf(d, c.key)])),
  });
  const rows = sort.sorted;

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h3>Day by day</h3>
          <p>Daily limits: Bio 20m, First 15m, Lunch 30m, Last 15m, Total break 1h 20m, Idle + ACW 30.6% of staffed time. Red is over the limit.</p>
        </div>
        <ExportCsvButton
          filename={csvName('breaks', agentName, csvStamp())}
          disabled={!days || days.length === 0}
          getRows={() => [
            ['Date', 'Day', ...BREAK_COLUMNS.map((c) => c.label)],
            ...(days || []).map((d) => [
              d.date,
              d.dayType === 0.5 ? 'Half Day' : 'Full Day',
              ...BREAK_COLUMNS.map((c) => show(c.key, valueOf(d, c.key))),
            ]),
          ]}
        />
      </div>
      {summary}
      {error ? (
        <div className="empty">{error}</div>
      ) : days === null ? (
        <div className="empty">Loading...</div>
      ) : days.length === 0 ? (
        <div className="empty">No break data in this date range</div>
      ) : (
        <div className="sheet-scroll sheet-tall">
          <table className="sheet">
            <thead>
              <tr>
                <SortTh sort={sort} k="date">Date</SortTh>
                <SortTh sort={sort} k="day">Day</SortTh>
                {BREAK_COLUMNS.map((c) => (
                  <SortTh key={c.key} sort={sort} k={c.key} right>{c.label}</SortTh>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{d.dayType === 0.5 ? 'Half Day' : 'Full Day'}</td>
                  {BREAK_COLUMNS.map((c) => {
                    const v = valueOf(d, c.key);
                    return (
                      <td key={c.key} className={isRed(c, v) ? 'is-missed-text' : undefined}>
                        {show(c.key, v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
