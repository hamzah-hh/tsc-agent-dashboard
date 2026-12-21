import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock, Download } from 'lucide-react';
import { RosterShiftSaveResponse, RosterShiftsResponse, SHIFT_TIMES, addDays, dayLabel, istDay, periodOf, shiftLabel, weekStart } from '../shared/roster';
import { RosterApiError, rosterApi } from '../utils/rosterApi';
import { CARD } from './MetricTile';

interface ShiftPlannerProps {
  getIdToken: () => Promise<string>;
  /** the team shown in the roster above */
  teamKey: string;
  /** show only these agents (emails); undefined = everyone. "Set all" then changes only them. */
  only?: string[];
  onChanged?: () => void;
}

const input = 'border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-1.5 py-1 text-xs';
const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed';
const primary = `${btn} bg-brand-900 text-white dark:bg-accent dark:text-on-accent hover:bg-brand-800 dark:hover:bg-accent-hover`;
const outline = `${btn} border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover`;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const CLEAR = '__clear';

/** What a download covers. */
const EXPORTS = [
  { id: 'week', label: 'This week on screen' },
  { id: 'cycle', label: 'Current pay cycle' },
  { id: 'cycle-next', label: 'Next pay cycle' },
] as const;

/**
 * Shift start times for Store and Pre Sales callers, one week at a time. A TL picks a time per day, or one time for
 * an agent's whole week, or for everyone; days off (WO, PL) cannot get a time. Saving sends only what changed.
 */
