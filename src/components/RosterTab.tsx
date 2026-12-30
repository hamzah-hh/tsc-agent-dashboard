import { PushToggle } from './PushToggle';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, CalendarDays, Clock, Lock } from 'lucide-react';
import { MonthGrid, PeriodBar } from './RosterCalendar';
import { WoSwapCards } from './WoSwapCode';
import {
  RosterEntryDTO,
  RosterMeResponse,
  RosterNotificationDTO,
  RosterSwapDTO,
  RosterView,
  SwapColleagueDTO,
  addDays,
  bookingOutcome,
  dayLabel,
  dayProblem,
  periodOf,
  ATTENDANCE_FROM,
  ATTENDANCE_LABEL,
  durationText,
  RosterKind,
  kindPlural,
  shiftLabel,
  weekEnd,
  weekStart,
} from '../shared/roster';
import { RosterApiError, newRequestId, rosterApi } from '../utils/rosterApi';
import { CARD } from './MetricTile';

interface RosterTabProps {
  getIdToken: () => Promise<string>;
  /** Staff opening an agent's roster (read-only). */
  agentEmail?: string;
  readOnly?: boolean;
  /** Called after a change, so the tab badge can refresh. */
  onChanged?: () => void;
}

export const CHIP: Record<string, string> = {
  approved: 'tag tag-good',
  woApproved: 'tag tag-off',
  pending: 'tag tag-warn',
  plApproved: 'tag tag-info',
  ohApproved: 'tag tag-info',
  closed: 'tag',
};

export const statusText = (e: Pick<RosterEntryDTO, 'status' | 'kind' | 'cancelRequested'>) =>
  e.cancelRequested ? `${e.kind} · cancel waiting for TL` : e.status === 'pending' ? `${e.kind} · waiting for TL` : e.status === 'approved' ? e.kind : `${e.kind} · ${e.status}`;

export const chipClass = (e: Pick<RosterEntryDTO, 'status' | 'kind' | 'cancelRequested'>) =>
  e.status === 'pending' || e.cancelRequested ? CHIP.pending : e.status === 'approved' ? (e.kind === 'PL' ? CHIP.plApproved : e.kind === 'OH' ? CHIP.ohApproved : CHIP.woApproved) : CHIP.closed;

