import { PushToggle } from './PushToggle';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, History, Users } from 'lucide-react';
import { ATTENDANCE_FROM, ATTENDANCE_LABEL, AttendanceMark, isStaffCorrectionDay, KIND_LABEL, RosterKind, ROSTER_RULES, RosterAttendanceDay, RosterDayInfo, durationText, RosterEntryDTO, RosterSwapDTO, RosterTeamResponse, RosterView, addDays, dayLabel, defaultWeekdayLimit, isDay, isWeekend, istDay, periodOf } from '../shared/roster';
import { MARK_CLASS, PeriodBar } from './RosterCalendar';
import { SwapCodeResetCard } from './WoSwapCode';
import { ShiftPlanner } from './ShiftPlanner';
import { AgentFilter } from './AgentFilter';
import { RosterApiError, newRequestId, rosterApi } from '../utils/rosterApi';
import { CARD } from './MetricTile';
import { CHIP, chipClass, statusText } from './RosterTab';

const CHIP_PENDING = CHIP.pending;
const CHIP_CLOSED = CHIP.closed;

interface StaffRosterTabProps {
  getIdToken: () => Promise<string>;
  userRole: 'superAdmin' | 'manager' | 'tl';
  /** Called after a change, so the tab badge can refresh. */
  onChanged?: () => void;
}

