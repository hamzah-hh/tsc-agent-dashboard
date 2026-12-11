/**
 * Rostering (weekly offs and planned leave): the rules and shapes shared by the server and the pages.
 * Everything here is pure, so the server and the screens apply exactly the same rules.
 *
 * Decisions (see docs/ROSTERING_FINAL_PLAN.md):
 *  - All dates are IST calendar dates. A week runs Monday to Sunday.
 *  - Mon-Fri: an agent's first WO of the week is confirmed at once when the day is under the team's limit.
 *  - Sat/Sun WOs, a 2nd or later WO in a week, and every PL need the TL's approval.
 *  - WOs: to the end of this month and of this pay cycle (25th to 24th), and always at least the next 2 weeks.
 *    PL: up to 60 days ahead. No limit on booking or cancelling: first come, first served.
 *  - Limit = how many agents of a team may be inactive (WO + PL) on a day. Default on weekdays: team size / 5, rounded up.
 *  - Cut-off: agents until D-1 18:00, TLs until D 00:00, managers and the Super Admin any time (not for past days).
 */

export type RosterKind = 'WO' | 'PL' | 'OH';

/** Names of the kinds of day off. OH = optional holiday, on days the Super Admin lists (owner, 11 Dec). */
export const KIND_LABEL: Record<RosterKind, string> = { WO: 'Weekly off', PL: 'Planned leave', OH: 'Optional holiday' };
/** "a weekly off", "planned leave", "an optional holiday" */
export const kindWithArticle = (k: RosterKind) => (k === 'PL' ? 'planned leave' : k === 'OH' ? 'an optional holiday' : 'a weekly off');
/** "weekly offs", "planned leave days", "optional holidays" */
export const kindPlural = (k: RosterKind) => (k === 'PL' ? 'planned leave days' : k === 'OH' ? 'optional holidays' : 'weekly offs');
export const isRosterKind = (v: unknown): v is RosterKind => v === 'WO' || v === 'PL' || v === 'OH';
/** Optional holidays: at most this many per calendar year, for everyone (a hard cap, the TL cannot add more). */
export const OH_PER_YEAR = 4;
/** How far ahead an optional holiday may be asked for. */
export const OH_DAYS_AHEAD = 365;
export type RosterStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired' | 'revoked';
export type RosterRole = 'agent' | 'tl' | 'manager' | 'superAdmin';
export type RosterSource = 'self' | 'tl' | 'manager' | 'swap';

export const ROSTER_RULES = {
  /** Agents may change a day until this hour (IST) of the day before. */
  agentCutoffHour: 18,
  /** WOs: this many days from today, a rolling window (owner, 9 Dec). */
  woDaysAhead: 30,
  /** A pay cycle runs from this day of one month to the day before it in the next. */
  payCycleStartDay: 25,
  /** PL: this many days from today. */
  plDaysAhead: 60,
  /** Weekdays a WO may be taken on (Monday to Friday), used for the default limit. */
  weekdaysPerWeek: 5,
};

const IST_OFFSET_MS = 330 * 60000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// ------------------------------------------------------------------ dates (IST)

