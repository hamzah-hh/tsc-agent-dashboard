import { PushToggle } from './PushToggle';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-400',
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  plApproved: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300',
  ohApproved: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-300',
  closed: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
};

export const statusText = (e: Pick<RosterEntryDTO, 'status' | 'kind' | 'cancelRequested'>) =>
  e.cancelRequested ? `${e.kind} · cancel waiting for TL` : e.status === 'pending' ? `${e.kind} · waiting for TL` : e.status === 'approved' ? e.kind : `${e.kind} · ${e.status}`;

export const chipClass = (e: Pick<RosterEntryDTO, 'status' | 'kind' | 'cancelRequested'>) =>
  e.status === 'pending' || e.cancelRequested ? CHIP.pending : e.status === 'approved' ? (e.kind === 'PL' ? CHIP.plApproved : e.kind === 'OH' ? CHIP.ohApproved : CHIP.approved) : CHIP.closed;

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
      <div className={`${CARD} text-center text-sm`}>
        <p className="font-semibold text-slate-900 dark:text-fg">{error.status === 503 ? 'Rostering is temporarily unavailable.' : error.status === 404 ? 'Rostering is not switched on for you yet.' : error.message}</p>
        {error.status !== 404 && (
          <button onClick={load} className="mt-3 px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-900 text-white dark:bg-accent dark:text-on-accent">
            Try again
          </button>
        )}
      </div>
    );
  }
  if (!data) return <div className={`${CARD} text-center text-xs text-slate-500 dark:text-slate-400`}>Loading the roster...</div>;

  const nowMs = Date.now();
  const shown = periodOf(period.view, data.today, period.offset);
  // every week that can still be planned (the whole 30-day window, not only the period on screen) with no weekly off yet
  const weeksWithoutWo: string[] = [];
  for (let w = weekStart(data.today); w <= data.woLastDay; w = addDays(w, 7)) {
    if (weekEnd(w) >= data.today && !data.weeks.some((x) => x.weekStart === w && x.woCount > 0)) weeksWithoutWo.push(w);
  }
  const inPeriod = active.filter((e) => e.day >= shown.from && e.day <= shown.to);
  const totals = [
    { label: 'Weekly off', n: inPeriod.filter((e) => e.kind === 'WO' && e.status === 'approved').length, cls: CHIP.approved },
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
    <div className="space-y-6">
      <div className={`${CARD} !p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3`}>
        <div>
          <h2 className="text-base font-bold text-slate-950 dark:text-fg flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-accent" /> Roster{readOnly ? `: ${data.agentName}` : ''}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Tap a day to take a weekly off (up to {dayLabel(data.woLastDay)}) or request planned leave (up to {dayLabel(data.plLastDay)}).
          </p>
          {data.allowances && data.allowances.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2 text-[11px]" aria-label="Allowances">
              {data.allowances.map((a) => {
                const left = Math.max(0, a.limit - a.used);
                return (
                  <li key={`${a.kind}${a.from}`} className={`px-2.5 py-1 rounded-full font-semibold ${left === 0 ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200'}`}>
                    {a.kind === 'OH' ? 'Optional holidays' : a.kind === 'PL' ? 'Planned leave' : 'Weekly offs'} {a.label}: {left} of {a.limit} left
                  </li>
                );
              })}
            </ul>
          )}
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
            <li>Your first weekly off of a week (Mon to Fri) is confirmed at once, first come, first served</li>
            <li>Changes, swaps, cancellations, extra or weekend offs and planned leave need your TL</li>
          </ul>
        </div>
      </div>

      {!readOnly && <PushToggle getIdToken={getIdToken} />}

      {message && (
        <div role="status" className={`rounded-lg px-4 py-2.5 text-xs font-semibold ${message.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300'}`}>
          {message.text}
        </div>
      )}

      <div className="grid lg:grid-cols-5 gap-6 items-start">
      <div className="lg:col-span-3">
      <div className={`${CARD} space-y-3`}>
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
        <ul className="flex flex-wrap gap-2 text-[11px]">
          {totals.map((t) => (
            <li key={t.label} className={`px-2.5 py-1 rounded-full font-bold ${t.cls}`}>
              {t.label} {t.n}
            </li>
          ))}
          <li className="px-2.5 py-1 rounded-full font-bold bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">Full = team limit reached</li>
        </ul>
        <MonthGrid period={shown} today={data.today} days={dayInfo} entryOn={entryOn} selected={selected} onSelect={(d) => { setSelected(d); setMessage(null); setNote(''); }} markOn={markOn} holidayOn={holidayOn} pastClickable />
        {data.attendance && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Past days, from staffed time: <strong>P</strong> present (8h 30m or more), <strong>HD</strong> half day (4h 30m to 8h 29m), <strong>A</strong> absent (under 4h 30m), <strong>UPL</strong> unplanned leave (no login on a working day).
          </p>
        )}
        {weeksWithoutWo.length > 0 && (
          <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            No weekly off yet for the week{weeksWithoutWo.length > 1 ? 's' : ''} of {weeksWithoutWo.map((w) => dayLabel(w)).join(', ')}.
          </p>
        )}
      </div>

      {data.shifts && (
        <div className={`${CARD} mt-6`}>
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-1 flex items-center gap-2"><Clock className="w-4 h-4 text-accent" /> {readOnly ? 'Shift times' : 'My shift times'}</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">The next two weeks. Your TL sets these; ask them about a change.</p>
          <ul className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {upcoming.map((d) => {
              const off = entryOn(d);
              const t = off ? undefined : shiftOn(d);
              return (
                <li key={d} className={`rounded-lg border px-1.5 py-1.5 text-xs ${d === data.today ? 'border-accent' : 'border-slate-200 dark:border-line'}`}>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">{dayLabel(d)}</span>
                  <span className={`block font-bold whitespace-nowrap ${off ? 'text-slate-600 dark:text-slate-300' : t ? 'text-slate-950 dark:text-fg' : 'text-slate-400 dark:text-slate-500'}`}>
                    {off ? (off.kind === 'PL' ? 'Leave' : off.kind === 'OH' ? 'Holiday' : 'Weekly off') + (off.status === 'pending' ? '?' : '') : t ? shiftLabel(t) : 'Not set'}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      </div>
      <div className="lg:col-span-2 space-y-6">
      {selected && selected < data.today ? (
        // A past day: what it shows and why, and a way to ask the TL to check it
        <div className={CARD} aria-live="polite">
          {(() => {
            const m = markOn(selected);
            const e = entryOn(selected);
            return (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-slate-950 dark:text-fg">{dayLabel(selected)}</h3>
                {e ? (
                  <p className="text-xs"><span className={`inline-block px-2 py-1 rounded font-bold ${chipClass(e)}`}>{statusText(e)}</span></p>
                ) : m ? (
                  <div className="text-xs text-slate-700 dark:text-slate-300 space-y-1">
                    <p>
                      <span className="font-bold text-slate-950 dark:text-fg">{m.mark}: {ATTENDANCE_LABEL[m.mark]}</span>
                      {m.staffed ? ` · staffed ${durationText(m.staffed)}` : ' · no login that day'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">P 8h 30m or more · HD 4h 30m to 8h 29m · A under 4h 30m · UPL no login on a working day.</p>
                    {m.corrected && <p className="text-[11px] text-slate-500 dark:text-slate-400">Corrected by your TL: "{m.corrected.reason}"</p>}
                  </div>
                ) : null}
                {!readOnly && selected >= ATTENDANCE_FROM && (
                  <div className="space-y-2 border-t border-slate-100 dark:border-line pt-3">
                    <label htmlFor="roster-query" className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">Think this day is wrong? Tell your TL why</label>
                    <textarea id="roster-query" value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={300} rows={2} placeholder="For example: I was on a store visit from 2 PM" className="w-full rounded-lg border border-slate-300 dark:border-line bg-white dark:bg-panel text-xs p-2" />
                    <button
                      disabled={busy || !note.trim()}
                      onClick={() => act(() => rosterApi(getIdToken, 'POST', '/api/roster/attendance/query', { day: selected, note: note.trim() }), 'Sent to your TL. They can correct the day if it is wrong.')}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover disabled:opacity-50"
                    >
                      Ask my TL to check this day
                    </button>
                  </div>
                )}
                {message && <p role="status" className={`text-xs font-semibold ${message.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{message.text}</p>}
              </div>
            );
          })()}
        </div>
      ) : selected ? (
        <div className={CARD} aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-sm font-bold text-slate-950 dark:text-fg">
              {dayLabel(selected)}
              {selShift && <span className="ml-2 text-xs font-semibold text-accent">Shift {shiftLabel(selShift)}</span>}
            </h3>
            {sel && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {sel.limit === null ? 'Your TL decides this day' : `Team limit ${sel.limit} · ${sel.used} off · ${sel.left} left`}
                {sel.pending > 0 ? ` · ${sel.pending} waiting` : ''}
              </span>
            )}
          </div>
          {selEntry ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className={`inline-block px-2 py-1 rounded text-xs font-bold ${chipClass(selEntry)}`}>{statusText(selEntry)}</span>
              {selEntry.reason && <span className="text-xs text-slate-500 dark:text-slate-400">Note: {selEntry.reason}</span>}
              {!readOnly && !sel?.locked && openSwapEntries.has(selEntry.id) && (
                <span className="text-xs text-slate-500 dark:text-slate-400">In a swap request: settle it below first.</span>
              )}
              {!readOnly && !sel?.locked && !openSwapEntries.has(selEntry.id) && selEntry.kind === 'WO' && selEntry.status === 'approved' && !selEntry.cancelRequested && !data.swapByCode && (
                <button disabled={busy} onClick={() => startSwap(selEntry)} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover disabled:opacity-50">
                  Swap with a colleague
                </button>
              )}
              {!readOnly && !sel?.locked && selEntry.cancelRequested && (
                <button disabled={busy} onClick={() => keepDay(selEntry)} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover disabled:opacity-50">
                  Keep this day off
                </button>
              )}
              {!readOnly && !sel?.locked && !openSwapEntries.has(selEntry.id) && !selEntry.cancelRequested && (
                <button disabled={busy} onClick={() => cancel(selEntry)} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-rose-300 text-rose-700 dark:border-rose-500/40 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50">
                  {selEntry.status === 'approved' ? 'Request cancellation' : 'Cancel'}
                </button>
              )}
              {!readOnly && sel?.locked && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <Lock className="w-3 h-3" /> Changes are closed for this day. Ask your TL.
                </span>
              )}
            </div>
          ) : readOnly ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">No day off planned.</p>
          ) : (
            <div className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  disabled={busy || Boolean(dayBlocked('WO')) || fullOnWeekday || selected > data.woLastDay || Boolean(usedUp('WO'))}
                  onClick={() => book(selected, 'WO')}
                  className="text-left rounded-xl border border-slate-200 dark:border-line p-3 hover:bg-slate-50 dark:hover:bg-hover disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="block text-sm font-bold text-slate-900 dark:text-fg">Take weekly off</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {selected > data.woLastDay
                      ? `Weekly offs open up to ${dayLabel(data.woLastDay)}.`
                      : dayBlocked('WO') || usedUp('WO') || (fullOnWeekday ? "Team limit reached for this day. Pick another day, or ask your TL." : bookingOutcome('WO', selected, weekWo(selected)).why)}
                  </span>
                </button>
                <button
                  disabled={busy || Boolean(dayBlocked('PL')) || fullOnWeekday || Boolean(usedUp('PL'))}
                  onClick={() => book(selected, 'PL')}
                  className="text-left rounded-xl border border-slate-200 dark:border-line p-3 hover:bg-slate-50 dark:hover:bg-hover disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="block text-sm font-bold text-slate-900 dark:text-fg">Request planned leave</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{dayBlocked('PL') || usedUp('PL') || (fullOnWeekday ? 'Team limit reached for this day.' : bookingOutcome('PL', selected, 0).why)}</span>
                </button>
                {selHoliday && (
                  <button
                    disabled={busy || Boolean(dayBlocked('OH')) || Boolean(usedUp('OH'))}
                    onClick={() => book(selected, 'OH')}
                    className="text-left rounded-xl border border-cyan-300 dark:border-cyan-500/40 p-3 hover:bg-cyan-50 dark:hover:bg-cyan-500/10 disabled:opacity-50 disabled:cursor-not-allowed sm:col-span-2"
                  >
                    <span className="block text-sm font-bold text-slate-900 dark:text-fg">Request optional holiday: {selHoliday}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{dayBlocked('OH') || usedUp('OH') || bookingOutcome('OH', selected, 0).why}</span>
                  </button>
                )}
              </div>
              <div>
                <label htmlFor="roster-note" className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Note for your TL (optional)
                </label>
                <input
                  id="roster-note"
                  value={note}
                  maxLength={300}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-3 py-1.5 text-xs"
                  placeholder="For example: family function"
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className={`${CARD} text-center text-xs text-slate-500 dark:text-slate-400`}>Tap a day in the calendar to plan it.</div>
      )}

      {!readOnly && data.swapByCode && <WoSwapCards getIdToken={getIdToken} version={data} onSwapped={() => { load(); onChanged?.(); }} swapWaiting={openSwapEntries.size > 0} />}

      {swapEntry && (
        <div className={CARD}>
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-1">Swap your weekly off on {dayLabel(swapEntry.day)}</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">
            You can swap with a colleague of the same caller type and location, under the same team leader, in the same week. Ask your TL which day your colleague has off: the app does not show other agents' weekly offs. They have to accept, then your TL approves.
          </p>
          {candidates === null ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Looking for colleagues...</p>
          ) : candidates.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Nobody to swap with: there is no other agent of your caller type, location and TL.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 max-w-lg">
              <label className="text-xs text-slate-800 dark:text-fg">
                <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">Colleague</span>
                <select value={partnerPick} onChange={(e) => setPartnerPick(e.target.value)} className="w-full border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-2 py-1.5 text-xs">
                  <option value="">Select a colleague</option>
                  {candidates.map((c) => (
                    <option key={c.agentEmail} value={c.agentEmail}>{c.agentName}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-slate-800 dark:text-fg">
                <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">Their weekly off (ask your TL)</span>
                <select value={partnerDay} onChange={(e) => setPartnerDay(e.target.value)} className="w-full border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-2 py-1.5 text-xs">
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
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input value={swapNote} maxLength={300} onChange={(e) => setSwapNote(e.target.value)} placeholder="Note for your colleague (optional)" aria-label="Note for your colleague" className="flex-1 min-w-[14rem] border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-3 py-1.5 text-xs" />
              <button disabled={busy || !partnerPick || !partnerDay} onClick={sendSwap} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-900 text-white dark:bg-accent dark:text-on-accent disabled:opacity-50">
                Send swap request
              </button>
            </div>
          )}
          <button onClick={() => setSwapEntry(null)} className="mt-3 text-xs text-slate-500 hover:underline">Close</button>
        </div>
      )}

      {!readOnly && swaps.length > 0 && (
        <div className={CARD}>
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-3">Swaps</h3>
          <ul className="divide-y divide-slate-100 dark:divide-line">
            {swaps.map((s) => {
              const mineIsRequester = s.requesterEmail === data.agentEmail;
              const other = mineIsRequester ? s.partnerName : s.requesterName;
              const give = mineIsRequester ? s.requesterDay : s.partnerDay;
              const take = mineIsRequester ? s.partnerDay : s.requesterDay;
              const open = s.status === 'awaiting_partner' || s.status === 'awaiting_tl';
              return (
                <li key={s.id} className="py-2 text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-semibold text-slate-900 dark:text-fg">{mineIsRequester ? `You asked ${other}` : `${other} asked you`}</span>
                  <span className="text-slate-600 dark:text-slate-300">give {dayLabel(give)}, take {dayLabel(take)}</span>
                  <span className={`px-2 py-0.5 rounded font-bold ${open ? CHIP.pending : s.status === 'applied' ? CHIP.approved : CHIP.closed}`}>
                    {s.status === 'awaiting_partner' ? (mineIsRequester ? 'waiting for ' + other : 'waiting for you') : s.status === 'awaiting_tl' ? 'waiting for the TL' : s.status}
                  </span>
                  {s.decisionNote && <span className="text-slate-500 dark:text-slate-400">"{s.decisionNote}"</span>}
                  {s.failReason && <span className="text-slate-500 dark:text-slate-400">{s.failReason}</span>}
                  {s.status === 'awaiting_partner' && !mineIsRequester && (
                    <span className="ml-auto flex gap-2">
                      <button disabled={busy} onClick={() => swapAction(s, 'accept')} className="px-3 py-1 rounded-lg font-bold bg-brand-900 text-white dark:bg-accent dark:text-on-accent disabled:opacity-50">Accept</button>
                      <button disabled={busy} onClick={() => swapAction(s, 'decline')} className="px-3 py-1 rounded-lg font-bold border border-slate-300 dark:border-line disabled:opacity-50">Decline</button>
                    </span>
                  )}
                  {open && mineIsRequester && (
                    <button disabled={busy} onClick={() => swapAction(s, 'cancel')} className="ml-auto text-rose-700 dark:text-rose-300 font-semibold hover:underline disabled:opacity-50">Cancel request</button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className={CARD}>
        <h3 className="text-sm font-bold text-slate-950 dark:text-fg mb-3">My requests</h3>
        {data.entries.filter((e) => e.day >= data.today || e.status === 'pending').length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Nothing planned yet. Pick a day above.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-line">
            {data.entries
              .filter((e) => e.day >= data.today)
              .map((e) => (
                <li key={e.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="font-mono font-semibold text-slate-900 dark:text-fg w-24">{dayLabel(e.day)}</span>
                  <span className={`px-2 py-0.5 rounded font-bold ${chipClass(e)}`}>{statusText(e)}</span>
                  {e.source !== 'self' && <span className="text-slate-500 dark:text-slate-400">{e.source === 'swap' ? 'from a swap' : `set by ${e.source === 'tl' ? 'your TL' : 'a manager'}`}</span>}
                  {e.decisionNote && <span className="text-slate-500 dark:text-slate-400">"{e.decisionNote}"</span>}
                  {!readOnly && (e.status === 'pending' || e.status === 'approved') && !openSwapEntries.has(e.id) && !(dayInfo.get(e.day)?.locked ?? true) &&
                    (e.cancelRequested ? (
                      <button disabled={busy} onClick={() => keepDay(e)} className="ml-auto text-slate-700 dark:text-fg-2 font-semibold hover:underline disabled:opacity-50">
                        Keep this day off
                      </button>
                    ) : (
                      <button disabled={busy} onClick={() => cancel(e)} className="ml-auto text-rose-700 dark:text-rose-300 font-semibold hover:underline disabled:opacity-50">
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
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-950 dark:text-fg flex items-center gap-2">
              <Bell className="w-4 h-4" /> Inbox {unread > 0 && <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">{unread}</span>}
            </h3>
            {unread > 0 && (
              <button onClick={markRead} className="text-xs font-semibold text-accent hover:underline">
                Mark all read
              </button>
            )}
          </div>
          {notes.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">No messages yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-line">
              {notes.map((n) => (
                <li key={n.id} className="py-2 text-xs">
                  <p className={`${n.read ? 'text-slate-600 dark:text-slate-300' : 'font-bold text-slate-950 dark:text-fg'}`}>
                    {!n.read && <span aria-hidden className="inline-block w-1.5 h-1.5 rounded-full bg-rose-600 mr-1.5 align-middle" />}
                    {n.title}
                  </p>
                  {n.body && <p className="text-slate-500 dark:text-slate-400">{n.body}</p>}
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