export function ShiftPlanner({ getIdToken, teamKey, only, onChanged }: ShiftPlannerProps) {
  const today = istDay(Date.now());
  const [week, setWeek] = useState(() => weekStart(today));
  const [data, setData] = useState<RosterShiftsResponse | null>(null);
  const [error, setError] = useState<RosterApiError | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({}); // 'email|day' -> 'HH:MM' or '' (clear)
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [exportChoice, setExportChoice] = useState<string>('week');

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);

  const load = useCallback(async () => {
    try {
      const d = await rosterApi<RosterShiftsResponse>(getIdToken, 'GET', `/api/roster/shifts?from=${week}&to=${addDays(week, 6)}${teamKey ? `&team=${encodeURIComponent(teamKey)}` : ''}`);
      setData(d);
      setEdits({});
      setError(null);
    } catch (err: any) {
      setError(err instanceof RosterApiError ? err : new RosterApiError(0, err?.message || 'Could not load the shifts.'));
    }
  }, [getIdToken, week, teamKey]);

  useEffect(() => {
    load();
  }, [load]);

  const saved = useMemo(() => new Map((data?.shifts || []).map((s) => [`${s.agentEmail}|${s.day}`, s.start])), [data]);
  const offs = useMemo(() => new Map((data?.offs || []).map((o) => [`${o.agentEmail}|${o.day}`, o])), [data]);
  const editable = (email: string, day: string) => Boolean(data) && day >= data!.firstDay && !offs.has(`${email}|${day}`);
  const valueOf = (email: string, day: string) => {
    const k = `${email}|${day}`;
    return k in edits ? edits[k] : saved.get(k) || '';
  };
  const setCell = (email: string, day: string, v: string) =>
    setEdits((prev) => {
      const k = `${email}|${day}`;
      const next = { ...prev };
      if ((saved.get(k) || '') === v) delete next[k];
      else next[k] = v;
      return next;
    });
  const setRow = (email: string, v: string) => {
    for (const d of days) if (editable(email, d)) setCell(email, d, v);
  };
  const agents = (data?.agents || []).filter((a) => !only || only.includes(a.email));
  const setAll = (v: string) => {
    for (const a of agents) setRow(a.email, v);
  };

  const changes = Object.entries(edits);
  // Changes made before the filter was set are kept and saved too: say so
  const hiddenChanges = only ? changes.filter(([k]) => !only.includes(k.split('|')[0])).length : 0;
  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const items = changes.map(([k, v]) => {
        const [agentEmail, day] = k.split('|');
        return { agentEmail, day, start: v || null };
      });
      const out = await rosterApi<RosterShiftSaveResponse>(getIdToken, 'PUT', '/api/roster/shifts', { items });
      const parts = [`Saved ${out.saved} shift${out.saved === 1 ? '' : 's'}`];
      if (out.cleared) parts.push(`cleared ${out.cleared}`);
      let text = parts.join(', ') + '. The agents are told.';
      if (out.skipped.length) {
        const name = (e: string) => data?.agents.find((a) => a.email === e)?.name || e;
        text += ` Not saved: ${out.skipped.map((s) => `${name(s.agentEmail)} ${dayLabel(s.day)} (${s.reason.replace(/\.$/, '').toLowerCase()})`).join('; ')}.`;
      }
      setMessage({ ok: out.skipped.length === 0, text });
      await load();
      onChanged?.();
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    const range =
      exportChoice === 'week'
        ? { from: week, to: addDays(week, 6) }
        : periodOf('cycle', today, exportChoice === 'cycle-next' ? 1 : 0);
    try {
      const res = await fetch(`/api/roster/export-grid?from=${range.from}&to=${range.to}${teamKey ? `&team=${encodeURIComponent(teamKey)}` : ''}`, {
        headers: { Authorization: `Bearer ${await getIdToken()}` },
      });
      if (!res.ok) throw new Error('Could not export.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `roster_shifts_${range.from}_to_${range.to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Could not export.' });
    }
  };

  if (error) {
    if (error.status === 403 || error.status === 404) return null;
    return (
      <div className={`${CARD} text-xs text-slate-600 dark:text-slate-300`}>
        <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-1 flex items-center gap-2"><Clock className="w-4 h-4 text-accent" /> Shift times</h3>
        {error.message}
      </div>
    );
  }
  if (!data) return <div className={`${CARD} text-xs text-slate-500 dark:text-slate-400`}>Loading shift times...</div>;
  if (data.agents.length === 0) return null; // no Store or Pre Sales callers in this team

  return (
    <div className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg flex items-center gap-2"><Clock className="w-4 h-4 text-accent" /> Shift times</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Store and Pre Sales callers. Pick a start time per day, or one for an agent's whole week. Days off cannot get a time. Each agent sees only their own.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setWeek(addDays(week, -7))} className={outline} aria-label="Previous week"><ChevronLeft className="w-3.5 h-3.5" /></button>
          <span className="text-xs font-semibold text-slate-800 dark:text-fg px-2 whitespace-nowrap">{dayLabel(week)} to {dayLabel(addDays(week, 6))}</span>
          <button type="button" onClick={() => setWeek(addDays(week, 7))} className={outline} aria-label="Next week"><ChevronRight className="w-3.5 h-3.5" /></button>
          {week !== weekStart(today) && <button type="button" onClick={() => setWeek(weekStart(today))} className={outline}>This week</button>}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="text-xs border-collapse min-w-full">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-white dark:bg-panel text-left px-2 py-1 font-bold text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wide">Agent</th>
              <th className="px-1 py-1 text-left font-bold text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wide">Whole week</th>
              {days.map((d, i) => (
                <th key={d} className={`px-1 py-1 text-center font-semibold ${i >= 5 ? 'bg-slate-50 dark:bg-raised' : ''} ${d === today ? 'border-b-2 border-accent' : ''}`}>
                  <span className="block text-[9px] uppercase text-slate-500 dark:text-slate-400">{WEEKDAYS[i]}</span>
                  <span className="block font-mono text-slate-900 dark:text-fg">{Number(d.slice(8))}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {agents.length > 0 && <tr className="border-t border-slate-100 dark:border-line">
              <td className="sticky left-0 z-10 bg-white dark:bg-panel px-2 py-1 whitespace-nowrap text-slate-500 dark:text-slate-400 italic">{only ? 'Agents shown' : 'Everyone'}</td>
              <td className="px-1 py-1">
                <select aria-label={only ? 'Set the week of the agents shown' : "Set everyone's week"} value="-" onChange={(e) => e.target.value !== '-' && setAll(e.target.value === CLEAR ? '' : e.target.value)} className={input}>
                  <option value="-">Set all...</option>
                  {SHIFT_TIMES.map((t) => <option key={t} value={t}>{shiftLabel(t)}</option>)}
                  <option value={CLEAR}>Clear all</option>
                </select>
              </td>
              <td colSpan={7} />
            </tr>}
            {agents.length === 0 && (
              <tr><td colSpan={9} className="px-2 py-2 text-slate-500 dark:text-slate-400">None of the agents shown has shift times (Store and Pre Sales callers only).</td></tr>
            )}
            {agents.map((a) => (
              <tr key={a.email} className="border-t border-slate-100 dark:border-line">
                <td className="sticky left-0 z-10 bg-white dark:bg-panel px-2 py-1 whitespace-nowrap font-semibold text-slate-900 dark:text-fg">
                  {a.name}
                  <span className="ml-1 text-[9px] font-normal text-slate-500 dark:text-slate-400">{a.agentType === 'PRE_SALES' ? 'Pre Sales' : 'Store'}</span>
                </td>
                <td className="px-1 py-1">
                  <select aria-label={`Set ${a.name}'s week`} value="-" onChange={(e) => e.target.value !== '-' && setRow(a.email, e.target.value === CLEAR ? '' : e.target.value)} className={input}>
                    <option value="-">Set week...</option>
                    {SHIFT_TIMES.map((t) => <option key={t} value={t}>{shiftLabel(t)}</option>)}
                    <option value={CLEAR}>Clear week</option>
                  </select>
                </td>
                {days.map((d, i) => {
                  const off = offs.get(`${a.email}|${d}`);
                  const k = `${a.email}|${d}`;
                  const v = valueOf(a.email, d);
                  const changed = k in edits;
                  return (
                    <td key={d} className={`px-0.5 py-1 text-center ${i >= 5 ? 'bg-slate-50 dark:bg-raised' : ''}`}>
                      {off ? (
                        <span className="inline-block px-1.5 py-0.5 rounded font-bold text-[10px] bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200" title={off.status === 'pending' ? 'Waiting for approval' : undefined}>
                          {off.kind}{off.status === 'pending' ? '?' : ''}
                        </span>
                      ) : d < data.firstDay ? (
                        <span className="text-[10px] text-slate-500 dark:text-slate-400">{v ? shiftLabel(v) : '-'}</span>
                      ) : (
                        <select
                          aria-label={`${a.name}, ${dayLabel(d)}`}
                          value={v}
                          onChange={(e) => setCell(a.email, d, e.target.value)}
                          className={`${input} ${changed ? 'ring-2 ring-amber-400' : ''}`}
                        >
                          <option value="">-</option>
                          {SHIFT_TIMES.map((t) => <option key={t} value={t}>{shiftLabel(t)}</option>)}
                        </select>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] text-slate-500 dark:text-slate-400">WO = weekly off, PL = planned leave, ? = waiting for approval. Days before {dayLabel(data.firstDay)} can no longer be changed. A day off booked later replaces the shift on that day.</p>

      {message && (
        <div role="status" className={`mt-3 rounded-lg px-3 py-2 text-xs font-semibold ${message.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300'}`}>{message.text}</div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || changes.length === 0} onClick={save} className={primary}>
          {changes.length ? `Save ${changes.length} change${changes.length === 1 ? '' : 's'}` : 'Save'}
        </button>
        {changes.length > 0 && <button type="button" disabled={busy} onClick={() => setEdits({})} className={outline}>Undo changes</button>}
        {hiddenChanges > 0 && <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">{hiddenChanges} of these for agents hidden by the filter</span>}
        <span className="ml-auto flex items-center gap-2">
          <select aria-label="Shift export period" value={exportChoice} onChange={(e) => setExportChoice(e.target.value)} className={input}>
            {EXPORTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          <button type="button" onClick={download} className={`${outline} inline-flex items-center gap-1.5`}><Download className="w-3.5 h-3.5" /> Export roster grid</button>
        </span>
      </div>
    </div>
  );
}