/** The agent's roster: a whole pay cycle or month at a time for weekly offs and planned leave, requests and inbox. */
export function RosterTab({ getIdToken, agentEmail, readOnly = false, onChanged }: RosterTabProps) {
  const [data, setData] = useState<RosterMeResponse | null>(null);
  const [error, setError] = useState<RosterApiError | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [period, setPeriod] = useState<{ view: RosterView; offset: number }>({ view: 'cycle', offset: 0 });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [notes, setNotes] = useState<RosterNotificationDTO[]>([]);
  const [unread, setUnread] = useState(0);
  const [swaps, setSwaps] = useState<RosterSwapDTO[]>([]);
  const [swapEntry, setSwapEntry] = useState<RosterEntryDTO | null>(null);
  // Colleagues only: an agent gets a colleague's weekly off from the TL, never from the app
  const [candidates, setCandidates] = useState<SwapColleagueDTO[] | null>(null);
  const [partnerPick, setPartnerPick] = useState('');
  const [partnerDay, setPartnerDay] = useState('');
  const [swapNote, setSwapNote] = useState('');

  const load = useCallback(async () => {
    try {
      const me = await rosterApi<RosterMeResponse>(getIdToken, 'GET', `/api/roster/me${agentEmail ? `?agent=${encodeURIComponent(agentEmail)}` : ''}`);
      setData(me);
      setError(null);
      if (!readOnly) {
        const inbox = await rosterApi<{ items: RosterNotificationDTO[]; unread: number }>(getIdToken, 'GET', '/api/notifications?limit=15');
        setNotes(inbox.items);
        setUnread(inbox.unread);
        setSwaps((await rosterApi<{ items: RosterSwapDTO[] }>(getIdToken, 'GET', '/api/roster/swaps')).items);
      }
    } catch (err: any) {
      setError(err instanceof RosterApiError ? err : new RosterApiError(0, err?.message || 'Could not load the roster.'));
    }
  }, [getIdToken, agentEmail, readOnly]);

  useEffect(() => {
    load();
  }, [load]);

  const dayInfo = useMemo(() => new Map((data?.days || []).map((d) => [d.day, d])), [data]);
  const active = useMemo(() => (data?.entries || []).filter((e) => e.status === 'pending' || e.status === 'approved'), [data]);
  const entryOn = (day: string) => active.find((e) => e.day === day);
  const markOn = (day: string) => data?.attendance?.find((m) => m.day === day);
  // weekly offs that are part of a swap request still waiting: they cannot be cancelled until it is settled
  const openSwapEntries = useMemo(() => {
    const ids = new Set<string>();
    for (const s of swaps) if (s.status === 'awaiting_partner' || s.status === 'awaiting_tl') { ids.add(s.requesterEntryId); ids.add(s.partnerEntryId); }
    return ids;
  }, [swaps]);

  const act = async (fn: () => Promise<{ message?: string } | void>, okText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const out = await fn();
      setMessage({ ok: true, text: (out && 'message' in out && out.message) || okText });
      setNote('');
      await load();
      onChanged?.();
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'That did not work.' });
    } finally {
      setBusy(false);
    }
  };

  const book = (day: string, kind: RosterKind) =>
    act(() => rosterApi(getIdToken, 'POST', '/api/roster/entries', { day, kind, requestId: newRequestId(), reason: note.trim() || undefined }), 'Saved.');
  const cancel = (e: RosterEntryDTO) => act(() => rosterApi(getIdToken, 'POST', `/api/roster/entries/${e.id}/cancel`, {}), 'Cancelled.');
  const keepDay = (e: RosterEntryDTO) => act(() => rosterApi(getIdToken, 'POST', `/api/roster/entries/${e.id}/cancel-withdraw`, {}), 'Kept: your day off stays.');
  const startSwap = async (e: RosterEntryDTO) => {
    setSwapEntry(e);
    setCandidates(null);
    setPartnerPick('');
    setPartnerDay('');
    setSwapNote('');
    setMessage(null);
    try {
      setCandidates((await rosterApi<{ colleagues: SwapColleagueDTO[] }>(getIdToken, 'GET', `/api/roster/swap-candidates?entryId=${e.id}`)).colleagues);
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Could not load colleagues to swap with.' });
      setSwapEntry(null);
    }
  };
  const sendSwap = () =>
    act(async () => {
      await rosterApi(getIdToken, 'POST', '/api/roster/swaps', { myEntryId: swapEntry!.id, partnerEmail: partnerPick, partnerDay, requestId: newRequestId(), note: swapNote.trim() || undefined });
      setSwapEntry(null);
      return { message: 'Swap request sent. Your colleague has to accept, then your TL approves.' };
    }, 'Swap request sent.');
  const swapAction = (s: RosterSwapDTO, what: 'accept' | 'decline' | 'cancel') =>
    act(() => rosterApi(getIdToken, 'POST', `/api/roster/swaps/${s.id}/${what}`, {}), what === 'accept' ? 'Accepted. Your TL approves next.' : what === 'decline' ? 'Declined.' : 'Cancelled.');
  const markRead = async () => {
    try {
      await rosterApi(getIdToken, 'POST', '/api/notifications/read', {});
      await load();
      onChanged?.();
    } catch (_e) {
      /* the inbox is a convenience */
    }
  };

  if (error) {
    return (
      <div className="panel center">
        <p className="strong">{error.status === 503 ? 'Rostering is temporarily unavailable.' : error.status === 404 ? 'Rostering is not switched on for you yet.' : error.message}</p>
        {error.status !== 404 && (
          <button onClick={load} className="btn btn-primary">
            Try again
          </button>
        )}
      </div>
    );
  }
  if (!data) return <div className="panel empty">Loading the roster...</div>;

  const nowMs = Date.now();
  const shown = periodOf(period.view, data.today, period.offset);
  // every week that can still be planned (the whole 30-day window, not only the period on screen) with no weekly off yet
  const weeksWithoutWo: string[] = [];
  for (let w = weekStart(data.today); w <= data.woLastDay; w = addDays(w, 7)) {
    if (weekEnd(w) >= data.today && !data.weeks.some((x) => x.weekStart === w && x.woCount > 0)) weeksWithoutWo.push(w);
  }
  const inPeriod = active.filter((e) => e.day >= shown.from && e.day <= shown.to);
  const totals = [
    { label: 'Weekly off', n: inPeriod.filter((e) => e.kind === 'WO' && e.status === 'approved').length, cls: CHIP.woApproved },
    { label: 'Planned leave', n: inPeriod.filter((e) => e.kind === 'PL' && e.status === 'approved').length, cls: CHIP.plApproved },
    ...(inPeriod.some((e) => e.kind === 'OH') ? [{ label: 'Optional holiday', n: inPeriod.filter((e) => e.kind === 'OH' && e.status === 'approved').length, cls: CHIP.ohApproved }] : []),
    { label: 'Waiting for TL (?)', n: inPeriod.filter((e) => e.status === 'pending').length, cls: CHIP.pending },
  ];
  const weekWo = (day: string) => {
    const w = data.weeks.find((x) => x.weekStart === weekStart(day));
    return w ? Math.max(w.woCount, w.hadWo ? 1 : 0) : 0;
  };
  const sel = selected ? dayInfo.get(selected) : undefined;
  const selEntry = selected ? entryOn(selected) : undefined;
  // Store and Pre Sales callers: their own shift start times (a day off wins over a shift)
  const shiftOn = (day: string) => data.shifts?.find((x) => x.day === day)?.start;
  const selShift = selected && !selEntry ? shiftOn(selected) : undefined;
  const upcoming = data.shifts ? Array.from({ length: 14 }, (_, i) => addDays(data.today, i)) : [];
  const dayBlocked = (kind: RosterKind) => (selected ? dayProblem(kind, selected, 'agent', nowMs) : null);
  const fullOnWeekday = Boolean(sel && !sel.weekend && sel.left === 0);
  // Allowances: 13 WOs per 3 pay cycles, 4 PL days per 2, from 25 Nov (the TL can add beyond them)
  const allowanceOn = (kind: RosterKind, day: string) => data.allowances?.find((a) => a.kind === kind && day >= a.from && day <= a.to);
  const usedUp = (kind: RosterKind) => {
    const a = selected ? allowanceOn(kind, selected) : undefined;
    if (!a || a.used < a.limit) return null;
    return kind === 'OH' ? `You have used all ${a.limit} optional holidays for ${a.label}.` : `You have used all ${a.limit} ${kindPlural(kind)} for ${a.label}. Ask your TL if you need another.`;
  };
  // Optional holidays the Super Admin listed (an OH can only be asked for on these days)
  const holidayOn = (day: string) => data.holidays?.find((h) => h.date === day)?.name;
  const selHoliday = selected ? holidayOn(selected) : undefined;

  return (
    <div className="stack">
      <div className="panel row between">
        <div>
          <h2 className="row">
            <CalendarDays className="icon" /> Roster{readOnly ? `: ${data.agentName}` : ''}
          </h2>
          <p className="note">
            Tap a day to take a weekly off (up to {dayLabel(data.woLastDay)}) or request planned leave (up to {dayLabel(data.plLastDay)}).
          </p>
          {data.allowances && data.allowances.length > 0 && (
            <ul className="row note space-above" aria-label="Allowances">
              {data.allowances.map((a) => {
                const left = Math.max(0, a.limit - a.used);
                return (
                  <li key={`${a.kind}${a.from}`} className={left === 0 ? 'tag tag-bad' : 'tag'}>
                    {a.kind === 'OH' ? 'Optional holidays' : a.kind === 'PL' ? 'Planned leave' : 'Weekly offs'} {a.label}: {left} of {a.limit} left
                  </li>
                );
              })}
            </ul>
          )}
          <ul className="row note space-above">
            <li>Your first weekly off of a week (Mon to Fri) is confirmed at once, first come, first served.</li>
            <li>Changes, swaps, cancellations, extra or weekend offs and planned leave need your TL.</li>
          </ul>
        </div>
      </div>

      {!readOnly && <PushToggle getIdToken={getIdToken} />}

      {message && (
        <div role="status" className={`notice notice-block ${message.ok ? 'notice-good' : 'notice-danger'}`}>
          {message.text}
        </div>
      )}

      <div className="split split-form">
      <div className="stack">
      <div className="panel stack-tight">
        <PeriodBar
          view={period.view}
          offset={period.offset}
          today={data.today}
          lastDay={data.plLastDay}
          onChange={(view, offset) => {
            setPeriod({ view, offset });
            setSelected(null);
          }}
        />
        <ul className="row note">
          {totals.map((t) => (
            <li key={t.label} className={t.cls}>
              {t.label} {t.n}
            </li>
          ))}
          <li className="tag tag-bad">Full = team limit reached</li>
        </ul>
        <MonthGrid period={shown} today={data.today} days={dayInfo} entryOn={entryOn} selected={selected} onSelect={(d) => { setSelected(d); setMessage(null); setNote(''); }} markOn={markOn} holidayOn={holidayOn} pastClickable />
        {data.attendance && (
          <p className="note">
            Past days, from staffed time: <strong>P</strong> present (8h 30m or more), <strong>HD</strong> half day (4h 30m to 8h 29m), <strong>A</strong> absent (under 4h 30m), <strong>UPL</strong> unplanned leave (no login on a working day).
          </p>
        )}
        {weeksWithoutWo.length > 0 && (
          <p className="is-warn-text">
            No weekly off yet for the week{weeksWithoutWo.length > 1 ? 's' : ''} of {weeksWithoutWo.map((w) => dayLabel(w)).join(', ')}.
          </p>
        )}
      </div>

      {data.shifts && (
        <div className="panel">
          <h3 className="row"><Clock className="icon" /> {readOnly ? 'Shift times' : 'My shift times'}</h3>
          <p className="note space-below">The next two weeks. Your TL sets these; ask them about a change.</p>
          <ul className="days shift-days">
            {upcoming.map((d) => {
              const off = entryOn(d);
              const t = off ? undefined : shiftOn(d);
              return (
                <li key={d} className={`day ${d === data.today ? 'is-today' : ''} ${off ? 'is-weekend' : ''}`}>
                  <span className="note">{dayLabel(d)}</span>
                  <span className={off || t ? 'strong' : 'muted'}>
                    {off ? (off.kind === 'PL' ? 'Leave' : off.kind === 'OH' ? 'Holiday' : 'Weekly off') + (off.status === 'pending' ? '?' : '') : t ? shiftLabel(t) : 'Not set'}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      </div>
      <div className="stack">
      {selected && selected < data.today ? (
        // A past day: what it shows and why, and a way to ask the TL to check it
        <div className={CARD} aria-live="polite">
          {(() => {
            const m = markOn(selected);
            const e = entryOn(selected);
            return (
              <div className="stack-tight">
                <h3>{dayLabel(selected)}</h3>
                {e ? (
                  <p className="note"><span className={chipClass(e)}>{statusText(e)}</span></p>
                ) : m ? (
                  <div className="stack-tight">
                    <p>
                      <span className="strong">{m.mark}: {ATTENDANCE_LABEL[m.mark]}</span>
                      {m.staffed ? ` · staffed ${durationText(m.staffed)}` : ' · no login that day'}
                    </p>
                    <p className="note">P 8h 30m or more · HD 4h 30m to 8h 29m · A under 4h 30m · UPL no login on a working day.</p>
                    {m.corrected && <p className="note">Corrected by your TL: "{m.corrected.reason}"</p>}
                  </div>
                ) : null}
                {!readOnly && selected >= ATTENDANCE_FROM && (
                  <div className="stack-tight rule-above">
                    <label htmlFor="roster-query" className="field-label">Think this day is wrong? Tell your TL why</label>
                    <textarea id="roster-query" value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={300} rows={2} placeholder="For example: I was on a store visit from 2 PM" className="input input-wide input-area" />
                    <button
                      disabled={busy || !note.trim()}
                      onClick={() => act(() => rosterApi(getIdToken, 'POST', '/api/roster/attendance/query', { day: selected, note: note.trim() }), 'Sent to your TL. They can correct the day if it is wrong.')}
                      className="btn"
                    >
                      Ask my TL to check this day
                    </button>
                  </div>
                )}
                {message && <p role="status" className={message.ok ? 'is-good-text' : 'is-missed-text'}>{message.text}</p>}
              </div>
            );
          })()}
        </div>
      ) : selected ? (
        <div className={CARD} aria-live="polite">
          <div className="row between space-below">
            <h3>
              {dayLabel(selected)}
              {selShift && <span className="tag push">Shift {shiftLabel(selShift)}</span>}
            </h3>
            {sel && (
              <span className="note">
                {sel.limit === null ? 'Your TL decides this day' : `Team limit ${sel.limit} · ${sel.used} off · ${sel.left} left`}
                {sel.pending > 0 ? ` · ${sel.pending} waiting` : ''}
              </span>
            )}
          </div>
          {selEntry ? (
            <div className="row">
              <span className={chipClass(selEntry)}>{statusText(selEntry)}</span>
              {selEntry.reason && <span className="note">Note: {selEntry.reason}</span>}
              {!readOnly && !sel?.locked && openSwapEntries.has(selEntry.id) && (
                <span className="note">In a swap request: settle it below first.</span>
              )}
              {!readOnly && !sel?.locked && !openSwapEntries.has(selEntry.id) && selEntry.kind === 'WO' && selEntry.status === 'approved' && !selEntry.cancelRequested && !data.swapByCode && (
                <button disabled={busy} onClick={() => startSwap(selEntry)} className="btn">
                  Swap with a colleague
                </button>
              )}
              {!readOnly && !sel?.locked && selEntry.cancelRequested && (
                <button disabled={busy} onClick={() => keepDay(selEntry)} className="btn">
                  Keep this day off
                </button>
              )}
              {!readOnly && !sel?.locked && !openSwapEntries.has(selEntry.id) && !selEntry.cancelRequested && (
                <button disabled={busy} onClick={() => cancel(selEntry)} className="btn is-missed-text">
                  {selEntry.status === 'approved' ? 'Request cancellation' : 'Cancel'}
                </button>
              )}
              {!readOnly && sel?.locked && (
                <span className="row note">
                  <Lock className="icon" /> Changes are closed for this day. Ask your TL.
                </span>
              )}
            </div>
          ) : readOnly ? (
            <p className="note">No day off planned.</p>
          ) : (
            <div className="stack-tight">
              <div className="cols-2">
                <button
                  disabled={busy || Boolean(dayBlocked('WO')) || fullOnWeekday || selected > data.woLastDay || Boolean(usedUp('WO'))}
                  onClick={() => book(selected, 'WO')}
                  className="option"
                >
                  <strong>Take weekly off</strong>
                  <span className="note">
                    {selected > data.woLastDay
                      ? `Weekly offs open up to ${dayLabel(data.woLastDay)}.`
                      : dayBlocked('WO') || usedUp('WO') || (fullOnWeekday ? "Team limit reached for this day. Pick another day, or ask your TL." : bookingOutcome('WO', selected, weekWo(selected)).why)}
                  </span>
                </button>
                <button
                  disabled={busy || Boolean(dayBlocked('PL')) || fullOnWeekday || Boolean(usedUp('PL'))}
                  onClick={() => book(selected, 'PL')}
                  className="option"
                >
                  <strong>Request planned leave</strong>
                  <span className="note">{dayBlocked('PL') || usedUp('PL') || (fullOnWeekday ? 'Team limit reached for this day.' : bookingOutcome('PL', selected, 0).why)}</span>
                </button>
                {selHoliday && (
                  <button
                    disabled={busy || Boolean(dayBlocked('OH')) || Boolean(usedUp('OH'))}
                    onClick={() => book(selected, 'OH')}
                    className="option"
                  >
                    <strong>Request optional holiday: {selHoliday}</strong>
                    <span className="note">{dayBlocked('OH') || usedUp('OH') || bookingOutcome('OH', selected, 0).why}</span>
                  </button>
                )}
              </div>
              <div>
                <label htmlFor="roster-note" className="field-label">
                  Note for your TL (optional)
                </label>
                <input
                  id="roster-note"
                  value={note}
                  maxLength={300}
                  onChange={(e) => setNote(e.target.value)}
                  className="input input-wide"
                  placeholder="For example: family function"
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="panel empty">Tap a day in the calendar to plan it.</div>
      )}

      {!readOnly && data.swapByCode && <WoSwapCards getIdToken={getIdToken} version={data} onSwapped={() => { load(); onChanged?.(); }} swapWaiting={openSwapEntries.size > 0} />}

      {swapEntry && (
        <div className={CARD}>
          <h3>Swap your weekly off on {dayLabel(swapEntry.day)}</h3>
          <p className="note space-below">
            You can swap with a colleague of the same caller type and location, under the same team leader, in the same week. Ask your TL which day your colleague has off: the app does not show other agents' weekly offs. They have to accept, then your TL approves.
          </p>
          {candidates === null ? (
            <p className="note">Looking for colleagues...</p>
          ) : candidates.length === 0 ? (
            <p className="note">Nobody to swap with: there is no other agent of your caller type, location and TL.</p>
          ) : (
            <div className="cols-2">
              <label className="field-label">
                <span className="note line">Colleague</span>
                <select value={partnerPick} onChange={(e) => setPartnerPick(e.target.value)} className="input input-wide">
                  <option value="">Select a colleague</option>
                  {candidates.map((c) => (
                    <option key={c.agentEmail} value={c.agentEmail}>{c.agentName}</option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                <span className="note line">Their weekly off (ask your TL)</span>
                <select value={partnerDay} onChange={(e) => setPartnerDay(e.target.value)} className="input input-wide">
                  <option value="">Select their day</option>
                  {Array.from({ length: 7 }, (_, i) => addDays(weekStart(swapEntry.day), i))
                    .filter((d) => d !== swapEntry.day)
                    .map((d) => (
                      <option key={d} value={d}>{dayLabel(d)}</option>
                    ))}
                </select>
              </label>
            </div>
          )}
          {candidates && candidates.length > 0 && (
            <div className="row space-above">
              <input value={swapNote} maxLength={300} onChange={(e) => setSwapNote(e.target.value)} placeholder="Note for your colleague (optional)" aria-label="Note for your colleague" className="input input-wide" />
              <button disabled={busy || !partnerPick || !partnerDay} onClick={sendSwap} className="btn btn-primary">
                Send swap request
              </button>
            </div>
          )}
          <button onClick={() => setSwapEntry(null)} className="link">Close</button>
        </div>
      )}

      {!readOnly && swaps.length > 0 && (
        <div className={CARD}>
          <h3 className="space-below">Swaps</h3>
          <ul className="divided">
            {swaps.map((s) => {
              const mineIsRequester = s.requesterEmail === data.agentEmail;
              const other = mineIsRequester ? s.partnerName : s.requesterName;
              const give = mineIsRequester ? s.requesterDay : s.partnerDay;
              const take = mineIsRequester ? s.partnerDay : s.requesterDay;
              const open = s.status === 'awaiting_partner' || s.status === 'awaiting_tl';
              return (
                <li key={s.id} className="row">
                  <span className="strong">{mineIsRequester ? `You asked ${other}` : `${other} asked you`}</span>
                  <span>give {dayLabel(give)}, take {dayLabel(take)}</span>
                  <span className={open ? CHIP.pending : s.status === 'applied' ? CHIP.approved : CHIP.closed}>
                    {s.status === 'awaiting_partner' ? (mineIsRequester ? 'waiting for ' + other : 'waiting for you') : s.status === 'awaiting_tl' ? 'waiting for the TL' : s.status}
                  </span>
                  {s.decisionNote && <span className="muted">"{s.decisionNote}"</span>}
                  {s.failReason && <span className="muted">{s.failReason}</span>}
                  {s.status === 'awaiting_partner' && !mineIsRequester && (
                    <span className="row push">
                      <button disabled={busy} onClick={() => swapAction(s, 'accept')} className="btn btn-primary">Accept</button>
                      <button disabled={busy} onClick={() => swapAction(s, 'decline')} className="btn">Decline</button>
                    </span>
                  )}
                  {open && mineIsRequester && (
                    <button disabled={busy} onClick={() => swapAction(s, 'cancel')} className="link push">Cancel request</button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className={CARD}>
        <h3 className="space-below">My requests</h3>
        {data.entries.filter((e) => e.day >= data.today || e.status === 'pending').length === 0 ? (
          <p className="note">Nothing planned yet. Pick a day above.</p>
        ) : (
          <ul className="divided">
            {data.entries
              .filter((e) => e.day >= data.today)
              .map((e) => (
                <li key={e.id} className="row">
                  <span className="strong">{dayLabel(e.day)}</span>
                  <span className={chipClass(e)}>{statusText(e)}</span>
                  {e.source !== 'self' && <span className="muted">{e.source === 'swap' ? 'from a swap' : `set by ${e.source === 'tl' ? 'your TL' : 'a manager'}`}</span>}
                  {e.decisionNote && <span className="muted">"{e.decisionNote}"</span>}
                  {!readOnly && (e.status === 'pending' || e.status === 'approved') && !openSwapEntries.has(e.id) && !(dayInfo.get(e.day)?.locked ?? true) &&
                    (e.cancelRequested ? (
                      <button disabled={busy} onClick={() => keepDay(e)} className="link push">
                        Keep this day off
                      </button>
                    ) : (
                      <button disabled={busy} onClick={() => cancel(e)} className="link push">
                        {e.status === 'approved' ? 'Request cancellation' : 'Cancel'}
                      </button>
                    ))}
                </li>
              ))}
          </ul>
        )}
      </div>

      {!readOnly && (
        <div className={CARD}>
          <div className="row between space-below">
            <h3 className="row">
              <Bell className="icon" /> Inbox {unread > 0 && <span className="tag tag-bad">{unread}</span>}
            </h3>
            {unread > 0 && (
              <button onClick={markRead} className="link">
                Mark all read
              </button>
            )}
          </div>
          {notes.length === 0 ? (
            <p className="note">No messages yet.</p>
          ) : (
            <ul className="divided">
              {notes.map((n) => (
                <li key={n.id}>
                  <p className={n.read ? '' : 'strong'}>
                    {!n.read && <span aria-hidden className="dot dot-bad" />}{' '}
                    {n.title}
                  </p>
                  {n.body && <p className="muted">{n.body}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      </div>
      </div>
    </div>
  );
}