type TeamData = RosterTeamResponse & { teamKey: string };
interface ApprovalsData {
  entries: RosterEntryDTO[];
  loads: Record<string, { used: number; limit: number | null }>;
  count: number;
}
interface AuditItem {
  id: number;
  at: string;
  actor: string;
  actorRole: string;
  action: string;
  agentName: string | null;
  day: string | null;
  note: string | null;
  detail: Record<string, any>;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const input = 'border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-2 py-1 text-xs';
const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed';
const primary = `${btn} bg-brand-900 text-white dark:bg-accent dark:text-on-accent hover:bg-brand-800 dark:hover:bg-accent-hover`;
const outline = `${btn} border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover`;
const danger = `${btn} border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10`;

/** The periods a manager can download. 'custom' uses the two date boxes. */
const EXPORT_PERIODS: { id: string; label: string; view?: RosterView; offset?: number }[] = [
  { id: 'cycle', label: 'Current pay cycle', view: 'cycle', offset: 0 },
  { id: 'cycle-prev', label: 'Previous pay cycle', view: 'cycle', offset: -1 },
  { id: 'cycle-next', label: 'Next pay cycle', view: 'cycle', offset: 1 },
  { id: 'month', label: 'This month', view: 'month', offset: 0 },
  { id: 'month-prev', label: 'Last month', view: 'month', offset: -1 },
  { id: 'month-next', label: 'Next month', view: 'month', offset: 1 },
  { id: 'custom', label: 'Custom dates' },
];

/** The TL's (or a manager's) view: team grid, limits, approvals, history. */
export function StaffRosterTab({ getIdToken, userRole, onChanged }: StaffRosterTabProps) {
  const [team, setTeam] = useState<TeamData | null>(null);
  const [approvals, setApprovals] = useState<ApprovalsData | null>(null);
  const [swaps, setSwaps] = useState<RosterSwapDTO[]>([]);
  const [rejectingSwap, setRejectingSwap] = useState<string | null>(null);
  const [error, setError] = useState<RosterApiError | null>(null);
  const [teamKey, setTeamKey] = useState('');
  // Agents to show (emails); empty = everyone
  const [agentFilter, setAgentFilter] = useState<string[]>([]);
  const [period, setPeriod] = useState<{ view: RosterView; offset: number }>({ view: 'cycle', offset: 0 });
  const [cell, setCell] = useState<{ email: string; day: string } | null>(null);
  const [limitDay, setLimitDay] = useState<string | null>(null);
  const [limitValue, setLimitValue] = useState('');
  const [allDaysValue, setAllDaysValue] = useState('');
  const [note, setNote] = useState('');
  // A waiting request whose Approve (over the limit) or Reject was chosen, and the reason typed for it
  const [choice, setChoice] = useState<{ id: string; mode: 'approve' | 'reject' } | null>(null);
  const [rowNote, setRowNote] = useState('');
  const [override, setOverride] = useState(false);
  const [markChoice, setMarkChoice] = useState<string>('');
  const panelRef = useRef<HTMLDivElement | null>(null);
  // The day panel opens under the grid, often below the screen: bring it into view when a day is picked
  useEffect(() => {
    if (cell) panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [cell]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [audit, setAudit] = useState<AuditItem[] | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [exportChoice, setExportChoice] = useState('cycle');
  const [exportFrom, setExportFrom] = useState(() => periodOf('cycle', istDay(Date.now())).from);
  const [exportTo, setExportTo] = useState(() => periodOf('cycle', istDay(Date.now())).to);

  const load = useCallback(async () => {
    try {
      const { from, to } = periodOf(period.view, istDay(Date.now()), period.offset);
      const t = await rosterApi<TeamData>(getIdToken, 'GET', `/api/roster/team?from=${from}&to=${to}${teamKey ? `&team=${encodeURIComponent(teamKey)}` : ''}`);
      setTeam(t);
      setAllDaysValue(t.allDaysLimit === null ? '' : String(t.allDaysLimit));
      if (!teamKey) setTeamKey(t.teamKey);
      setApprovals(await rosterApi<ApprovalsData>(getIdToken, 'GET', '/api/roster/approvals'));
      setSwaps((await rosterApi<{ items: RosterSwapDTO[] }>(getIdToken, 'GET', '/api/roster/swaps')).items);
      setError(null);
    } catch (err: any) {
      setError(err instanceof RosterApiError ? err : new RosterApiError(0, err?.message || 'Could not load the roster.'));
    }
  }, [getIdToken, teamKey, period]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!showAudit) return;
    rosterApi<{ items: AuditItem[] }>(getIdToken, 'GET', '/api/roster/audit')
      .then((r) => setAudit(r.items))
      .catch(() => setAudit([]));
  }, [showAudit, getIdToken, team]);

  const days = team?.days || [];
  const dayMap = useMemo(() => new Map(days.map((d) => [d.day, d])), [days]);
  const byAgentDay = useMemo(() => {
    const m = new Map<string, RosterEntryDTO>();
    for (const e of team?.entries || []) if (e.status === 'pending' || e.status === 'approved') m.set(`${e.agentEmail}|${e.day}`, e);
    return m;
  }, [team]);

  const markBy = useMemo(() => {
    const m = new Map<string, RosterAttendanceDay>();
    for (const a of team?.attendance || []) m.set(`${a.agentEmail}|${a.day}`, a);
    return m;
  }, [team]);

  const run = async (fn: () => Promise<unknown>, okText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage({ ok: true, text: okText });
      setNote('');
      setChoice(null);
      setRowNote('');
      setOverride(false);
      await load();
      onChanged?.();
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'That did not work.' });
    } finally {
      setBusy(false);
    }
  };

  const decide = (e: RosterEntryDTO, decision: 'approve' | 'reject', withOverride = false, noteText = note) =>
    run(() => rosterApi(getIdToken, 'POST', `/api/roster/entries/${e.id}/decision`, { decision, note: noteText.trim() || undefined, override: withOverride || undefined }), decision === 'approve' ? 'Approved.' : 'Rejected.');
  const decideSwap = (s: RosterSwapDTO, decision: 'approve' | 'reject') =>
    run(() => rosterApi(getIdToken, 'POST', `/api/roster/swaps/${s.id}/decision`, { decision, note: note.trim() || undefined }), decision === 'approve' ? 'Swap approved: the two weekly offs have traded places.' : 'Swap rejected.');
  const decideCancel = (e: RosterEntryDTO, decision: 'approve' | 'reject', noteText = note) =>
    run(() => rosterApi(getIdToken, 'POST', `/api/roster/entries/${e.id}/cancel-decision`, { decision, note: noteText.trim() || undefined }), decision === 'approve' ? 'Cancellation approved.' : 'Rejected: the day off stays.');
  const revoke = (e: RosterEntryDTO) => run(() => rosterApi(getIdToken, 'POST', `/api/roster/entries/${e.id}/revoke`, { note: note.trim() }), 'Revoked.');
  const setDayOff = (email: string, day: string, kind: RosterKind) =>
    run(() => rosterApi(getIdToken, 'POST', '/api/roster/entries', { agentEmail: email, day, kind, requestId: newRequestId(), reason: note.trim() || undefined, override: override || undefined }), 'Saved.');
  const saveMark = (email: string, day: string, mark: AttendanceMark | null) =>
    run(() => rosterApi(getIdToken, 'PUT', '/api/roster/attendance', { agentEmail: email, day, mark, reason: note.trim() }), mark ? `Marked ${mark}.` : 'Back to the mark from staffed time.');
  const saveLimit = (day: string | null, value: string) =>
    run(() => rosterApi(getIdToken, 'PUT', '/api/roster/limits', { team: team?.teamKey, day, maxInactive: Number(value), note: note.trim() || undefined }), 'Limit saved.');
  const clearLimit = (day: string | null) =>
    run(() => rosterApi(getIdToken, 'DELETE', `/api/roster/limits?team=${encodeURIComponent(team?.teamKey || '')}${day ? `&day=${day}` : ''}`), 'Limit cleared.');

  // Managers pick the period to download; a TL's download keeps the server's default (this week onwards)
  const exportRange = (): { from: string; to: string } | null => {
    if (userRole === 'tl') return null;
    const preset = EXPORT_PERIODS.find((p) => p.id === exportChoice);
    return preset?.view ? periodOf(preset.view, istDay(Date.now()), preset.offset) : { from: exportFrom, to: exportTo };
  };
  const range = exportRange();
  const rangeOk = !range || (isDay(range.from) && isDay(range.to) && range.from <= range.to);

  const exportCsv = async () => {
    try {
      const query = range ? `?from=${range.from}&to=${range.to}` : '';
      const res = await fetch(`/api/roster/export${query}`, { headers: { Authorization: `Bearer ${await getIdToken()}` } });
      if (!res.ok) throw new Error('Could not export.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = range ? `roster_${range.from}_to_${range.to}.csv` : `roster_${team?.today || 'export'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Could not export.' });
    }
  };

  if (error) {
    return (
      <div className={`${CARD} text-center text-sm`}>
        <p className="font-semibold text-slate-900 dark:text-fg">{error.status === 503 ? 'Rostering is temporarily unavailable.' : error.status === 404 ? 'Rostering is not switched on for your team yet.' : error.message}</p>
        {error.status !== 404 && <button onClick={load} className={`${primary} mt-3`}>Try again</button>}
      </div>
    );
  }
  if (!team) return <div className={`${CARD} text-center text-xs text-slate-500 dark:text-slate-400`}>Loading the team roster...</div>;

  // The agent filter covers every list on this page; limits and the counts under each date stay the whole team's
  const picked = team.agents.filter((a) => agentFilter.includes(a.email));
  const filtering = picked.length > 0;
  const pickedEmails = new Set(picked.map((a) => a.email));
  const pickedNames = new Set(picked.map((a) => a.name));
  const shows = (...emails: string[]) => !filtering || emails.some((e) => pickedEmails.has(e));
  const showsName = (name: string | null) => !filtering || (name !== null && pickedNames.has(name));
  const shownAgents = filtering ? picked : team.agents;
  const allPending = approvals?.entries || [];
  const pendingList = allPending.filter((e) => shows(e.agentEmail));
  const hiddenPending = allPending.length - pendingList.length;
  const workedOff = (team.workedOff || []).filter((w) => shows(w.agentEmail));
  const allSwaps = swaps.filter((s) => s.status === 'awaiting_tl' || s.status === 'awaiting_partner');
  const openSwaps = allSwaps.filter((s) => shows(s.requesterEmail, s.partnerEmail));
  const hiddenSwaps = allSwaps.filter((s) => s.status === 'awaiting_tl').length - openSwaps.filter((s) => s.status === 'awaiting_tl').length;
  const noWo = team.noWo.map((w) => ({ ...w, agents: w.agents.filter((n) => showsName(n)) })).filter((w) => w.agents.length > 0);
  const auditShown = audit?.filter((a) => showsName(a.agentName));
  const selEntry = cell ? byAgentDay.get(`${cell.email}|${cell.day}`) : undefined;
  const selInfo = cell ? dayMap.get(cell.day) : undefined;
  const selAgent = cell ? team.agents.find((a) => a.email === cell.email) : undefined;
  const selMark = cell ? markBy.get(`${cell.email}|${cell.day}`) : undefined;
  const selHoliday = cell ? team.holidays?.find((h) => h.date === cell.day)?.name : undefined;
  // A past day (from 25 Nov) the viewer can only change as a correction, with a reason
  const correcting = Boolean(cell && isStaffCorrectionDay(cell.day, userRole, Date.now()));
  const limitInfo: RosterDayInfo | undefined = limitDay ? dayMap.get(limitDay) : undefined;
  const isManager = userRole !== 'tl';

  return (
    <div className="space-y-6">
      <PushToggle getIdToken={getIdToken} />

      <div className={`${CARD} !p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3`}>
        <div>
          <h2 className="text-base font-bold text-slate-950 dark:text-fg flex items-center gap-2">
            <Users className="w-4 h-4 text-accent" /> Team roster
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {team.teamSize} agents. Set how many may be off each day (weekly offs and planned leave together), approve requests, and see who is off.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isManager && team.teamKeys.length > 1 && (
            <select value={team.teamKey} onChange={(e) => { setTeamKey(e.target.value); setAgentFilter([]); setCell(null); setLimitDay(null); }} className={input} aria-label="Team">
              {team.teamKeys.map((k) => (
                <option key={k} value={k}>{k.startsWith('loc:') ? `${k.slice(4)} (no TL)` : k}</option>
              ))}
            </select>
          )}
          {!isManager && (
            <button onClick={exportCsv} className={`${outline} inline-flex items-center gap-1.5`}><Download className="w-3.5 h-3.5" /> Export CSV</button>
          )}
          <button onClick={() => setShowAudit((v) => !v)} className={`${outline} inline-flex items-center gap-1.5`}><History className="w-3.5 h-3.5" /> History</button>
        </div>
      </div>

      {isManager && (
        <div className={`${CARD} !p-4 flex flex-wrap items-end gap-3`}>
          <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span className="block mb-1">Download period</span>
            <select value={exportChoice} onChange={(e) => setExportChoice(e.target.value)} className={input}>
              {EXPORT_PERIODS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          {exportChoice === 'custom' && (
            <>
              <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <span className="block mb-1">From</span>
                <input type="date" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} className={input} />
              </label>
              <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <span className="block mb-1">To</span>
                <input type="date" value={exportTo} min={exportFrom} onChange={(e) => setExportTo(e.target.value)} className={input} />
              </label>
            </>
          )}
          <button onClick={exportCsv} disabled={!rangeOk} className={`${outline} inline-flex items-center gap-1.5`}><Download className="w-3.5 h-3.5" /> Export CSV</button>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 w-full">
            {rangeOk && range ? `All teams, ${dayLabel(range.from)} ${range.from.slice(0, 4)} to ${dayLabel(range.to)} ${range.to.slice(0, 4)}.` : 'Pick a From date that is not after the To date.'}
          </p>
        </div>
      )}

      {message && (
        <div role="status" className={`rounded-lg px-4 py-2.5 text-xs font-semibold ${message.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300'}`}>{message.text}</div>
      )}
      {team.feasibility && (
        <div className="rounded-lg px-4 py-2.5 text-xs font-semibold bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {team.feasibility}
        </div>
      )}

      <div className={CARD}>
        <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-3">
          Waiting for you {pendingList.length > 0 && <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold">{pendingList.length}</span>}
        </h3>
        {hiddenPending + hiddenSwaps > 0 && (
          <p role="status" className="mb-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
            {hiddenPending + hiddenSwaps} more waiting for you from agents hidden by the filter.{' '}
            <button onClick={() => setAgentFilter([])} className="underline">Show everyone</button>
          </p>
        )}
        {pendingList.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">{filtering ? 'Nothing waiting from the agents shown.' : 'Nothing waiting.'} Weekly offs, leave, swaps and cancellations show here for you to approve.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-line">
            {pendingList.map((e) => {
              // An optional holiday does not use the team's daily places
              const load = e.kind === 'OH' ? undefined : approvals?.loads[e.id];
              // A pending weekday request already holds its slot; a pending weekend request holds none until approved
              const after = load ? (isWeekend(e.day) ? load.used + 1 : load.used) : 0;
              const full = Boolean(load && load.limit !== null && after > load.limit);
              return (
                <li key={e.id} className="py-3 flex flex-col gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-bold text-slate-950 dark:text-fg">{e.agentName}</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300">{dayLabel(e.day)}</span>
                    <span className={`px-2 py-0.5 rounded font-bold ${chipClass(e)}`}>{`${e.cancelRequested ? 'Cancel: ' : ''}${KIND_LABEL[e.kind]}`}</span>
                    {e.cancelRequested && e.cancelNote && <span className="text-slate-500 dark:text-slate-400">"{e.cancelNote}"</span>}
                    {load && !e.cancelRequested && <span className={full ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500 dark:text-slate-400'}>{load.limit === null ? `${after} off that day if approved (no limit set)` : `${after} of ${load.limit} off that day if approved`}</span>}
                    {!e.cancelRequested && e.reason && <span className="text-slate-500 dark:text-slate-400">"{e.reason}"</span>}
                  </div>
                  {choice?.id === e.id ? (
                    // The reason box opens only after Approve (over the limit) or Reject is chosen
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        autoFocus
                        value={rowNote}
                        onChange={(ev) => setRowNote(ev.target.value)}
                        placeholder={choice.mode === 'approve' ? 'Why go over the limit? (the agent sees this)' : 'Why reject? (the agent sees this)'}
                        maxLength={300}
                        className={`${input} flex-1 min-w-[12rem]`}
                        aria-label={choice.mode === 'approve' ? 'Reason for approving over the limit' : 'Reason for rejecting'}
                      />
                      {choice.mode === 'approve' ? (
                        <button disabled={busy || !rowNote.trim()} onClick={() => decide(e, 'approve', true, rowNote)} className={primary}>Approve over the limit</button>
                      ) : (
                        <button disabled={busy || !rowNote.trim()} onClick={() => (e.cancelRequested ? decideCancel(e, 'reject', rowNote) : decide(e, 'reject', false, rowNote))} className={danger}>Reject</button>
                      )}
                      <button onClick={() => { setChoice(null); setRowNote(''); }} className={outline}>Back</button>
                    </div>
                  ) : e.cancelRequested ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button disabled={busy} onClick={() => decideCancel(e, 'approve')} className={primary}>Approve cancellation</button>
                      <button disabled={busy} onClick={() => { setChoice({ id: e.id, mode: 'reject' }); setRowNote(''); }} className={outline}>Reject</button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button disabled={busy} onClick={() => (full ? (setChoice({ id: e.id, mode: 'approve' }), setRowNote('')) : decide(e, 'approve'))} className={primary}>Approve</button>
                      <button disabled={busy} onClick={() => { setChoice({ id: e.id, mode: 'reject' }); setRowNote(''); }} className={outline}>Reject</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {workedOff.length > 0 && (
        <div className={`${CARD} border-amber-300 dark:border-amber-500/40`}>
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-1 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" /> Worked on a day off
            <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold">{workedOff.length}</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">These agents were staffed 4h 30m or more on an approved day off. Click the day in the grid below to withdraw that weekly off (with a reason), then give them another day off.</p>
          <ul className="divide-y divide-slate-100 dark:divide-line text-xs">
            {workedOff.map((w) => (
              <li key={w.entryId} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-bold text-slate-950 dark:text-fg">{w.agentName}</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">{dayLabel(w.day)}</span>
                <span className="text-slate-600 dark:text-slate-300">{KIND_LABEL[w.kind]}, staffed {durationText(w.staffed)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {openSwaps.length > 0 && (
        <div className={CARD}>
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-3">
            Swaps {openSwaps.filter((s) => s.status === 'awaiting_tl').length > 0 && <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold">{openSwaps.filter((s) => s.status === 'awaiting_tl').length}</span>}
          </h3>
          <ul className="divide-y divide-slate-100 dark:divide-line">
            {openSwaps.map((s) => (
              <li key={s.id} className="py-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-bold text-slate-950 dark:text-fg">{s.requesterName} and {s.partnerName}</span>
                  <span className="text-slate-700 dark:text-slate-300">{s.requesterName} gives {dayLabel(s.requesterDay)} and takes {dayLabel(s.partnerDay)}; {s.partnerName} the other way round</span>
                  <span className={`px-2 py-0.5 rounded font-bold ${s.status === 'awaiting_tl' ? CHIP_PENDING : CHIP_CLOSED}`}>{s.status === 'awaiting_tl' ? 'both agreed' : 'waiting for ' + s.partnerName}</span>
                  {s.note && <span className="text-slate-500 dark:text-slate-400">"{s.note}"</span>}
                </div>
                {s.status === 'awaiting_tl' &&
                  (rejectingSwap === s.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why? (both agents see this)" maxLength={300} className={`${input} flex-1 min-w-[12rem]`} aria-label="Reason for rejecting the swap" />
                      <button disabled={busy || !note.trim()} onClick={() => decideSwap(s, 'reject').then(() => setRejectingSwap(null))} className={danger}>Reject</button>
                      <button onClick={() => { setRejectingSwap(null); setNote(''); }} className={outline}>Back</button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button disabled={busy} onClick={() => decideSwap(s, 'approve')} className={primary}>Approve swap</button>
                      <button disabled={busy} onClick={() => { setRejectingSwap(s.id); setNote(''); }} className={outline}>Reject</button>
                    </div>
                  ))}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[10px] text-slate-500 dark:text-slate-400">A swap does not change how many are off on either day.</p>
        </div>
      )}

      <div className={CARD}>
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <div>
            <label htmlFor="limit-all" className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">Limit for every day</label>
            <div className="flex items-center gap-2">
              <input id="limit-all" type="number" min={0} max={200} value={allDaysValue} onChange={(e) => setAllDaysValue(e.target.value)} placeholder={String(defaultWeekdayLimit(team.teamSize))} className={`${input} w-20`} />
              <button disabled={busy || allDaysValue === ''} onClick={() => saveLimit(null, allDaysValue)} className={primary}>Save</button>
              {team.allDaysLimit !== null && <button disabled={busy} onClick={() => clearLimit(null)} className={outline}>Clear</button>}
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-md">
            Without a limit, weekdays allow {defaultWeekdayLimit(team.teamSize)} off at a time (team size / 5, rounded up) and weekends need your approval each time. Click a date in the grid to set a limit for that date.
          </p>
        </div>

        {limitDay && (
          <div className="mb-4 rounded-lg border border-slate-200 dark:border-line p-3 flex flex-wrap items-end gap-3">
            <div>
              <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">Limit for {dayLabel(limitDay)}</span>
              <input type="number" min={0} max={200} value={limitValue} onChange={(e) => setLimitValue(e.target.value)} className={`${input} w-20`} aria-label={`Limit for ${dayLabel(limitDay)}`} />
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Now: {limitInfo?.limit === null || limitInfo?.limit === undefined ? 'no limit' : `${limitInfo.limit} (${limitInfo.limitSource})`}, {limitInfo?.used ?? 0} off
            </span>
            <button disabled={busy || limitValue === ''} onClick={() => saveLimit(limitDay, limitValue).then(() => setLimitDay(null))} className={primary}>Save</button>
            {limitInfo?.limitSource === 'date' && <button disabled={busy} onClick={() => clearLimit(limitDay).then(() => setLimitDay(null))} className={outline}>Clear</button>}
            <button onClick={() => setLimitDay(null)} className={outline}>Close</button>
          </div>
        )}

        <div className="mb-3">
          <PeriodBar
            view={period.view}
            offset={period.offset}
            today={team.today}
            lastDay={addDays(team.today, ROSTER_RULES.plDaysAhead)}
            onChange={(view, offset) => {
              setPeriod({ view, offset });
              setCell(null);
              setLimitDay(null);
            }}
          />
        </div>

        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <AgentFilter
            agents={team.agents}
            selected={picked.map((a) => a.email)}
            onChange={(emails) => {
              setAgentFilter(emails);
              if (cell && emails.length > 0 && !emails.includes(cell.email)) setCell(null);
            }}
          />
          {filtering && (
            <p role="status" className="text-[11px] text-slate-600 dark:text-slate-300">
              The whole page shows only <strong className="text-slate-950 dark:text-fg">{picked.map((a) => a.name).join(', ')}</strong>. Limits, the counts under each date and exports still cover everyone.{' '}
              <button onClick={() => setAgentFilter([])} className="font-bold underline">Show everyone</button>
            </p>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="text-xs border-collapse min-w-full">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-white dark:bg-panel text-left px-2 py-1 font-bold text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wide">Agent</th>
                {days.map((d) => {
                  const dow = (new Date(d.day + 'T00:00:00Z').getUTCDay() + 6) % 7;
                  return (
                    <th key={d.day} className={`px-0 py-1 text-center font-semibold min-w-[1.9rem] ${d.weekend ? 'bg-slate-50 dark:bg-raised' : ''} ${d.day === team.today ? 'border-b-2 border-accent' : ''}`}>
                      <button
                        type="button"
                        onClick={() => { setLimitDay(d.day); setLimitValue(d.limit === null ? '' : String(d.limit)); setCell(null); }}
                        className="w-full hover:bg-slate-100 dark:hover:bg-hover rounded py-0.5"
                        title={`Set the limit for ${dayLabel(d.day)}`}
                      >
                        <span className="block text-[9px] uppercase text-slate-500 dark:text-slate-400">{WEEKDAYS[dow].slice(0, 2)}</span>
                        <span className="block font-mono text-slate-900 dark:text-fg">{Number(d.day.slice(8))}</span>
                        <span className={`block text-[10px] ${d.overBooked ? 'text-rose-600 dark:text-rose-400 font-bold' : d.limit !== null && d.used >= d.limit ? 'text-amber-700 dark:text-amber-300 font-bold' : 'text-slate-500 dark:text-slate-400'}`}>
                          {d.limit === null ? d.used : `${d.used}/${d.limit}`}
                        </span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shownAgents.map((a) => (
                <tr key={a.email} className="border-t border-slate-100 dark:border-line">
                  <td className="sticky left-0 z-10 bg-white dark:bg-panel px-2 py-1 whitespace-nowrap font-semibold text-slate-900 dark:text-fg">{a.name}</td>
                  {days.map((d) => {
                    const e = byAgentDay.get(`${a.email}|${d.day}`);
                    const selected = cell?.email === a.email && cell.day === d.day;
                    const past = d.day < team.today;
                    const mark = !e ? markBy.get(`${a.email}|${d.day}`) : undefined;
                    return (
                      <td key={d.day} className={`p-px text-center ${d.weekend ? 'bg-slate-50 dark:bg-raised' : ''}`}>
                        <button
                          type="button"
                          disabled={past && d.day < ATTENDANCE_FROM}
                          onClick={() => { setCell({ email: a.email, day: d.day }); setLimitDay(null); setNote(''); setOverride(false); setMarkChoice(''); setMessage(null); }}
                          aria-label={`${a.name}, ${dayLabel(d.day)}${e ? `, ${statusText(e)}` : mark ? `, ${ATTENDANCE_LABEL[mark.mark]}` : ''}`}
                          title={mark ? `${ATTENDANCE_LABEL[mark.mark]}${mark.staffed ? `, staffed ${durationText(mark.staffed)}` : ''}` : undefined}
                          className={`w-full h-7 rounded text-[10px] font-bold ${selected ? 'ring-1 ring-accent' : ''} ${past && d.day < ATTENDANCE_FROM ? 'opacity-40' : past ? 'opacity-90 hover:bg-slate-100 dark:hover:bg-hover' : 'hover:bg-slate-100 dark:hover:bg-hover'}`}
                        >
                          {e ? <span className={`inline-block px-0.5 rounded ${chipClass(e)}`}>{e.status === 'pending' || e.cancelRequested ? `${e.kind}?` : e.kind}</span> : mark ? <span className={`inline-block px-0.5 rounded ${MARK_CLASS[mark.mark]}`}>{mark.mark}</span> : ''}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[10px] text-slate-500 dark:text-slate-400">WO = weekly off, PL = planned leave, ? = waiting for you. Under each date: how many are off, against the limit when there is one. Past days, from staffed time: P present (8h 30m or more), HD half day (4h 30m to 8h 29m), A absent (under 4h 30m), UPL unplanned leave (no login on a working day).</p>

        {cell && selAgent && selInfo && (
          <div ref={panelRef} className="mt-4 rounded-lg border border-slate-200 dark:border-line p-3 space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-bold text-slate-950 dark:text-fg">{selAgent.name}</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">{dayLabel(cell.day)}</span>
              {selEntry && <span className={`px-2 py-0.5 rounded font-bold ${chipClass(selEntry)}`}>{statusText(selEntry)}</span>}
              <button onClick={() => setCell(null)} className="ml-auto text-slate-500 hover:underline">Close</button>
            </div>
            {selEntry?.reason && <p className="text-xs text-slate-500 dark:text-slate-400">Note: {selEntry.reason}</p>}
            {(() => {
              const list = (team.allowances?.[cell.email] || []).filter((a) => cell.day >= a.from && cell.day <= a.to);
              if (!list.length) return null;
              return (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {list.map((a) => `${a.kind === 'OH' ? 'Optional holidays' : a.kind === 'PL' ? 'Planned leave' : 'Weekly offs'} ${a.label}: ${a.used} of ${a.limit} used`).join(' · ')}
                  {list.some((a) => a.used >= a.limit) && (
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      {' '}· {list.filter((a) => a.used >= a.limit && a.kind !== 'OH').map((a) => (a.kind === 'PL' ? 'Planned leave' : 'Weekly offs')).join(' and ') || 'Optional holidays'} used up{list.some((a) => a.used >= a.limit && a.kind !== 'OH') ? ': the agent cannot book more, but you can add one.' : ' (4 a year for everyone, no more can be added).'}
                    </span>
                  )}
                </p>
              );
            })()}
            {selEntry ? (
              selEntry.status === 'pending' ? (
                <div className="flex flex-wrap gap-2">
                  <button disabled={busy} onClick={() => decide(selEntry, 'approve', override)} className={primary}>Approve</button>
                  <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Reason (needed to reject or go over the limit)" maxLength={300} className={`${input} flex-1 min-w-[14rem]`} aria-label="Reason" />
                  <label className="text-[11px] flex items-center gap-1 text-slate-600 dark:text-slate-300"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> over the limit</label>
                  <button disabled={busy || !note.trim()} onClick={() => decide(selEntry, 'reject')} className={danger}>Reject</button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why are you withdrawing it?" maxLength={300} className={`${input} flex-1 min-w-[14rem]`} aria-label="Reason" />
                  <button disabled={busy || !note.trim()} onClick={() => revoke(selEntry)} className={danger}>Revoke</button>
                </div>
              )
            ) : correcting ? (
              <div className="space-y-3">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Past day: correct it with a reason (the agent is told and it is kept in History).{' '}
                  {selMark
                    ? selMark.corrected
                      ? `Now ${selMark.mark} (corrected by ${selMark.corrected.by}; from staffed time it would be ${selMark.corrected.computed ?? 'no mark'}).`
                      : `Now ${selMark.mark} from staffed time${selMark.staffed ? ` (${durationText(selMark.staffed)})` : ''}.`
                    : 'No mark yet (no staffed data for this day).'}
                </p>
                <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why? (needed for a past day)" maxLength={300} className={`${input} w-full`} aria-label="Reason" />
                <div className="flex flex-wrap items-center gap-2">
                  <select value={markChoice} onChange={(e) => setMarkChoice(e.target.value)} className={input} aria-label="Attendance mark">
                    <option value="">Change the mark to...</option>
                    {(['P', 'HD', 'A', 'UPL'] as AttendanceMark[]).map((k) => <option key={k} value={k}>{k}: {ATTENDANCE_LABEL[k]}</option>)}
                    {selMark?.corrected && <option value="auto">From staffed time again</option>}
                  </select>
                  <button disabled={busy || !note.trim() || !markChoice} onClick={() => saveMark(cell.email, cell.day, markChoice === 'auto' ? null : (markChoice as AttendanceMark))} className={primary}>Save mark</button>
                  <span className="text-[11px] text-slate-400">or</span>
                  <button disabled={busy || !note.trim()} onClick={() => setDayOff(cell.email, cell.day, 'WO')} className={outline}>Set weekly off</button>
                  <button disabled={busy || !note.trim()} onClick={() => setDayOff(cell.email, cell.day, 'PL')} className={outline}>Set planned leave</button>
                  {selHoliday && <button disabled={busy || !note.trim()} onClick={() => setDayOff(cell.email, cell.day, 'OH')} className={outline}>Set optional holiday</button>}
                </div>
                {!note.trim() && <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">Type the reason first: the buttons work once there is one.</p>}
                {message && (
                  <p role="status" className={`text-xs font-semibold ${message.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{message.text}</p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={userRole === 'tl' ? 'Note (optional)' : 'Why? (needed when acting for an agent)'} maxLength={300} className={`${input} flex-1 min-w-[14rem]`} aria-label="Note" />
                  {selInfo.limit !== null && selInfo.used >= selInfo.limit && (
                    <label className="text-[11px] flex items-center gap-1 text-slate-600 dark:text-slate-300"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> go over the limit ({selInfo.used} of {selInfo.limit})</label>
                  )}
                </div>
                <div className="flex gap-2">
                  <button disabled={busy} onClick={() => setDayOff(cell.email, cell.day, 'WO')} className={primary}>Set weekly off</button>
                  <button disabled={busy} onClick={() => setDayOff(cell.email, cell.day, 'PL')} className={outline}>Set planned leave</button>
                  {selHoliday && <button disabled={busy} onClick={() => setDayOff(cell.email, cell.day, 'OH')} className={outline}>Set optional holiday ({selHoliday})</button>}
                </div>
              </div>
            )}
          </div>
        )}

        {noWo.length > 0 && (
          <div className="mt-4 text-xs text-slate-600 dark:text-slate-300 space-y-1">
            <p className="font-bold text-slate-950 dark:text-fg">No weekly off yet</p>
            {noWo.map((w) => (
              <p key={w.weekStart}><span className="font-mono">Week of {dayLabel(w.weekStart)}:</span> {w.agents.join(', ')}</p>
            ))}
          </div>
        )}
      </div>

      <ShiftPlanner getIdToken={getIdToken} teamKey={team.teamKey} only={filtering ? picked.map((a) => a.email) : undefined} onChanged={onChanged} />

      <SwapCodeResetCard getIdToken={getIdToken} />

      {showAudit && (
        <div className={CARD}>
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-3">History</h3>
          {!auditShown ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Loading...</p>
          ) : auditShown.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Nothing yet.</p>
          ) : (
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="sticky top-0 bg-white dark:bg-panel text-slate-500 dark:text-slate-400">
                  <tr><th className="py-1 pr-3">When (UTC)</th><th className="py-1 pr-3">Who</th><th className="py-1 pr-3">Did</th><th className="py-1 pr-3">Agent</th><th className="py-1 pr-3">Day</th><th className="py-1">Note</th></tr>
                </thead>
                <tbody>
                  {auditShown.map((a) => (
                    <tr key={a.id} className="border-t border-slate-100 dark:border-line">
                      <td className="py-1 pr-3 font-mono whitespace-nowrap">{a.at.replace('T', ' ').slice(0, 16)}</td>
                      <td className="py-1 pr-3">{a.actor} <span className="text-slate-400">({a.actorRole})</span></td>
                      <td className="py-1 pr-3 font-semibold">{a.action.replace('_', ' ')}{a.detail?.maxInactive !== undefined ? ` ${a.detail.maxInactive}` : ''}{a.action === 'attendance_set' ? ` ${a.detail?.mark ?? 'auto'}` : ''}</td>
                      <td className="py-1 pr-3">{a.agentName || ''}</td>
                      <td className="py-1 pr-3 font-mono">{a.day ? dayLabel(a.day) : ''}</td>
                      <td className="py-1">{a.note || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