export function isDay(value: unknown): value is string {
  return typeof value === 'string' && DAY_RE.test(value) && !Number.isNaN(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

/** The IST calendar date of a moment. */
export function istDay(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}

/** 0 = Monday ... 6 = Sunday. */
export function dayOfWeek(day: string): number {
  return (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
}

export const weekStart = (day: string) => addDays(day, -dayOfWeek(day));
export const weekEnd = (day: string) => addDays(weekStart(day), 6);
export const isWeekend = (day: string) => dayOfWeek(day) >= 5;

/** The UTC moment that an IST date begins. */
export function istMidnightMs(day: string): number {
  return Date.parse(day + 'T00:00:00Z') - IST_OFFSET_MS;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Wed 25 Nov". */
export function dayLabel(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${WEEKDAYS[dayOfWeek(day)]} ${d} ${MONTHS[m - 1]}`;
}

// ------------------------------------------------------------------ windows and cut-offs

// ------------------------------------------------------------------ periods (pay cycle and calendar month)

export type RosterView = 'cycle' | 'month';

export interface RosterPeriod {
  from: string;
  to: string;
  /** "25 Nov – 24 Dec 2026" or "December 2026" */
  label: string;
}

const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The first of the month, `n` months away from the month `day` is in. */
function monthFirst(day: string, n = 0): string {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

/** The pay cycle (25th to the 24th) or the calendar month that contains `day`, moved `offset` periods. */
export function periodOf(view: RosterView, day: string, offset = 0): RosterPeriod {
  if (view === 'month') {
    const from = monthFirst(day, offset);
    const to = addDays(monthFirst(from, 1), -1);
    const [y, m] = from.split('-').map(Number);
    return { from, to, label: `${LONG_MONTHS[m - 1]} ${y}` };
  }
  const start = ROSTER_RULES.payCycleStartDay;
  const startMonth = monthFirst(day, (Number(day.slice(8)) >= start ? 0 : -1) + offset);
  const from = addDays(startMonth, start - 1);
  const to = addDays(monthFirst(startMonth, 1), start - 2);
  const part = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
  const fromYear = from.slice(0, 4) === to.slice(0, 4) ? '' : ` ${from.slice(0, 4)}`;
  return { from, to, label: `${part(from)}${fromYear} – ${part(to)} ${to.slice(0, 4)}` };
}

// ------------------------------------------------------------------ allowances (owner, 11 Dec)

/**
 * How many days off an agent may book themselves: 13 weekly offs in each block of 3 pay cycles, 4 planned leave
 * days in each block of 2 pay cycles. Blocks are fixed, counted from the pay cycle that began on 25 Nov 2026
 * (WO: 25 Nov to 24 Feb, 25 Feb to 24 May, ...; PL: 25 Nov to 24 Jan, 25 Jan to 24 Mar, ...). Pending and approved
 * days count, including days the TL added; only the TL (or a manager) may go over the limit.
 */
export const ALLOWANCE_FROM = '2026-11-25';
export const ALLOWANCE: Record<RosterKind, { limit: number; cycles: number }> = {
  WO: { limit: 13, cycles: 3 },
  PL: { limit: 4, cycles: 2 },
  OH: { limit: OH_PER_YEAR, cycles: 0 }, // per calendar year, see allowanceBlock
};

export interface AllowanceBlock {
  kind: RosterKind;
  from: string;
  to: string;
  limit: number;
  /** "25 Nov – 24 Feb 2027" */
  label: string;
}

export interface AllowanceDTO extends AllowanceBlock {
  /** pending and approved days of that kind in the block */
  used: number;
}

const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

/** The allowance block a day falls in (null before 25 Nov 2026, when there was no allowance). */
export function allowanceBlock(kind: RosterKind, day: string): AllowanceBlock | null {
  if (!isDay(day)) return null;
  // Optional holidays: per calendar year
  if (kind === 'OH') {
    const y = day.slice(0, 4);
    return { kind, from: `${y}-01-01`, to: `${y}-12-31`, limit: OH_PER_YEAR, label: y };
  }
  if (day < ALLOWANCE_FROM) return null;
  const { cycles, limit } = ALLOWANCE[kind];
  const sinceStart = monthIndex(periodOf('cycle', day).from) - monthIndex(ALLOWANCE_FROM);
  const first = Math.floor(sinceStart / cycles) * cycles;
  const from = periodOf('cycle', ALLOWANCE_FROM, first).from;
  const to = periodOf('cycle', ALLOWANCE_FROM, first + cycles - 1).to;
  const part = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
  return { kind, from, to, limit, label: `${part(from)}${from.slice(0, 4) === to.slice(0, 4) ? '' : ` ${from.slice(0, 4)}`} – ${part(to)} ${to.slice(0, 4)}` };
}

/** Every block of a kind that overlaps the dates from..to, in order. */
export function allowanceBlocks(kind: RosterKind, from: string, to: string): AllowanceBlock[] {
  const out: AllowanceBlock[] = [];
  let d = kind !== 'OH' && from < ALLOWANCE_FROM ? ALLOWANCE_FROM : from;
  while (d <= to) {
    const b = allowanceBlock(kind, d);
    if (!b) break;
    out.push(b);
    d = addDays(b.to, 1);
  }
  return out;
}

/** The earliest day the screens show: the start of the previous month or pay cycle, whichever is earlier. */
export function historyStart(today: string): string {
  const month = periodOf('month', today, -1).from;
  const cycle = periodOf('cycle', today, -1).from;
  return month < cycle ? month : cycle;
}

/** The last day that may be booked: PL 60 days from today, WO 30 days from today. */
export function lastBookableDay(kind: RosterKind, today: string): string {
  return addDays(today, kind === 'OH' ? OH_DAYS_AHEAD : kind === 'PL' ? ROSTER_RULES.plDaysAhead : ROSTER_RULES.woDaysAhead);
}

/** The moment after which a role may no longer change the given day (Infinity: never, for managers and the owner). */
export function cutoffMs(day: string, role: RosterRole): number {
  if (role === 'manager' || role === 'superAdmin') return Infinity;
  const midnight = istMidnightMs(day);
  return role === 'tl' ? midnight : midnight - (24 - ROSTER_RULES.agentCutoffHour) * 3600000;
}

/** Can this role still create, change or cancel an entry for the day, at this moment? Past days never. */
export function canChangeDay(day: string, role: RosterRole, nowMs: number): boolean {
  return day >= istDay(nowMs) && nowMs < cutoffMs(day, role);
}

/** The first day this role may still change. */
export function firstChangeableDay(role: RosterRole, nowMs: number): string {
  let d = istDay(nowMs);
  for (let i = 0; i < 4; i++, d = addDays(d, 1)) if (canChangeDay(d, role, nowMs)) return d;
  return d;
}

/** Why a booking for this day is refused (null = fine). Used by the server and the screens. */
export function dayProblem(kind: RosterKind, day: string, role: RosterRole, nowMs: number): string | null {
  if (!isDay(day)) return 'Pick a valid date.';
  const today = istDay(nowMs);
  if (day < today) return 'That day has already passed.';
  const last = lastBookableDay(kind, today);
  if (day > last && kind === 'OH') return `Optional holidays can only be requested up to ${dayLabel(last)}.`;
  if (day > last) return kind === 'PL' ? `Planned leave can only be requested up to ${dayLabel(last)}.` : `Weekly offs can only be set up to ${dayLabel(last)}.`;
  if (!canChangeDay(day, role, nowMs)) {
    return role === 'tl' ? `Changes for ${dayLabel(day)} have closed (${dayLabel(day)} has started).` : `Changes for ${dayLabel(day)} closed at ${ROSTER_RULES.agentCutoffHour}:00 on the day before. Ask your TL.`;
  }
  return null;
}

// ------------------------------------------------------------------ limits

/** The limit on a weekday when the TL has set none: team size / 5, rounded up. */
export function defaultWeekdayLimit(teamSize: number): number {
  return teamSize > 0 ? Math.ceil(teamSize / ROSTER_RULES.weekdaysPerWeek) : 0;
}

export type LimitSource = 'date' | 'all' | 'default' | 'none';

/**
 * The limit that applies to a day: the TL's limit for that date, else their all-days limit, else the weekday
 * default. Weekends have no default (the TL decides each request): limit null, source 'none'.
 */
export function effectiveLimit(day: string, dateLimit: number | null, allDaysLimit: number | null, teamSize: number): { limit: number | null; source: LimitSource } {
  if (dateLimit !== null && dateLimit !== undefined) return { limit: dateLimit, source: 'date' };
  if (allDaysLimit !== null && allDaysLimit !== undefined) return { limit: allDaysLimit, source: 'all' };
  if (isWeekend(day)) return { limit: null, source: 'none' };
  return { limit: defaultWeekdayLimit(teamSize), source: 'default' };
}

// ------------------------------------------------------------------ booking outcome

export interface BookingOutcome {
  /** Confirmed at once, or waiting for the TL. */
  status: 'approved' | 'pending';
  needsApproval: boolean;
  /** The day's limit is checked when the agent sends the request (weekdays only; the TL decides weekends). */
  enforceLimit: boolean;
  why: string;
}

/**
 * What happens to an agent's own booking. `weekWoCount` counts the WOs they hold or ask for that week, and any
 * confirmed one they have since given up: only the first booking of a week goes through without the TL.
 */
export function bookingOutcome(kind: RosterKind, day: string, weekWoCount: number): BookingOutcome {
  const weekend = isWeekend(day);
  if (kind === 'OH') return { status: 'pending', needsApproval: true, enforceLimit: false, why: 'An optional holiday always needs your TL\'s approval.' };
  if (kind === 'PL') return { status: 'pending', needsApproval: true, enforceLimit: !weekend, why: 'Planned leave always needs your TL\'s approval.' };
  if (weekend) return { status: 'pending', needsApproval: true, enforceLimit: false, why: 'A Saturday or Sunday off needs your TL\'s approval.' };
  if (weekWoCount >= 1) return { status: 'pending', needsApproval: true, enforceLimit: true, why: 'A change, or a second weekly off in the same week, needs your TL\'s approval.' };
  return { status: 'approved', needsApproval: false, enforceLimit: true, why: 'Confirmed: your first weekly off of the week. Any change after this needs your TL.' };
}

// ------------------------------------------------------------------ teams

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** The key a team is stored under: its TL's official email, else the TL's personal email, else the location. */
export function teamKeyOf(agent: { tlOfficialEmail?: string; tlPersonalEmail?: string; location?: string }): string {
  return norm(agent.tlOfficialEmail) || norm(agent.tlPersonalEmail) || `loc:${norm(agent.location)}`;
}

// ------------------------------------------------------------------ shapes shared with the screens

export interface RosterEntryDTO {
  id: string;
  agentEmail: string;
  agentName?: string;
  day: string;
  kind: RosterKind;
  status: RosterStatus;
  needsApproval: boolean;
  /** a confirmed day the agent has asked to cancel, waiting for the TL */
  cancelRequested: boolean;
  cancelNote: string | null;
  source: RosterSource;
  reason?: string | null;
  overLimit: boolean;
  createdBy: string;
  createdAt: string;
  decidedBy?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
}

export interface RosterDayInfo {
  day: string;
  weekend: boolean;
  /** null: no limit applies (a weekend the TL has not opened) */
  limit: number | null;
  limitSource: LimitSource;
  /** agents holding a slot: approved, plus pending weekday requests (a pending weekend request holds none) */
  used: number;
  /** requests waiting for the TL on this day */
  pending: number;
  /** slots left on a weekday; null when there is no limit */
  left: number | null;
  /** the agent can no longer change this day */
  locked: boolean;
  /** more people are off than the limit allows (the limit was lowered after bookings) */
  overBooked: boolean;
}

export interface RosterStatusResponse {
  /** the Roster tab is shown to this person */
  enabled: boolean;
  /** the roster database could not be reached */
  unavailable?: boolean;
  role?: RosterRole;
  /** agents: unread notifications; TLs and managers: requests waiting for a decision */
  badge?: number;
}

// ------------------------------------------------------------------ attendance (from staffed duration)

/** Marks start with the pay cycle that began on 25 Nov 2026 (owner, 9 Dec). */
export const ATTENDANCE_FROM = '2026-11-25';
/** Staffed seconds: under 4h 30m absent, under 8h 30m half day, else present. */
export const HALF_DAY_FROM_SEC = 4.5 * 3600;
export const PRESENT_FROM_SEC = 8.5 * 3600;

/** P present, HD half day, A absent (staffed under 4h 30m), UPL unplanned leave (no staffed time at all on a working day). */
export type AttendanceMark = 'P' | 'HD' | 'A' | 'UPL';

export function attendanceMark(staffedSec: number): Exclude<AttendanceMark, 'UPL'> {
  if (staffedSec >= PRESENT_FROM_SEC) return 'P';
  if (staffedSec >= HALF_DAY_FROM_SEC) return 'HD';
  return 'A';
}

export const ATTENDANCE_LABEL: Record<AttendanceMark, string> = { P: 'Present', HD: 'Half day', A: 'Absent', UPL: 'Unplanned leave' };

/** 30600 -> '8h 30m'. */
export function durationText(sec: number): string {
  const m = Math.max(0, Math.round(sec / 60));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export interface RosterAttendanceDay {
  agentEmail: string;
  day: string;
  mark: AttendanceMark;
  /** staffed seconds that day (0 for UPL) */
  staffed: number;
  /** set when staff corrected the mark: the mark staffed time gave (null: no data for the day), who and why */
  corrected?: { computed: AttendanceMark | null; by: string; reason: string };
}

export const isAttendanceMark = (v: unknown): v is AttendanceMark => v === 'P' || v === 'HD' || v === 'A' || v === 'UPL';

/**
 * Staff may correct a past day (book or withdraw a day off, change the mark) from ATTENDANCE_FROM up to the day
 * before the first day they can still change the normal way. A reason is always needed.
 */
export function isStaffCorrectionDay(day: string, role: RosterRole, nowMs: number): boolean {
  return role !== 'agent' && isDay(day) && day >= ATTENDANCE_FROM && day < firstChangeableDay(role, nowMs);
}

/** A weekly off or planned leave the agent worked (staffed 4h 30m or more): the TL is asked to change it. */
export interface RosterWorkedOff {
  agentEmail: string;
  agentName: string;
  day: string;
  kind: RosterKind;
  entryId: string;
  staffed: number;
}

// ------------------------------------------------------------------ shifts (Store and Pre Sales callers)

/** Start times a TL can give, 'HH:MM' 24 h. */
export const SHIFT_TIMES = ['09:30', '10:00', '10:30', '11:00', '11:30', '12:00'] as const;
export type ShiftTime = (typeof SHIFT_TIMES)[number];
export const isShiftTime = (v: unknown): v is ShiftTime => typeof v === 'string' && (SHIFT_TIMES as readonly string[]).includes(v);

/** '09:30' -> '09:30 AM', '12:00' -> '12:00 PM'. */
export function shiftLabel(t: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Only Store and Pre Sales callers have shifts. */
export const hasShifts = (agentType: unknown) => agentType === 'STORE' || agentType === 'PRE_SALES';

/** The most days one shift screen or save covers. */
export const SHIFT_MAX_DAYS = 62;

export interface RosterShiftDTO {
  agentEmail: string;
  day: string;
  start: string;
}

export interface RosterShiftsResponse {
  today: string;
  from: string;
  to: string;
  teamKey: string;
  teamKeys: string[];
  /** Store and Pre Sales callers of the team */
  agents: Array<{ email: string; name: string; agentType: string }>;
  shifts: RosterShiftDTO[];
  /** weekly offs and planned leave (pending or approved) of those agents in the range */
  offs: Array<{ agentEmail: string; day: string; kind: RosterKind; status: RosterStatus }>;
  /** days before this one can no longer be changed by the viewer */
  firstDay: string;
}

export interface RosterShiftSaveResponse {
  saved: number;
  cleared: number;
  skipped: Array<{ agentEmail: string; day: string; reason: string }>;
}

export interface RosterMeResponse {
  /** swaps are agreed with the colleague's authenticator code (otherwise: request, accept, TL approval) */
  swapByCode: boolean;
  today: string;
  /** first day the agent may still change, last day for WOs, last day for PL */
  firstDay: string;
  woLastDay: string;
  plLastDay: string;
  agentName: string;
  agentEmail: string;
  teamSize: number;
  entries: RosterEntryDTO[];
  days: RosterDayInfo[];
  /** WOs (pending or approved) per week start, for the weeks in view; hadWo also counts a confirmed one since given up */
  weeks: Array<{ weekStart: string; woCount: number; hadWo: boolean }>;
  unread: number;
  /** the agent's own shift start times (Store and Pre Sales callers), from history start to the last bookable day */
  shifts?: Array<{ day: string; start: string }>;
  /** the agent's own attendance marks for past days with data (from ATTENDANCE_FROM) */
  attendance?: RosterAttendanceDay[];
  /** weekly off and planned leave allowances for the blocks the booking window reaches */
  allowances?: AllowanceDTO[];
  /** the optional holidays listed by the Super Admin from the start of this year */
  holidays?: Array<{ date: string; name: string }>;
}

export interface RosterTeamAgent {
  email: string;
  name: string;
  agentType: string;
  location: string;
}

export interface RosterTeamResponse {
  today: string;
  teamKeys: string[];
  teamSize: number;
  agents: RosterTeamAgent[];
  entries: RosterEntryDTO[];
  days: RosterDayInfo[];
  /** the all-days limit the TL set, if any */
  allDaysLimit: number | null;
  pending: number;
  /** per week start: agents with no WO yet */
  noWo: Array<{ weekStart: string; agents: string[] }>;
  /** a warning when the weekday limits cannot fit everyone's WO */
  feasibility?: string;
  unread: number;
  /** attendance marks of the team for the days shown that have data */
  attendance?: RosterAttendanceDay[];
  /** days off the agent worked anyway, from ATTENDANCE_FROM (the TL is asked to change the WO) */
  workedOff?: RosterWorkedOff[];
  /** per agent email: allowances for the blocks the period shown and the booking window reach */
  allowances?: Record<string, AllowanceDTO[]>;
  /** the optional holidays listed by the Super Admin from the start of this year */
  holidays?: Array<{ date: string; name: string }>;
}

export interface RosterNotificationDTO {
  id: number;
  kind: string;
  title: string;
  body: string | null;
  entryId: string | null;
  createdAt: string;
  read: boolean;
}

/**
 * Weekday limits that cannot give everyone a weekly off: warns the TL ("17 agents, but the limits allow only
 * 15 weekday WOs this week"). `weekdayLimits` are the limits of Mon..Fri of one week.
 */
export function feasibilityWarning(teamSize: number, weekdayLimits: number[]): string | undefined {
  const capacity = weekdayLimits.reduce((a, b) => a + b, 0);
  if (teamSize > 0 && capacity < teamSize) {
    return `${teamSize} agents, but the limits allow only ${capacity} weekday weekly offs this week. Raise a limit or some agents cannot get a WO.`;
  }
  return undefined;
}

// ------------------------------------------------------------------ swaps (phase 2)

export type SwapStatus = 'awaiting_partner' | 'awaiting_tl' | 'applied' | 'declined' | 'rejected' | 'cancelled' | 'expired' | 'failed';
export const OPEN_SWAP_STATUSES: SwapStatus[] = ['awaiting_partner', 'awaiting_tl'];

export const ROSTER_SWAP = {
  /** An agent may send at most this many swap requests in a week. */
  maxRequestsPerWeek: 2,
  /** A swap request lapses after this long if nobody finishes it. */
  expiryHours: 72,
};

const normLoc = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export const sameWeek = (a: string, b: string) => weekStart(a) === weekStart(b);

/**
 * Two agents may swap only when they are the same caller type, in the same location, under the same TL.
 * (A Dighe HO caller and a Dighe Pre Sales caller differ in both type and location; Andheri and Bangalore Store
 * callers differ in location.)
 */
export function swapEligible(
  a: { agentType?: string; location?: string; tlOfficialEmail?: string; tlPersonalEmail?: string },
  b: { agentType?: string; location?: string; tlOfficialEmail?: string; tlPersonalEmail?: string }
): boolean {
  return Boolean(a.agentType) && a.agentType === b.agentType && normLoc(a.location) === normLoc(b.location) && teamKeyOf(a) === teamKeyOf(b);
}

/** When a swap request lapses: when either day closes to agents, or after 72 hours, whichever is first. */
export function swapExpiryMs(dayA: string, dayB: string, nowMs: number): number {
  return Math.min(cutoffMs(dayA, 'agent'), cutoffMs(dayB, 'agent'), nowMs + ROSTER_SWAP.expiryHours * 3600000);
}

export interface RosterSwapDTO {
  id: string;
  requesterEmail: string;
  requesterName: string;
  partnerEmail: string;
  partnerName: string;
  /** the requester's WO date (they give it up) and the partner's WO date (the requester takes it) */
  requesterDay: string;
  partnerDay: string;
  requesterEntryId: string;
  partnerEntryId: string;
  status: SwapStatus;
  note?: string | null;
  decisionNote?: string | null;
  failReason?: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface SwapCandidateDTO {
  entryId: string;
  agentEmail: string;
  agentName: string;
  day: string;
}

/** GET /api/roster/totp: an agent sees their own setup; a TL or manager sees which of their agents have one. */
export interface RosterTotpResponse {
  available: boolean;
  enrolled?: boolean;
  agents?: Array<{ email: string; name: string }>;
}

/** One possible swap: my weekly off against a colleague's. (Old shape, no longer sent to agents.) */
export interface SwapOptionDTO extends SwapCandidateDTO {
  myEntryId: string;
  myDay: string;
  /** the colleague has set up their authenticator code */
  ready: boolean;
}

/**
 * A colleague an agent may swap with (same caller type, location and TL). Never carries their days off:
 * agents get a colleague's weekly off from their TL, not from the app.
 */
export interface SwapColleagueDTO {
  agentEmail: string;
  agentName: string;
  /** has set up their authenticator code (only sent when swaps use codes) */
  ready?: boolean;
}

/** GET /api/roster/swap-options: my weekly offs that can still be swapped, and who I may swap with. */
export interface SwapOptionsResponse {
  mine: Array<{ entryId: string; day: string }>;
  colleagues: SwapColleagueDTO[];
}
