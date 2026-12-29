import { PushToggle } from './PushToggle';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
      <div className="panel center">
        <p className="strong">{error.status === 503 ? 'Rostering is temporarily unavailable.' : error.status === 404 ? 'Rostering is not switched on for your team yet.' : error.message}</p>
        {error.status !== 404 && <button onClick={load} className="btn btn-primary">Try again</button>}
      </div>
    );
  }
  if (!team) return <div className="panel empty">Loading the team roster...</div>;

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
    <div className="stack">
      <PushToggle getIdToken={getIdToken} />

      <div className="panel row between">
        <div>
          <h2 className="row">
            <Users className="icon" /> Team roster
          </h2>
          <p className="note">
            {team.teamSize} agents. Set how many may be off each day (weekly offs and planned leave together), approve requests, and see who is off.
          </p>
        </div>
        <div className="row">
          {isManager && team.teamKeys.length > 1 && (
            <select value={team.teamKey} onChange={(e) => { setTeamKey(e.target.value); setAgentFilter([]); setCell(null); setLimitDay(null); }} className="input" aria-label="Team">
              {team.teamKeys.map((k) => (
                <option key={k} value={k}>{k.startsWith('loc:') ? `${k.slice(4)} (no TL)` : k}</option>
              ))}
            </select>
          )}
          {!isManager && (
            <button onClick={exportCsv} className="btn"><Download className="icon" /> Export CSV</button>
          )}
          <button onClick={() => setShowAudit((v) => !v)} className="btn"><History className="icon" /> History</button>
        </div>
      </div>

      {isManager && (
        <div className="panel row bottom">
          <label className="field-label">
            <span className="line">Download period</span>
            <select value={exportChoice} onChange={(e) => setExportChoice(e.target.value)} className="input">
              {EXPORT_PERIODS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          {exportChoice === 'custom' && (
            <>
              <label className="field-label">
                <span className="line">From</span>
                <input type="date" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} className="input" />
              </label>
              <label className="field-label">
                <span className="line">To</span>
                <input type="date" value={exportTo} min={exportFrom} onChange={(e) => setExportTo(e.target.value)} className="input" />
              </label>
            </>
          )}
          <button onClick={exportCsv} disabled={!rangeOk} className="btn"><Download className="icon" /> Export CSV</button>
          <p className="note">
            {rangeOk && range ? `All teams, ${dayLabel(range.from)} ${range.from.slice(0, 4)} to ${dayLabel(range.to)} ${range.to.slice(0, 4)}.` : 'Pick a From date that is not after the To date.'}
          </p>
        </div>
      )}

      {message && (
        <div role="status" className={`notice notice-block ${message.ok ? 'notice-good' : 'notice-danger'}`}>{message.text}</div>
      )}
      {team.feasibility && (
        <div className="notice notice-block notice-warning row top">
          <AlertTriangle className="icon" /> {team.feasibility}
        </div>
      )}

      <div className={CARD}>
        <h3 className="space-below">
          Waiting for you {pendingList.length > 0 && <span className="count">{pendingList.length}</span>}
        </h3>
        {hiddenPending + hiddenSwaps > 0 && (
          <p role="status" className="is-warn-text space-below">
            {hiddenPending + hiddenSwaps} more waiting for you from agents hidden by the filter.{' '}
            <button onClick={() => setAgentFilter([])} className="link">Show everyone</button>
          </p>
        )}
        {pendingList.length === 0 ? (
          <p className="note">{filtering ? 'Nothing waiting from the agents shown.' : 'Nothing waiting.'} Weekly offs, leave, swaps and cancellations show here for you to approve.</p>
        ) : (
          <ul className="divided">
            {pendingList.map((e) => {
              // An optional holiday does not use the team's daily places
              const load = e.kind === 'OH' ? undefined : approvals?.loads[e.id];
              // A pending weekday request already holds its slot; a pending weekend request holds none until approved
              const after = load ? (isWeekend(e.day) ? load.used + 1 : load.used) : 0;
              const full = Boolean(load && load.limit !== null && after > load.limit);
              return (
                <li key={e.id} className="stack-tight">
                  <div className="row">
                    <span className="strong">{e.agentName}</span>
                    <span>{dayLabel(e.day)}</span>
                    <span className={chipClass(e)}>{`${e.cancelRequested ? 'Cancel: ' : ''}${KIND_LABEL[e.kind]}`}</span>
                    {e.cancelRequested && e.cancelNote && <span className="muted">"{e.cancelNote}"</span>}
                    {load && !e.cancelRequested && <span className={full ? 'is-missed-text' : 'muted'}>{load.limit === null ? `${after} off that day if approved (no limit set)` : `${after} of ${load.limit} off that day if approved`}</span>}
                    {!e.cancelRequested && e.reason && <span className="muted">"{e.reason}"</span>}
                  </div>
                  {choice?.id === e.id ? (
                    // The reason box opens only after Approve (over the limit) or Reject is chosen
                    <div className="row">
                      <input
                        autoFocus
                        value={rowNote}
                        onChange={(ev) => setRowNote(ev.target.value)}
                        placeholder={choice.mode === 'approve' ? 'Why go over the limit? (the agent sees this)' : 'Why reject? (the agent sees this)'}
                        maxLength={300}
                        className="input input-wide"
                        aria-label={choice.mode === 'approve' ? 'Reason for approving over the limit' : 'Reason for rejecting'}
                      />
                      {choice.mode === 'approve' ? (
                        <button disabled={busy || !rowNote.trim()} onClick={() => decide(e, 'approve', true, rowNote)} className="btn btn-primary">Approve over the limit</button>
                      ) : (
                        <button disabled={busy || !rowNote.trim()} onClick={() => (e.cancelRequested ? decideCancel(e, 'reject', rowNote) : decide(e, 'reject', false, rowNote))} className="btn is-missed-text">Reject</button>
                      )}
                      <button onClick={() => { setChoice(null); setRowNote(''); }} className="btn">Back</button>
                    </div>
                  ) : e.cancelRequested ? (
                    <div className="row">
                      <button disabled={busy} onClick={() => decideCancel(e, 'approve')} className="btn btn-primary">Approve cancellation</button>
                      <button disabled={busy} onClick={() => { setChoice({ id: e.id, mode: 'reject' }); setRowNote(''); }} className="btn">Reject</button>
                    </div>
                  ) : (
                    <div className="row">
                      <button disabled={busy} onClick={() => (full ? (setChoice({ id: e.id, mode: 'approve' }), setRowNote('')) : decide(e, 'approve'))} className="btn btn-primary">Approve</button>
                      <button disabled={busy} onClick={() => { setChoice({ id: e.id, mode: 'reject' }); setRowNote(''); }} className="btn">Reject</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {workedOff.length > 0 && (
        <div className={CARD}>
          <h3 className="row">
            <AlertTriangle className="icon is-warn-text" /> Worked on a day off
            <span className="count">{workedOff.length}</span>
          </h3>
          <p className="note space-below">These agents were staffed 4h 30m or more on an approved day off. Click the day in the grid below to withdraw that weekly off (with a reason), then give them another day off.</p>
          <ul className="divided">
            {workedOff.map((w) => (
              <li key={w.entryId} className="row">
                <span className="strong">{w.agentName}</span>
                <span>{dayLabel(w.day)}</span>
                <span>{KIND_LABEL[w.kind]}, staffed {durationText(w.staffed)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {openSwaps.length > 0 && (
        <div className={CARD}>
          <h3 className="space-below">
            Swaps {openSwaps.filter((s) => s.status === 'awaiting_tl').length > 0 && <span className="count">{openSwaps.filter((s) => s.status === 'awaiting_tl').length}</span>}
          </h3>
          <ul className="divided">
            {openSwaps.map((s) => (
              <li key={s.id} className="stack-tight">
                <div className="row">
                  <span className="strong">{s.requesterName} and {s.partnerName}</span>
                  <span>{s.requesterName} gives {dayLabel(s.requesterDay)} and takes {dayLabel(s.partnerDay)}; {s.partnerName} the other way round</span>
                  <span className={s.status === 'awaiting_tl' ? CHIP_PENDING : CHIP_CLOSED}>{s.status === 'awaiting_tl' ? 'both agreed' : 'waiting for ' + s.partnerName}</span>
                  {s.note && <span className="muted">"{s.note}"</span>}
                </div>
                {s.status === 'awaiting_tl' &&
                  (rejectingSwap === s.id ? (
                    <div className="row">
                      <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why? (both agents see this)" maxLength={300} className="input input-wide" aria-label="Reason for rejecting the swap" />
                      <button disabled={busy || !note.trim()} onClick={() => decideSwap(s, 'reject').then(() => setRejectingSwap(null))} className="btn is-missed-text">Reject</button>
                      <button onClick={() => { setRejectingSwap(null); setNote(''); }} className="btn">Back</button>
                    </div>
                  ) : (
                    <div className="row">
                      <button disabled={busy} onClick={() => decideSwap(s, 'approve')} className="btn btn-primary">Approve swap</button>
                      <button disabled={busy} onClick={() => { setRejectingSwap(s.id); setNote(''); }} className="btn">Reject</button>
                    </div>
                  ))}
              </li>
            ))}
          </ul>
          <p className="note space-above">A swap does not change how many are off on either day.</p>
        </div>
      )}

      <div className={CARD}>
        <div className="row bottom space-below">
          <div>
            <label htmlFor="limit-all" className="field-label">Limit for every day</label>
            <div className="row">
              <input id="limit-all" type="number" min={0} max={200} value={allDaysValue} onChange={(e) => setAllDaysValue(e.target.value)} placeholder={String(defaultWeekdayLimit(team.teamSize))} className="input input-short" />
              <button disabled={busy || allDaysValue === ''} onClick={() => saveLimit(null, allDaysValue)} className="btn btn-primary">Save</button>
              {team.allDaysLimit !== null && <button disabled={busy} onClick={() => clearLimit(null)} className="btn">Clear</button>}
            </div>
          </div>
          <p className="note">
            Without a limit, weekdays allow {defaultWeekdayLimit(team.teamSize)} off at a time (team size / 5, rounded up) and weekends need your approval each time. Click a date in the grid to set a limit for that date.
          </p>
        </div>

        {limitDay && (
          <div className="well row bottom space-below">
            <div>
              <span className="note line">Limit for {dayLabel(limitDay)}</span>
              <input type="number" min={0} max={200} value={limitValue} onChange={(e) => setLimitValue(e.target.value)} className="input input-short" aria-label={`Limit for ${dayLabel(limitDay)}`} />
            </div>
            <span className="note">
              Now: {limitInfo?.limit === null || limitInfo?.limit === undefined ? 'no limit' : `${limitInfo.limit} (${limitInfo.limitSource})`}, {limitInfo?.used ?? 0} off
            </span>
            <button disabled={busy || limitValue === ''} onClick={() => saveLimit(limitDay, limitValue).then(() => setLimitDay(null))} className="btn btn-primary">Save</button>
            {limitInfo?.limitSource === 'date' && <button disabled={busy} onClick={() => clearLimit(limitDay).then(() => setLimitDay(null))} className="btn">Clear</button>}
            <button onClick={() => setLimitDay(null)} className="btn">Close</button>
          </div>
        )}

        <div className="space-below">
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

        <div className="row space-below">
          <AgentFilter
            agents={team.agents}
            selected={picked.map((a) => a.email)}
            onChange={(emails) => {
              setAgentFilter(emails);
              if (cell && emails.length > 0 && !emails.includes(cell.email)) setCell(null);
            }}
          />
          {filtering && (
            <p role="status" className="note">
              The whole page shows only <strong>{picked.map((a) => a.name).join(', ')}</strong>. Limits, the counts under each date and exports still cover everyone.{' '}
              <button onClick={() => setAgentFilter([])} className="link">Show everyone</button>
            </p>
          )}
        </div>

        <div className="sheet-scroll">
          <table className="roster">
            <thead>
              <tr>
                <th>Agent</th>
                {days.map((d) => {
                  const dow = (new Date(d.day + 'T00:00:00Z').getUTCDay() + 6) % 7;
                  return (
                    <th key={d.day} className={`${d.weekend ? 'is-weekend' : ''} ${d.day === team.today ? 'is-today' : ''}`}>
                      <button
                        type="button"
                        onClick={() => { setLimitDay(d.day); setLimitValue(d.limit === null ? '' : String(d.limit)); setCell(null); }}
                        title={`Set the limit for ${dayLabel(d.day)}`}
                      >
                        <small>{WEEKDAYS[dow].slice(0, 2)}</small>
                        {Number(d.day.slice(8))}
                        <small className={d.overBooked ? 'is-missed-text' : d.limit !== null && d.used >= d.limit ? 'is-warn-text' : undefined}>
                          {d.limit === null ? d.used : `${d.used}/${d.limit}`}
                        </small>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shownAgents.map((a) => (
                <tr key={a.email}>
                  <td>{a.name}</td>
                  {days.map((d) => {
                    const e = byAgentDay.get(`${a.email}|${d.day}`);
                    const selected = cell?.email === a.email && cell.day === d.day;
                    const past = d.day < team.today;
                    const mark = !e ? markBy.get(`${a.email}|${d.day}`) : undefined;
                    return (
                      <td key={d.day} className={d.weekend ? 'is-weekend' : undefined}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          disabled={past && d.day < ATTENDANCE_FROM}
                          onClick={() => { setCell({ email: a.email, day: d.day }); setLimitDay(null); setNote(''); setOverride(false); setMarkChoice(''); setMessage(null); }}
                          aria-label={`${a.name}, ${dayLabel(d.day)}${e ? `, ${statusText(e)}` : mark ? `, ${ATTENDANCE_LABEL[mark.mark]}` : ''}`}
                          title={mark ? `${ATTENDANCE_LABEL[mark.mark]}${mark.staffed ? `, staffed ${durationText(mark.staffed)}` : ''}` : undefined}
                        >
                          {e ? <span className={chipClass(e)}>{e.status === 'pending' || e.cancelRequested ? `${e.kind}?` : e.kind}</span> : mark ? <span className={MARK_CLASS[mark.mark]}>{mark.mark}</span> : ''}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note space-above">WO = weekly off, PL = planned leave, ? = waiting for you. Under each date: how many are off, against the limit when there is one. Past days, from staffed time: P present (8h 30m or more), HD half day (4h 30m to 8h 29m), A absent (under 4h 30m), UPL unplanned leave (no login on a working day).</p>

        {cell && selAgent && selInfo && (
          <div ref={panelRef} className="well stack-tight space-above">
            <div className="row">
              <span className="strong">{selAgent.name}</span>
              <span>{dayLabel(cell.day)}</span>
              {selEntry && <span className={chipClass(selEntry)}>{statusText(selEntry)}</span>}
              <button onClick={() => setCell(null)} className="link push">Close</button>
            </div>
            {selEntry?.reason && <p className="note">Note: {selEntry.reason}</p>}
            {(() => {
              const list = (team.allowances?.[cell.email] || []).filter((a) => cell.day >= a.from && cell.day <= a.to);
              if (!list.length) return null;
              return (
                <p className="note">
                  {list.map((a) => `${a.kind === 'OH' ? 'Optional holidays' : a.kind === 'PL' ? 'Planned leave' : 'Weekly offs'} ${a.label}: ${a.used} of ${a.limit} used`).join(' · ')}
                  {list.some((a) => a.used >= a.limit) && (
                    <span className="is-warn-text">
                      {' '}· {list.filter((a) => a.used >= a.limit && a.kind !== 'OH').map((a) => (a.kind === 'PL' ? 'Planned leave' : 'Weekly offs')).join(' and ') || 'Optional holidays'} used up{list.some((a) => a.used >= a.limit && a.kind !== 'OH') ? ': the agent cannot book more, but you can add one.' : ' (4 a year for everyone, no more can be added).'}
                    </span>
                  )}
                </p>
              );
            })()}
            {selEntry ? (
              selEntry.status === 'pending' ? (
                <div className="row">
                  <button disabled={busy} onClick={() => decide(selEntry, 'approve', override)} className="btn btn-primary">Approve</button>
                  <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Reason (needed to reject or go over the limit)" maxLength={300} className="input input-wide" aria-label="Reason" />
                  <label className="row note"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> over the limit</label>
                  <button disabled={busy || !note.trim()} onClick={() => decide(selEntry, 'reject')} className="btn is-missed-text">Reject</button>
                </div>
              ) : (
                <div className="row">
                  <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why are you withdrawing it?" maxLength={300} className="input input-wide" aria-label="Reason" />
                  <button disabled={busy || !note.trim()} onClick={() => revoke(selEntry)} className="btn is-missed-text">Revoke</button>
                </div>
              )
            ) : correcting ? (
              <div className="stack-tight">
                <p className="note">
                  Past day: correct it with a reason (the agent is told and it is kept in History).{' '}
                  {selMark
                    ? selMark.corrected
                      ? `Now ${selMark.mark} (corrected by ${selMark.corrected.by}; from staffed time it would be ${selMark.corrected.computed ?? 'no mark'}).`
                      : `Now ${selMark.mark} from staffed time${selMark.staffed ? ` (${durationText(selMark.staffed)})` : ''}.`
                    : 'No mark yet (no staffed data for this day).'}
                </p>
                <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why? (needed for a past day)" maxLength={300} className="input input-wide" aria-label="Reason" />
                <div className="row">
                  <select value={markChoice} onChange={(e) => setMarkChoice(e.target.value)} className="input" aria-label="Attendance mark">
                    <option value="">Change the mark to...</option>
                    {(['P', 'HD', 'A', 'UPL'] as AttendanceMark[]).map((k) => <option key={k} value={k}>{k}: {ATTENDANCE_LABEL[k]}</option>)}
                    {selMark?.corrected && <option value="auto">From staffed time again</option>}
                  </select>
                  <button disabled={busy || !note.trim() || !markChoice} onClick={() => saveMark(cell.email, cell.day, markChoice === 'auto' ? null : (markChoice as AttendanceMark))} className="btn btn-primary">Save mark</button>
                  <span className="note">or</span>
                  <button disabled={busy || !note.trim()} onClick={() => setDayOff(cell.email, cell.day, 'WO')} className="btn">Set weekly off</button>
                  <button disabled={busy || !note.trim()} onClick={() => setDayOff(cell.email, cell.day, 'PL')} className="btn">Set planned leave</button>
                  {selHoliday && <button disabled={busy || !note.trim()} onClick={() => setDayOff(cell.email, cell.day, 'OH')} className="btn">Set optional holiday</button>}
                </div>
                {!note.trim() && <p className="is-warn-text">Type the reason first: the buttons work once there is one.</p>}
                {message && (
                  <p role="status" className={message.ok ? 'is-good-text' : 'is-missed-text'}>{message.text}</p>
                )}
              </div>
            ) : (
              <div className="stack-tight">
                <div className="row">
                  <input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={userRole === 'tl' ? 'Note (optional)' : 'Why? (needed when acting for an agent)'} maxLength={300} className="input input-wide" aria-label="Note" />
                  {selInfo.limit !== null && selInfo.used >= selInfo.limit && (
                    <label className="row note"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> go over the limit ({selInfo.used} of {selInfo.limit})</label>
                  )}
                </div>
                <div className="row">
                  <button disabled={busy} onClick={() => setDayOff(cell.email, cell.day, 'WO')} className="btn btn-primary">Set weekly off</button>
                  <button disabled={busy} onClick={() => setDayOff(cell.email, cell.day, 'PL')} className="btn">Set planned leave</button>
                  {selHoliday && <button disabled={busy} onClick={() => setDayOff(cell.email, cell.day, 'OH')} className="btn">Set optional holiday ({selHoliday})</button>}
                </div>
              </div>
            )}
          </div>
        )}

        {noWo.length > 0 && (
          <div className="stack-tight space-above">
            <p className="strong">No weekly off yet</p>
            {noWo.map((w) => (
              <p key={w.weekStart}><span>Week of {dayLabel(w.weekStart)}:</span> {w.agents.join(', ')}</p>
            ))}
          </div>
        )}
      </div>

      <ShiftPlanner getIdToken={getIdToken} teamKey={team.teamKey} only={filtering ? picked.map((a) => a.email) : undefined} onChanged={onChanged} />

      <SwapCodeResetCard getIdToken={getIdToken} />

      {showAudit && (
        <div className={CARD}>
          <h3 className="space-below">History</h3>
          {!auditShown ? (
            <p className="note">Loading...</p>
          ) : auditShown.length === 0 ? (
            <p className="note">Nothing yet.</p>
          ) : (
            <div className="sheet-scroll scroll-y">
              <table className="sheet">
                <thead>
                  <tr><th>When (UTC)</th><th>Who</th><th>Did</th><th>Agent</th><th>Day</th><th>Note</th></tr>
                </thead>
                <tbody>
                  {auditShown.map((a) => (
                    <tr key={a.id}>
                      <td>{a.at.replace('T', ' ').slice(0, 16)}</td>
                      <td>{a.actor} <span className="muted">({a.actorRole})</span></td>
                      <td className="strong">{a.action.replace('_', ' ')}{a.detail?.maxInactive !== undefined ? ` ${a.detail.maxInactive}` : ''}{a.action === 'attendance_set' ? ` ${a.detail?.mark ?? 'auto'}` : ''}</td>
                      <td>{a.agentName || ''}</td>
                      <td>{a.day ? dayLabel(a.day) : ''}</td>
                      <td>{a.note || ''}</td>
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
