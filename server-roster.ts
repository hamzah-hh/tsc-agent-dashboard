/**
 * Rostering API: weekly offs (WO) and planned leave (PL), team limits, approvals, audit trail and the in-app
 * inbox. The rules live in src/shared/roster.ts; this file applies them to the database and enforces who may
 * do what. Registered from createApiApp() in server-routes.ts.
 *
 * Concurrency: the Neon HTTP driver runs non-interactive transactions, so every "check, then write" is one
 * SQL statement, serialised per team-day (and per agent-week) by transaction-scoped advisory locks. Two agents
 * asking for the last slot at the same moment cannot both get it.
 */
import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import { getRosterDb, Queryable, Stmt } from './server-roster-db';
import { isAgentOfTl } from './server-scope';
import { normalizeEmail } from './src/shared/incentive';
import { isTestAgentIdentifier } from './src/shared/leaderboard';
import { toCsv } from './src/utils/csv';
import type { AgentRecord, AppConfig } from './src/shared/types';
import {
  RosterDayInfo,
  RosterEntryDTO,
  RosterKind,
  RosterMeResponse,
  RosterNotificationDTO,
  RosterRole,
  RosterShiftSaveResponse,
  RosterShiftsResponse,
  RosterStatusResponse,
  RosterSwapDTO,
  RosterAttendanceDay,
  AttendanceMark,
  RosterTeamResponse,
  RosterWorkedOff,
  ATTENDANCE_FROM,
  HALF_DAY_FROM_SEC,
  attendanceMark,
  durationText,
  isAttendanceMark,
  isStaffCorrectionDay,
  AllowanceDTO,
  KIND_LABEL,
  kindWithArticle,
  kindPlural,
  isRosterKind,
  allowanceBlock,
  allowanceBlocks,
  RosterTotpResponse,
  ROSTER_SWAP,
  SwapColleagueDTO,
  SwapOptionsResponse,
  SHIFT_MAX_DAYS,
  addDays,
  bookingOutcome,
  canChangeDay,
  dayLabel,
  dayProblem,
  defaultWeekdayLimit,
  effectiveLimit,
  feasibilityWarning,
  firstChangeableDay,
  hasShifts,
  historyStart,
  isDay,
  isShiftTime,
  isWeekend,
  istDay,
  istMidnightMs,
  lastBookableDay,
  sameWeek,
  shiftLabel,
  swapEligible,
  swapExpiryMs,
  teamKeyOf,
  weekEnd,
  weekStart } from './src/shared/roster';

import crypto from 'crypto';
import { TOTP_LOCK_MINUTES, TOTP_MAX_FAILURES, decryptSecret, encryptSecret, matchTotp, newTotpSecret, otpauthUrl, totpConfigured } from './server-totp';
import { dispatchPendingPushes, listDevices, pushConfigured, pushPublicKey, sendPushToLogin, sendTestPush } from './server-push';

// ------------------------------------------------------------------ context from server-routes.ts

type Role = 'superAdmin' | 'manager' | 'tl' | 'agent';

export interface RosterContext {
  authenticate(req: Request): Promise<{ email: string; name: string }>;
  identify(email: string, appConfig: AppConfig): Promise<{ role: Role; access?: { officialEmail?: string; name?: string; location?: string } } | null>;
  ensureSeedData(): Promise<{ appConfig: AppConfig }>;
  loadAgents(cycleId: string): Promise<AgentRecord[]>;
  getExcludedEmails(cycleId: string): Promise<Set<string>>;
  /** The previous cycle's agents during the first 14 days of a new cycle (empty otherwise). */
  loadCarryOverAgents?(appConfig: AppConfig, todayIst: string): Promise<AgentRecord[]>;
  /** Staffed seconds per agent and day (Breaks tab), and the date ranges that data covers. Without it there are no attendance marks. */
  loadBreakDays?(from: string, to: string): Promise<{ rows: Array<{ date: string; agentEmail: string; staffed: number }>; covered: Array<{ from: string; to: string }> }>;
}

class RosterError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let clock: () => number = () => Date.now();
/** Tests move the clock (the rules depend on "now" in IST). Pass null to use the real time again. */
export function setRosterClockForTests(fn: (() => number) | null): void {
  clock = fn ?? (() => Date.now());
}

// ------------------------------------------------------------------ who is calling

interface Actor {
  login: string;
  name: string;
  role: RosterRole;
  /** the agent record (role agent) */
  agent?: AgentRecord;
  /** the agents this person may see: their team (TL), everyone (manager, Super Admin) */
  members: AgentRecord[];
  /** team keys this person controls (a TL's own team) or all keys (manager, Super Admin) */
  teamKeys: string[];
  /** every agent, for team sizes */
  everyone: AgentRecord[];
  appConfig: AppConfig;
  /** keys under which this person's notifications are stored */
  inboxKeys: string[];
}

const norm = (s: unknown) => normalizeEmail(s);
const isTestAgent = (a: AgentRecord) => Boolean(a.isTest) || isTestAgentIdentifier(a.officialEmail, a.name);

function pilotAllows(appConfig: AppConfig, actor: { role: RosterRole; agent?: AgentRecord; login: string; officialEmail?: string; members: AgentRecord[] }): boolean {
  const cfg = appConfig.roster;
  if (!cfg?.enabled) return false;
  if (actor.role === 'manager' || actor.role === 'superAdmin') return true;
  const pilot = new Set((cfg.pilotTeams || []).map(norm).filter(Boolean));
  if (pilot.size === 0) return true;
  if (actor.role === 'agent' && actor.agent) {
    return [norm(actor.agent.tlOfficialEmail), norm(actor.agent.tlPersonalEmail), teamKeyOf(actor.agent)].some((k) => k && pilot.has(k));
  }
  if (actor.role === 'tl') {
    if ([norm(actor.login), norm(actor.officialEmail)].some((k) => k && pilot.has(k))) return true;
    return actor.members.some((m) => [norm(m.tlOfficialEmail), norm(m.tlPersonalEmail)].some((k) => k && pilot.has(k)));
  }
  return false;
}

export function registerRosterRoutes(api: Express, ctx: RosterContext): void {
  // Roster handlers answer with {error, code}; anything else goes to the app's own error handler
  const route =
    (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
    (req: Request, res: Response, next: NextFunction) => {
      // A change may have written inbox messages: push them to people's devices before answering
      // (a serverless function can be frozen once the answer is sent)
      if (req.method !== 'GET' && pushConfigured()) {
        const answer = res.json.bind(res);
        res.json = ((body?: any) => {
          const db = getRosterDb();
          (db ? dispatchPendingPushes(db) : Promise.resolve(0)).finally(() => answer(body));
          return res;
        }) as typeof res.json;
      }
      fn(req, res).catch((err: any) => {
        if (err instanceof RosterError) return res.status(err.status).json({ error: err.message, code: err.code });
        if (err && typeof err.status === 'number' && err.message) return res.status(err.status).json({ error: err.message });
        next(err);
      });
    };

  const needDb = (): Queryable => {
    const db = getRosterDb();
    if (!db) throw new RosterError(503, 'ROSTER_DB_UNAVAILABLE', 'Rostering is temporarily unavailable.');
    return db;
  };

  async function resolveActor(req: Request, opts: { requireEnabled?: boolean } = {}): Promise<Actor | null> {
    const user = await ctx.authenticate(req);
    const { appConfig } = await ctx.ensureSeedData();
    const identity = await ctx.identify(user.email, appConfig);
    if (!identity) {
      if (opts.requireEnabled === false) return null;
      throw new RosterError(403, 'FORBIDDEN', 'Access denied.');
    }
    const cycleId = appConfig.activeCycleId;
    const excluded = await ctx.getExcludedEmails(cycleId);
    const everyone = (await ctx.loadAgents(cycleId)).filter((a) => !excluded.has(norm(a.officialEmail)));
    if (ctx.loadCarryOverAgents) {
      const have = new Set(everyone.map((a) => norm(a.officialEmail)));
      for (const a of await ctx.loadCarryOverAgents(appConfig, istDay(clock()))) {
        if (!have.has(norm(a.officialEmail))) everyone.push(a);
      }
    }
    let visible = everyone;
    if (!appConfig.testMode && identity.role !== 'superAdmin') visible = visible.filter((a) => !isTestAgent(a));

    const role = identity.role as RosterRole;
    const base = { login: user.email, name: user.name || identity.access?.name || user.email, role, everyone, appConfig };
    if (role === 'agent') {
      const mine = norm(identity.access?.officialEmail);
      const agent = everyone.find((a) => norm(a.officialEmail) === mine);
      if (!agent) {
        if (opts.requireEnabled === false) return null;
        throw new RosterError(403, 'FORBIDDEN', 'Your agent record was not found.');
      }
      return { ...base, agent, members: [agent], teamKeys: [teamKeyOf(agent)], inboxKeys: [norm(agent.officialEmail)] };
    }
    if (role === 'tl') {
      const members = visible.filter((a) => isAgentOfTl(a, user.email, identity.access));
      const keys = [...new Set(members.map(teamKeyOf))];
      const ownKey = norm(identity.access?.officialEmail) || norm(user.email);
      return { ...base, members, teamKeys: keys.length ? keys : [ownKey], inboxKeys: [...new Set([...keys, ownKey, norm(user.email)])] };
    }
    // manager / Super Admin
    const keys = [...new Set(visible.map(teamKeyOf))];
    return { ...base, members: visible, teamKeys: keys, inboxKeys: [] };
  }

  /** The roster must be switched on for this person; returns the actor. */
  async function actorOrRefuse(req: Request): Promise<Actor> {
    const actor = (await resolveActor(req)) as Actor;
    const officialEmail = actor.agent?.officialEmail;
    if (!pilotAllows(actor.appConfig, { role: actor.role, agent: actor.agent, login: actor.login, officialEmail, members: actor.members })) {
      throw new RosterError(404, 'ROSTER_OFF', 'Rostering is not switched on.');
    }
    return actor;
  }

  const isStaff = (a: Actor) => a.role !== 'agent';

  // ------------------------------------------------------------------ small helpers

  const teamSizeOf = (actor: Actor, key: string, isTest: boolean) =>
    actor.everyone.filter((a) => teamKeyOf(a) === key && isTestAgent(a) === isTest).length;

  const nameOf = (actor: Actor) => {
    const m = new Map<string, string>();
    for (const a of actor.everyone) m.set(norm(a.officialEmail), a.name);
    return (email: string) => m.get(norm(email)) || email;
  };

  const ENTRY_COLS = `e.id::text AS id, e.agent_email, e.day::text AS day, e.kind, e.status, e.needs_approval, e.team_key, e.source, e.reason,
    e.over_limit, e.created_by, to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at, e.decided_by,
    to_char(e.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS decided_at, e.decision_note, e.is_test,
    (e.cancel_requested_at IS NOT NULL AND e.status = 'approved') AS cancel_requested, e.cancel_note`;

  /** A weekly off the agent holds, is asking for, or once had confirmed: any further booking that week is a change. */
  const COUNTS_AS_HAD = `(e.status IN ('pending','approved') OR e.source = 'swap' OR EXISTS (
    SELECT 1 FROM roster_audit a WHERE a.agent_email = e.agent_email AND a.entry_id = e.id
    AND (a.action = 'approve' OR (a.action = 'book' AND a.detail->>'status' = 'approved'))))`;

  const toEntry = (row: any, name: (e: string) => string): RosterEntryDTO => ({
    id: row.id,
    agentEmail: row.agent_email,
    agentName: name(row.agent_email),
    day: row.day,
    kind: row.kind,
    status: row.status,
    needsApproval: Boolean(row.needs_approval),
    cancelRequested: Boolean(row.cancel_requested),
    cancelNote: row.cancel_note ?? null,
    source: row.source,
    reason: row.reason,
    overLimit: Boolean(row.over_limit),
    createdBy: row.created_by,
    createdAt: row.created_at,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
  });

  async function getEntry(db: Queryable, id: string): Promise<any | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const rows = await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.id = $1::uuid`, [id]);
    return rows[0] ?? null;
  }

  async function getEntryByRequest(db: Queryable, requestId: string): Promise<any | null> {
    const rows = await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.request_id = $1`, [requestId]);
    return rows[0] ?? null;
  }

  const clean = (value: unknown, max: number, field: string): string | null => {
    if (value === undefined || value === null || value === '') return null;
    const s = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (s.length > max) throw new RosterError(400, 'BAD_REQUEST', `${field} can be at most ${max} characters.`);
    return s || null;
  };

  /** Expire pending entries whose day has started (nobody approved them in time); at most once a minute. */
  let lastExpiry = 0;
  async function expireOverdue(db: Queryable, nowMs: number): Promise<void> {
    if (nowMs - lastExpiry < 60000 && nowMs >= lastExpiry) return;
    lastExpiry = nowMs;
    const today = istDay(nowMs);
    await db.batch([
      { text: `UPDATE roster_entry SET status = 'expired', updated_at = now() WHERE status = 'pending' AND day <= $1::date`, params: [today] },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT agent_email, 'expired', 'Not approved in time', 'Your request for ' || day::text || ' was not approved before the day started.', id
               FROM roster_entry WHERE status = 'expired' AND updated_at = now()`,
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
               SELECT 'system', 'system', 'expire', id, agent_email, team_key, day, '{}'::jsonb
               FROM roster_entry WHERE status = 'expired' AND updated_at = now()`,
      },
      // A cancellation nobody decided before the day started: the day off stays
      { text: `UPDATE roster_entry SET cancel_requested_at = NULL, updated_at = now() WHERE status = 'approved' AND cancel_requested_at IS NOT NULL AND day <= $1::date`, params: [today] },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT agent_email, 'expired', 'Cancellation not approved in time', 'Your day off on ' || day::text || ' stays as it was.', id
               FROM roster_entry WHERE status = 'approved' AND updated_at = now() AND day <= $1::date`,
        params: [today],
      },
      // A swap request nobody finished before it lapsed
      { text: `UPDATE roster_swap SET status = 'expired', updated_at = now() WHERE status IN ('awaiting_partner','awaiting_tl') AND expires_at <= $1::timestamptz`, params: [new Date(nowMs).toISOString()] },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body)
               SELECT requester_email, 'swap_expired', 'Swap request expired', 'The swap of ' || requester_day::text || ' and ' || partner_day::text || ' was not finished in time.' FROM roster_swap WHERE status = 'expired' AND updated_at = now()`,
      },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body)
               SELECT partner_email, 'swap_expired', 'Swap request expired', 'The swap of ' || requester_day::text || ' and ' || partner_day::text || ' was not finished in time.' FROM roster_swap WHERE status = 'expired' AND updated_at = now()`,
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
               SELECT 'system', 'system', 'swap_expire', requester_entry, requester_email, team_key, requester_day, jsonb_build_object('swapId', id::text)
               FROM roster_swap WHERE status = 'expired' AND updated_at = now()`,
      },
    ]);
  }

  // ------------------------------------------------------------------ per-day information

  async function dayInfos(db: Queryable, actor: Actor, teamKey: string, isTest: boolean, from: string, to: string, teamSize: number, viewerRole: RosterRole, nowMs: number): Promise<RosterDayInfo[]> {
    const [limitRows, usedRows] = await Promise.all([
      db.query(`SELECT day::text AS day, max_inactive FROM roster_limit WHERE team_key = $1 AND (day IS NULL OR day BETWEEN $2::date AND $3::date)`, [teamKey, from, to]),
      db.query(
        `SELECT day::text AS day,
                count(*) FILTER (WHERE kind <> 'OH' AND (status = 'approved' OR (status = 'pending' AND extract(isodow FROM day) <= 5)))::int AS n,
                count(*) FILTER (WHERE status = 'pending')::int AS pending
         FROM roster_entry
         WHERE team_key = $1 AND is_test = $2::boolean AND status IN ('pending','approved') AND day BETWEEN $3::date AND $4::date GROUP BY day`,
        [teamKey, isTest, from, to]
      ),
    ]);
    const allDays = (limitRows.find((r) => r.day === null)?.max_inactive ?? null) as number | null;
    const byDay = new Map<string, number>(limitRows.filter((r) => r.day !== null).map((r) => [r.day, r.max_inactive]));
    const used = new Map<string, number>(usedRows.map((r) => [r.day, r.n]));
    const pendingBy = new Map<string, number>(usedRows.map((r) => [r.day, r.pending]));
    const out: RosterDayInfo[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const { limit, source } = effectiveLimit(d, byDay.has(d) ? (byDay.get(d) as number) : null, allDays, teamSize);
      const u = used.get(d) ?? 0;
      out.push({ day: d, weekend: isWeekend(d), limit, limitSource: source, used: u, pending: pendingBy.get(d) ?? 0, left: limit === null ? null : Math.max(0, limit - u), locked: !canChangeDay(d, viewerRole, nowMs), overBooked: limit !== null && u > limit });
    }
    return out;
  }

  async function unreadCount(db: Queryable, keys: string[]): Promise<number> {
    if (!keys.length) return 0;
    const rows = await db.query(`SELECT count(*)::int AS n FROM app_notification WHERE recipient = ANY($1::text[]) AND read_at IS NULL`, [keys]);
    return rows[0]?.n ?? 0;
  }

  /**
   * Attendance marks from staffed time (Breaks tab), from ATTENDANCE_FROM up to the last day with data: P, HD or A
   * by staffed time, UPL for a working day with no staffed time at all. A weekly off or planned leave (pending or
   * approved) keeps its own mark; when the agent worked it (4h 30m or more) and it is approved, it is listed in
   * workedOff for the TL. No marks before an agent's first staffed day (a new joiner is not "on leave" before joining).
   */
  async function attendanceFor(db: Queryable, agents: AgentRecord[], from: string, to: string): Promise<{ marks: RosterAttendanceDay[]; workedOff: RosterWorkedOff[] }> {
    const empty = { marks: [], workedOff: [] };
    if (!ctx.loadBreakDays || !agents.length) return empty;
    const start = from > ATTENDANCE_FROM ? from : ATTENDANCE_FROM;
    const today = istDay(clock());
    const yesterday = addDays(today, -1);
    // Worked-out marks stop at yesterday; a staff correction may also be for today
    const end = to < yesterday ? to : yesterday;
    const fixEnd = to < today ? to : today;
    if (start > fixEnd) return empty;
    // From ATTENDANCE_FROM, so each agent's first staffed day is known even when the range starts later
    const { rows, covered } = await ctx.loadBreakDays(ATTENDANCE_FROM, end);
    const emails = agents.map((a) => norm(a.officialEmail));
    const want = new Set(emails);
    const staffed = new Map<string, number>();
    const firstSeen = new Map<string, string>();
    for (const r of rows) {
      if (!want.has(r.agentEmail)) continue;
      staffed.set(`${r.agentEmail}|${r.date}`, r.staffed);
      if (r.staffed > 0 && (!firstSeen.has(r.agentEmail) || r.date < firstSeen.get(r.agentEmail)!)) firstSeen.set(r.agentEmail, r.date);
    }
    const offRows = await db.query(
      `SELECT e.id::text AS id, e.agent_email, e.day::text AS day, e.kind, e.status FROM roster_entry e WHERE e.agent_email = ANY($1::text[]) AND e.status IN ('pending','approved') AND e.day BETWEEN $2::date AND $3::date`,
      [emails, start, fixEnd]
    );
    const fixRows = (await attendanceFixReady(db))
      ? await db.query(`SELECT agent_email, day::text AS day, mark, reason, set_by FROM roster_attendance_override WHERE agent_email = ANY($1::text[]) AND day BETWEEN $2::date AND $3::date`, [emails, start, fixEnd])
      : [];
    const fixes = new Map(fixRows.map((r) => [`${r.agent_email}|${r.day}`, r]));
    const off = new Map(offRows.map((r) => [`${r.agent_email}|${r.day}`, r]));
    const nameBy = new Map(agents.map((a) => [norm(a.officialEmail), a.name]));
    const marks: RosterAttendanceDay[] = [];
    const workedOff: RosterWorkedOff[] = [];
    for (const span of covered) {
      const f = span.from > start ? span.from : start;
      const t = span.to < end ? span.to : end;
      for (let d = f; d <= t; d = addDays(d, 1)) {
        for (const email of emails) {
          const first = firstSeen.get(email);
          if (!first || d < first) continue;
          const sec = staffed.get(`${email}|${d}`) ?? 0;
          const o = off.get(`${email}|${d}`);
          if (o) {
            if (o.status === 'approved' && sec >= HALF_DAY_FROM_SEC) workedOff.push({ agentEmail: email, agentName: nameBy.get(email) || email, day: d, kind: o.kind, entryId: o.id, staffed: sec });
            continue;
          }
          const computed: AttendanceMark = sec > 0 ? attendanceMark(sec) : 'UPL';
          const fix = fixes.get(`${email}|${d}`);
          fixes.delete(`${email}|${d}`);
          marks.push(fix ? { agentEmail: email, day: d, mark: fix.mark, staffed: sec, corrected: { computed, by: fix.set_by, reason: fix.reason } } : { agentEmail: email, day: d, mark: computed, staffed: sec });
        }
      }
    }
    // Corrections on days without worked-out marks (no data yet, or before the first staffed day); a day off wins
    for (const fix of fixes.values()) {
      if (off.has(`${fix.agent_email}|${fix.day}`)) continue;
      marks.push({ agentEmail: fix.agent_email, day: fix.day, mark: fix.mark, staffed: staffed.get(`${fix.agent_email}|${fix.day}`) ?? 0, corrected: { computed: null, by: fix.set_by, reason: fix.reason } });
    }
    marks.sort((a, b) => a.day.localeCompare(b.day) || a.agentEmail.localeCompare(b.agentEmail));
    return { marks, workedOff: workedOff.sort((a, b) => a.day.localeCompare(b.day) || a.agentName.localeCompare(b.agentName)) };
  }

  /**
   * Weekly off and planned leave allowances of these agents for every block that overlaps from..to (pending and
   * approved days count, whoever booked them).
   */
  async function allowancesFor(db: Queryable, emails: string[], from: string, to: string): Promise<Map<string, AllowanceDTO[]>> {
    const blocks = [...allowanceBlocks('WO', from, to), ...allowanceBlocks('PL', from, to), ...allowanceBlocks('OH', from, to)];
    const out = new Map<string, AllowanceDTO[]>();
    if (!blocks.length || !emails.length) return out;
    const lo = blocks.reduce((m, b) => (b.from < m ? b.from : m), blocks[0].from);
    const hi = blocks.reduce((m, b) => (b.to > m ? b.to : m), blocks[0].to);
    const rows = await db.query(
      `SELECT agent_email, kind, day::text AS day FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status IN ('pending','approved') AND day BETWEEN $2::date AND $3::date`,
      [emails, lo, hi]
    );
    for (const e of emails) {
      out.set(e, blocks.map((b) => ({ ...b, used: rows.filter((r) => r.agent_email === e && r.kind === b.kind && r.day >= b.from && r.day <= b.to).length })));
    }
    return out;
  }

  /** The listed optional holidays from the start of the year of `day`, in date order. */
  const holidaysFrom = (appConfig: AppConfig, day: string) =>
    (appConfig.optionalHolidays || []).filter((h) => h.date >= `${day.slice(0, 4)}-01-01`).sort((a, b) => a.date.localeCompare(b.date));

  /** Attendance corrections work once migration 016 has run. */
  async function attendanceFixReady(db: Queryable): Promise<boolean> {
    const rows = await db.query(`SELECT to_regclass('roster_attendance_override') IS NOT NULL AS ok`);
    return Boolean(rows[0]?.ok);
  }

  /** Agents whose entries this person may see/act on. */
  const inScope = (actor: Actor, agentEmail: string, teamKey?: string) => {
    if (actor.role === 'manager' || actor.role === 'superAdmin') return true;
    if (actor.role === 'agent') return norm(actor.agent?.officialEmail) === norm(agentEmail);
    return actor.members.some((m) => norm(m.officialEmail) === norm(agentEmail)) || (teamKey ? actor.teamKeys.includes(teamKey) : false);
  };

  // ------------------------------------------------------------------ status (the Roster tab is shown or not)

  api.get(
    '/api/roster/status',
    route(async (req, res) => {
      const actor = await resolveActor(req, { requireEnabled: false });
      const body: RosterStatusResponse = { enabled: false };
      if (!actor) return res.json(body);
      const allowed = pilotAllows(actor.appConfig, { role: actor.role, agent: actor.agent, login: actor.login, officialEmail: actor.agent?.officialEmail, members: actor.members });
      if (!allowed) return res.json(body);
      const db = getRosterDb();
      if (!db) return res.json({ enabled: true, unavailable: true, role: actor.role } as RosterStatusResponse);
      // The badge on the tab: an agent's unread notifications; a TL's or manager's requests waiting for a decision
      let badge = 0;
      try {
        if (isStaff(actor)) {
          if (actor.teamKeys.length) {
            const p = await db.query(`SELECT count(*)::int AS n FROM roster_entry WHERE (status = 'pending' OR (status = 'approved' AND cancel_requested_at IS NOT NULL)) AND team_key = ANY($1::text[]) AND day > $2::date`, [actor.teamKeys, istDay(clock())]);
            badge = p[0]?.n ?? 0;
            const sw = await db.query(`SELECT count(*)::int AS n FROM roster_swap WHERE status = 'awaiting_tl' AND team_key = ANY($1::text[])`, [actor.teamKeys]);
            badge += sw[0]?.n ?? 0;
          }
        } else {
          badge = await unreadCount(db, actor.inboxKeys);
        }
      } catch (_err) {
        badge = 0;
      }
      return res.json({ enabled: true, role: actor.role, badge } as RosterStatusResponse);
    })
  );

  // ------------------------------------------------------------------ an agent's own roster

  api.get(
    '/api/roster/me',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);

      // Staff may open one agent (read-only); an agent always gets their own
      let agent = actor.agent;
      if (isStaff(actor)) {
        const wanted = norm(String(req.query.agent ?? ''));
        agent = actor.members.find((m) => norm(m.officialEmail) === wanted);
        if (!agent) throw new RosterError(404, 'NOT_FOUND', 'Agent not found.');
      }
      if (!agent) throw new RosterError(403, 'FORBIDDEN', 'No agent record.');

      const today = istDay(nowMs);
      const from = weekStart(historyStart(today));
      const woLast = lastBookableDay('WO', today);
      const plLast = lastBookableDay('PL', today);
      const key = teamKeyOf(agent);
      const test = isTestAgent(agent);
      const viewerRole: RosterRole = isStaff(actor) ? actor.role : 'agent';
      const name = nameOf(actor);

      const [entryRows, days, unread, hadRows] = await Promise.all([
        db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.agent_email = $1 AND e.day BETWEEN $2::date AND $3::date ORDER BY e.day, e.created_at`, [norm(agent.officialEmail), from, plLast]),
        dayInfos(db, actor, key, test, from, plLast, teamSizeOf(actor, key, test), viewerRole, nowMs),
        unreadCount(db, actor.inboxKeys),
        db.query(`SELECT e.day::text AS day FROM roster_entry e WHERE e.agent_email = $1::text AND e.kind = 'WO' AND e.day BETWEEN $2::date AND $3::date AND ${COUNTS_AS_HAD}`, [norm(agent.officialEmail), weekStart(from), weekEnd(woLast)]),
      ]);
      const entries = entryRows.map((r) => toEntry(r, name));
      // Only the agent's own shifts, never a colleague's
      const shifts =
        hasShifts(agent.agentType) && (await shiftsReady(db))
          ? (await db.query(`SELECT day::text AS day, start_time FROM roster_shift WHERE agent_email = $1::text AND day BETWEEN $2::date AND $3::date ORDER BY day`, [norm(agent.officialEmail), from, plLast])).map((r) => ({ day: r.day, start: r.start_time }))
          : undefined;
      // Only the agent's own marks
      const attendance = (await attendanceFor(db, [agent], from, plLast)).marks;
      const allowances = (await allowancesFor(db, [norm(agent.officialEmail)], today, plLast)).get(norm(agent.officialEmail));
      const weeks: RosterMeResponse['weeks'] = [];
      for (let w = from; w <= woLast; w = addDays(w, 7)) {
        weeks.push({ weekStart: w, woCount: entries.filter((e) => e.kind === 'WO' && (e.status === 'pending' || e.status === 'approved') && e.day >= w && e.day <= weekEnd(w)).length, hadWo: hadRows.some((r) => r.day >= w && r.day <= weekEnd(w)) });
      }
      const body: RosterMeResponse = {
        swapByCode: await totpReady(db),
        today,
        firstDay: firstChangeableDay(viewerRole, nowMs),
        woLastDay: woLast,
        plLastDay: plLast,
        agentName: agent.name,
        agentEmail: norm(agent.officialEmail),
        teamSize: teamSizeOf(actor, key, test),
        entries,
        days,
        weeks,
        unread,
        shifts,
        attendance: attendance.length ? attendance : undefined,
        allowances,
        holidays: holidaysFrom(actor.appConfig, today),
      };
      return res.json(body);
    })
  );

  // ------------------------------------------------------------------ booking

  api.post(
    '/api/roster/entries',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      const body = req.body || {};
      const kind = body.kind as RosterKind;
      const day = String(body.day ?? '');
      if (!isRosterKind(kind)) throw new RosterError(400, 'BAD_REQUEST', 'kind must be WO, PL or OH.');
      if (!isDay(day)) throw new RosterError(400, 'BAD_REQUEST', 'Pick a valid date.');
      const requestId = String(body.requestId ?? '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new RosterError(400, 'BAD_REQUEST', 'requestId is required (8 to 64 letters, digits, - or _).');
      const reason = clean(body.reason, 300, 'The note');

      // Whose roster: an agent books for themselves; staff for an agent in their scope
      let target = actor.agent;
      if (isStaff(actor)) {
        const wanted = norm(String(body.agentEmail ?? ''));
        target = actor.members.find((m) => norm(m.officialEmail) === wanted);
        if (!target) throw new RosterError(404, 'NOT_FOUND', 'Agent not found.');
        if ((actor.role === 'manager' || actor.role === 'superAdmin') && !reason) throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are changing this on the agent\'s behalf.');
      }
      if (!target) throw new RosterError(403, 'FORBIDDEN', 'No agent record.');

      // Staff correcting a past day (from 25 Nov): no window, no limit, a reason is needed
      const correction = isStaff(actor) && isStaffCorrectionDay(day, actor.role, nowMs);
      if (correction && !reason) throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are correcting a past day.');
      const problem = correction ? null : dayProblem(kind, day, actor.role, nowMs);
      if (problem) throw new RosterError(409, 'WINDOW', problem);
      // An optional holiday only on a day the Super Admin listed
      if (kind === 'OH' && !(actor.appConfig.optionalHolidays || []).some((h) => h.date === day)) {
        throw new RosterError(409, 'NOT_HOLIDAY', `${dayLabel(day)} is not one of the optional holidays. Pick a listed holiday.`);
      }

      const email = norm(target.officialEmail);
      const key = teamKeyOf(target);
      const test = isTestAgent(target);
      const weekend = isWeekend(day);
      const override = isStaff(actor) && body.override === true;
      if (override && !reason) throw new RosterError(400, 'NOTE_REQUIRED', 'Give a reason for going over the limit.');
      const forceApproved = isStaff(actor);
      // Agents: weekdays are checked against the limit when they ask; the TL decides weekends. Staff: checked unless overriding.
      // Optional holidays do not use the team's daily places (owner, 11 Dec)
      const enforce = kind === 'OH' || correction ? false : forceApproved ? !override : !weekend;
      const defaultCap = weekend ? null : defaultWeekdayLimit(teamSizeOf(actor, key, test));
      const source = actor.role === 'agent' ? 'self' : actor.role === 'tl' ? 'tl' : 'manager';
      // Allowance: an agent's own booking must fit in the block's 13 WOs / 4 PLs; the TL or a manager may go over
      const block = allowanceBlock(kind, day);
      // Optional holidays: 4 a calendar year is a hard cap, for staff too
      const allowLimit = block && (actor.role === 'agent' || kind === 'OH') ? block.limit : null;

      const stmts: Stmt[] = [
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:agentweek:${email}:${weekStart(day)}`] },
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${key}:${day}`] },
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:allowance:${email}:${kind}`] },
        {
          text: `WITH cap AS (
                   SELECT COALESCE(
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $6::text AND day = $2::date),
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $6::text AND day IS NULL),
                     $14::int) AS n),
                 used AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE team_key = $6::text AND day = $2::date AND is_test = $11::boolean AND kind <> 'OH'
                     AND (status = 'approved' OR (status = 'pending' AND extract(isodow FROM day) <= 5))),
                 week AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE agent_email = $1::text AND kind = 'WO' AND status IN ('pending','approved') AND day BETWEEN $12::date AND $13::date),
                 had AS (
                   SELECT count(*)::int AS n FROM roster_entry e
                   WHERE e.agent_email = $1::text AND e.kind = 'WO' AND e.day BETWEEN $12::date AND $13::date AND ${COUNTS_AS_HAD}),
                 allow AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE agent_email = $1::text AND kind = $3::text AND status IN ('pending','approved') AND day BETWEEN $19::date AND $20::date),
                 ins AS (
                   INSERT INTO roster_entry (agent_email, day, kind, status, needs_approval, team_key, agent_type, location, source, reason,
                                             over_limit, created_by, request_id, is_test, decided_by, decided_at)
                   SELECT $1::text, $2::date, $3::text,
                          CASE WHEN NOT $16::boolean AND ($3::text IN ('PL','OH') OR extract(isodow FROM $2::date) > 5 OR (SELECT n FROM had) >= 1) THEN 'pending' ELSE 'approved' END,
                          (NOT $16::boolean AND ($3::text IN ('PL','OH') OR extract(isodow FROM $2::date) > 5 OR (SELECT n FROM had) >= 1)),
                          $6::text, $7::text, $8::text, $4::text, $9::text,
                          ($3::text <> 'OH' AND (SELECT n FROM cap) IS NOT NULL AND (SELECT n FROM used) >= (SELECT n FROM cap)),
                          $5::text, $10::text, $11::boolean,
                          CASE WHEN $16::boolean THEN $5::text END, CASE WHEN $16::boolean THEN now() END
                   WHERE (NOT $15::boolean OR (SELECT n FROM cap) IS NULL OR (SELECT n FROM used) < (SELECT n FROM cap))
                     AND ($17::int IS NULL OR $3::text <> 'WO' OR (SELECT n FROM week) < $17::int)
                     AND ($18::int IS NULL OR (SELECT n FROM allow) < $18::int)
                   ON CONFLICT DO NOTHING
                   RETURNING id)
                 SELECT (SELECT n FROM cap) AS cap, (SELECT n FROM used) AS used, (SELECT n FROM had) AS had_wo, (SELECT n FROM allow) AS allow_used, (SELECT count(*)::int FROM ins) AS inserted`,
          params: [email, day, kind, source, actor.login, key, target.agentType, norm(target.location) ? target.location : '', reason, requestId, test, weekStart(day), weekEnd(day), defaultCap, enforce, forceApproved, null, allowLimit, block?.from ?? null, block?.to ?? null],
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                 SELECT $2::text, $3::text, 'book', id, agent_email, team_key, day,
                        jsonb_build_object('kind', kind, 'status', status, 'source', source, 'overLimit', over_limit), $4::text
                 FROM roster_entry WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, actor.login, actor.role, reason],
        },
      ];

      const outcome = bookingOutcome(kind, day, 0);
      const who = target.name;
      // Notifications (in the same transaction): the TL is told of new bookings; the agent of what staff did for them.
      // A request that waits also says why: planned leave, a weekend, or other weekly offs already in that week.
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT $2::text, CASE WHEN e.status = 'pending' THEN 'approval_needed' ELSE 'booked' END,
                      CASE WHEN e.status = 'pending' THEN $3::text ELSE $4::text END,
                      $5::text || ' on ' || $6::text || CASE WHEN e.over_limit THEN ' (over the limit)' ELSE '' END ||
                      CASE WHEN e.status = 'pending' THEN '. Needs approval: ' || COALESCE(NULLIF(concat_ws('; ',
                        CASE WHEN e.kind = 'PL' THEN 'planned leave' END,
                        CASE WHEN e.kind = 'WO' AND $7::boolean THEN 'weekend day off' END,
                        CASE WHEN e.kind = 'WO' AND other.n > 0 THEN
                          'already has ' || other.n::text || CASE WHEN other.n = 1 THEN ' weekly off' ELSE ' weekly offs' END || ' that week (' || other.days || ')' END
                      ), ''), 'a change to the weekly off for that week') ELSE '' END,
                      e.id
               FROM roster_entry e
               CROSS JOIN LATERAL (
                 SELECT count(*)::int AS n,
                        string_agg(to_char(o.day, 'Dy FMDD Mon') || CASE WHEN o.status = 'pending' THEN ', not yet approved' ELSE '' END, '; ' ORDER BY o.day) AS days
                 FROM roster_entry o
                 WHERE o.agent_email = e.agent_email AND o.id <> e.id AND o.kind = 'WO' AND o.status IN ('pending','approved')
                   AND o.day BETWEEN $8::date AND $9::date) other
               WHERE e.request_id = $1::text AND e.created_at = now() AND e.source = 'self'`,
        params: [requestId, key, `${who} needs your approval`, `${who} booked a day off`, KIND_LABEL[kind], dayLabel(day), weekend, weekStart(day), weekEnd(day)],
      });
      if (isStaff(actor)) {
        stmts.push({
          text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
                 SELECT agent_email, 'set_by_staff', $2::text, $3::text, id FROM roster_entry WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, 'Your roster was updated', `${actor.name} set ${kindWithArticle(kind)} for you on ${dayLabel(day)}.`],
        });
      }

      const results = await db.batch(stmts);
      const info = results[3][0] || {};
      const row = await getEntryByRequest(db, requestId);
      const name = nameOf(actor);
      if (info.inserted === 1 && row) {
        return res.json({ entry: toEntry(row, name), message: forceApproved ? 'Saved.' : bookingOutcome(kind, day, info.had_wo ?? 0).why });
      }
      // Not inserted: a retry of the same request, or a rule stopped it
      if (row) {
        if (norm(row.agent_email) === email) return res.json({ entry: toEntry(row, name), replayed: true });
        throw new RosterError(409, 'REQUEST_REUSED', 'That request id was already used.');
      }
      const active = await db.query(`SELECT kind FROM roster_entry WHERE agent_email = $1 AND day = $2::date AND status IN ('pending','approved')`, [email, day]);
      if (active.length) throw new RosterError(409, 'ALREADY_BOOKED', `${isStaff(actor) ? who + ' already has' : 'You already have'} ${kindWithArticle(active[0].kind)} on ${dayLabel(day)}.`);
      if (allowLimit !== null && block && (info.allow_used ?? 0) >= allowLimit) {
        if (kind === 'OH') {
          throw new RosterError(409, 'ALLOWANCE', `${isStaff(actor) ? `${who} has` : 'You have'} already used all ${allowLimit} optional holidays for ${block.label}.`);
        }
        throw new RosterError(409, 'ALLOWANCE', `You have used all ${allowLimit} ${kindPlural(kind)} for ${block.label}. Ask your TL if you need another.`);
      }
      if (enforce && info.cap !== null && info.cap !== undefined && info.used >= info.cap) {
        throw new RosterError(409, 'LIMIT_REACHED', `The team's limit for ${dayLabel(day)} is ${info.cap} and ${info.used} are already off. Pick another day, or ask your TL.`);
      }
      void outcome;
      throw new RosterError(409, 'NOT_ALLOWED', 'That could not be saved.');
    })
  );

  // ------------------------------------------------------------------ cancel, decide, revoke

  /** One status change on an entry, with its audit row and a notification, in one transaction. */
  async function changeStatus(
    db: Queryable,
    entry: any,
    actor: Actor,
    to: 'cancelled' | 'rejected' | 'revoked',
    from: string[],
    note: string | null,
    notify: { recipient: string; kind: string; title: string; body: string } | null,
    onlyIfCancelAsked = false
  ): Promise<boolean> {
    const stmts: Stmt[] = [
      { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${entry.team_key}:${entry.day}`] },
      {
        text: `UPDATE roster_entry SET status = $2::text, decided_by = $3::text, decided_at = now(), decision_note = $4::text, updated_at = now()
               WHERE id = $1::uuid AND status = ANY($5::text[])${onlyIfCancelAsked ? ' AND cancel_requested_at IS NOT NULL' : ''} RETURNING id::text AS id`,
        params: [entry.id, to, actor.login, note, from],
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, $4::text, id, agent_email, team_key, day, jsonb_build_object('from', $5::text, 'kind', kind), $6::text
               FROM roster_entry WHERE id = $1::uuid AND status = $7::text AND updated_at = now()`,
        params: [entry.id, actor.login, actor.role, to === 'cancelled' ? 'cancel' : to === 'rejected' ? 'reject' : 'revoke', entry.status, note, to],
      },
    ];
    if (notify) {
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT $2::text, $3::text, $4::text, $5::text, id FROM roster_entry WHERE id = $1::uuid AND status = $6::text AND updated_at = now()`,
        params: [entry.id, notify.recipient, notify.kind, notify.title, notify.body, to],
      });
    }
    if (to === 'cancelled' || to === 'revoked') {
      // A weekly off that is part of an open swap request: the swap cannot go ahead, so it is cancelled too
      const reason = 'A weekly off in this swap was withdrawn.';
      stmts.push({
        text: `UPDATE roster_swap SET status = 'cancelled', fail_reason = $2::text, updated_at = now()
               WHERE status IN ('awaiting_partner','awaiting_tl') AND (requester_entry = $1::uuid OR partner_entry = $1::uuid)
                 AND EXISTS (SELECT 1 FROM roster_entry WHERE id = $1::uuid AND status IN ('cancelled','revoked') AND updated_at = now())`,
        params: [entry.id, reason],
      });
      for (const col of ['requester_email', 'partner_email']) {
        stmts.push({
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT ${col}, 'swap_cancelled', 'Swap cancelled', 'A weekly off in your swap (' || requester_day::text || ' and ' || partner_day::text || ') was withdrawn, so the swap was cancelled.'
                 FROM roster_swap WHERE status = 'cancelled' AND fail_reason = $1::text AND updated_at = now()`,
          params: [reason],
        });
      }
    }
    const results = await db.batch(stmts);
    return results[1].length === 1;
  }

  async function askToCancel(db: Queryable, entry: any, actor: Actor, note: string | null, who: string): Promise<void> {
    const what = KIND_LABEL[entry.kind as RosterKind].toLowerCase();
    const asked = `status = 'approved' AND cancel_requested_at IS NOT NULL AND updated_at = now()`;
    await db.batch([
      { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${entry.team_key}:${entry.day}`] },
      { text: `UPDATE roster_entry SET cancel_requested_at = now(), cancel_note = $2::text, updated_at = now() WHERE id = $1::uuid AND status = 'approved' AND cancel_requested_at IS NULL`, params: [entry.id, note] },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, 'cancel_request', id, agent_email, team_key, day, jsonb_build_object('kind', kind), $4::text
               FROM roster_entry WHERE id = $1::uuid AND ${asked}`,
        params: [entry.id, actor.login, actor.role, note],
      },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT team_key, 'approval_needed', $2::text, $3::text, id FROM roster_entry WHERE id = $1::uuid AND ${asked}`,
        params: [entry.id, `${who} wants to cancel a ${what}`, `${dayLabel(entry.day)}. Needs approval: cancelling a confirmed ${what}.`],
      },
    ]);
  }

  /** The agent changes their mind: the day off stays and nothing waits for the TL. */
  api.post(
    '/api/roster/entries/:id/cancel-withdraw',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, 'NOT_FOUND', 'Entry not found.');
      if (actor.role !== 'agent') throw new RosterError(403, 'FORBIDDEN', 'Only the agent can withdraw their request.');
      const results = await db.batch([
        { text: `UPDATE roster_entry SET cancel_requested_at = NULL, updated_at = now() WHERE id = $1::uuid AND status = 'approved' AND cancel_requested_at IS NOT NULL RETURNING id::text AS id`, params: [entry.id] },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
                 SELECT $2::text, 'agent', 'cancel_withdraw', id, agent_email, team_key, day, '{}'::jsonb FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
          params: [entry.id, actor.login],
        },
      ]);
      if (results[0].length !== 1) throw new RosterError(409, 'STATE', 'There is no cancellation waiting for this day.');
      return res.json({ entry: toEntry((await getEntry(db, entry.id))!, nameOf(actor)) });
    })
  );

  api.post(
    '/api/roster/entries/:id/cancel-decision',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can approve or reject.');
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, 'NOT_FOUND', 'Entry not found.');
      if (!entry.cancel_requested) throw new RosterError(409, 'STATE', 'There is no cancellation waiting for this day.');
      if (!canChangeDay(entry.day, actor.role, nowMs)) throw new RosterError(409, 'CUTOFF', `${dayLabel(entry.day)} has started, so this can no longer be decided.`);
      const decision = String(req.body?.decision ?? '');
      const note = clean(req.body?.note, 300, 'The note');
      const label = KIND_LABEL[entry.kind as RosterKind].toLowerCase();

      if (decision === 'approve') {
        const changed = await changeStatus(db, entry, actor, 'cancelled', ['approved'], note, {
          recipient: entry.agent_email, kind: 'approved', title: 'Cancellation approved', body: `Your ${label} on ${dayLabel(entry.day)} is cancelled.`,
        }, true);
        if (!changed) throw new RosterError(409, 'STATE', 'This request changed. Reload and try again.');
      } else if (decision === 'reject') {
        if (!note) throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are rejecting this.');
        const results = await db.batch([
          { text: `UPDATE roster_entry SET cancel_requested_at = NULL, decided_by = $2::text, decided_at = now(), decision_note = $3::text, updated_at = now() WHERE id = $1::uuid AND status = 'approved' AND cancel_requested_at IS NOT NULL RETURNING id::text AS id`, params: [entry.id, actor.login, note] },
          {
            text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                   SELECT $2::text, $3::text, 'cancel_reject', id, agent_email, team_key, day, '{}'::jsonb, $4::text FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
            params: [entry.id, actor.login, actor.role, note],
          },
          {
            text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
                   SELECT agent_email, 'rejected', 'Cancellation not approved', $2::text, id FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
            params: [entry.id, `Your ${label} on ${dayLabel(entry.day)} stays: ${note}`],
          },
        ]);
        if (results[0].length !== 1) throw new RosterError(409, 'STATE', 'This request changed. Reload and try again.');
      } else {
        throw new RosterError(400, 'BAD_REQUEST', 'decision must be approve or reject.');
      }
      return res.json({ entry: toEntry((await getEntry(db, entry.id))!, nameOf(actor)) });
    })
  );

  api.post(
    '/api/roster/entries/:id/cancel',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, 'NOT_FOUND', 'Entry not found.');
      if (entry.status !== 'pending' && entry.status !== 'approved') throw new RosterError(409, 'STATE', 'This entry is no longer active.');
      if (!canChangeDay(entry.day, actor.role, nowMs)) throw new RosterError(409, 'CUTOFF', `Changes for ${dayLabel(entry.day)} have closed. Ask your TL.`);
      const note = clean(req.body?.note, 300, 'The note');
      if (actor.role === 'agent') {
        const inSwap = await db.query(`SELECT 1 FROM roster_swap WHERE status IN ('awaiting_partner','awaiting_tl') AND (requester_entry = $1::uuid OR partner_entry = $1::uuid)`, [entry.id]);
        if (inSwap.length) throw new RosterError(409, 'SWAP_OPEN', 'This day is part of a swap request. Cancel the swap request first.');
      } else if ((actor.role === 'manager' || actor.role === 'superAdmin') && !note) {
        throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are cancelling this for the agent.');
      }
      const name = nameOf(actor);
      // An agent cannot drop a confirmed day on their own: it stays until the TL approves. A request still waiting is simply withdrawn.
      if (actor.role === 'agent' && entry.status === 'approved') {
        if (!entry.cancel_requested) await askToCancel(db, entry, actor, note, name(entry.agent_email));
        const fresh = (await getEntry(db, entry.id))!;
        if (!fresh.cancel_requested) throw new RosterError(409, 'STATE', 'This entry changed. Reload and try again.');
        return res.json({ entry: toEntry(fresh, name), message: 'Sent to your TL. The day stays off until they approve the cancellation.' });
      }
      const notify =
        actor.role === 'agent'
          ? null
          : { recipient: entry.agent_email, kind: 'cancelled_by_staff', title: 'Your roster was updated', body: `${actor.name} cancelled your ${KIND_LABEL[entry.kind as RosterKind].toLowerCase()} on ${dayLabel(entry.day)}.` };
      const changed = await changeStatus(db, entry, actor, 'cancelled', ['pending', 'approved'], note, notify);
      if (!changed) throw new RosterError(409, 'STATE', 'This entry changed. Reload and try again.');
      return res.json({ entry: toEntry((await getEntry(db, entry.id))!, name) });
    })
  );

  api.post(
    '/api/roster/entries/:id/decision',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can approve or reject.');
      const db = needDb();
      const nowMs = clock();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, 'NOT_FOUND', 'Entry not found.');
      if (entry.status !== 'pending') throw new RosterError(409, 'STATE', 'This request has already been decided.');
      if (!canChangeDay(entry.day, actor.role, nowMs)) throw new RosterError(409, 'CUTOFF', `${dayLabel(entry.day)} has started, so this can no longer be decided.`);
      const decision = String(req.body?.decision ?? '');
      const note = clean(req.body?.note, 300, 'The note');
      const name = nameOf(actor);
      const label = KIND_LABEL[entry.kind as RosterKind].toLowerCase();

      if (decision === 'reject') {
        if (!note) throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are rejecting this.');
        const changed = await changeStatus(db, entry, actor, 'rejected', ['pending'], note, {
          recipient: entry.agent_email, kind: 'rejected', title: 'Request not approved', body: `Your ${label} on ${dayLabel(entry.day)} was not approved: ${note}`,
        });
        if (!changed) throw new RosterError(409, 'STATE', 'This request has already been decided.');
        return res.json({ entry: toEntry((await getEntry(db, entry.id))!, name) });
      }
      if (decision !== 'approve') throw new RosterError(400, 'BAD_REQUEST', 'decision must be approve or reject.');

      const override = req.body?.override === true;
      if (override && !note) throw new RosterError(400, 'NOTE_REQUIRED', 'Give a reason for approving over the limit.');
      const target = actor.everyone.find((a) => norm(a.officialEmail) === norm(entry.agent_email));
      const size = target ? teamSizeOf(actor, entry.team_key, Boolean(entry.is_test)) : 0;
      const defaultCap = isWeekend(entry.day) ? null : defaultWeekdayLimit(size);
      const results = await db.batch([
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${entry.team_key}:${entry.day}`] },
        {
          text: `WITH cap AS (
                   SELECT COALESCE(
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $2::text AND day = $3::date),
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $2::text AND day IS NULL),
                     $4::int) AS n),
                 used AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE team_key = $2::text AND day = $3::date AND is_test = $5::boolean AND id <> $1::uuid AND kind <> 'OH'
                     AND (status = 'approved' OR (status = 'pending' AND extract(isodow FROM day) <= 5))),
                 upd AS (
                   UPDATE roster_entry SET status = 'approved', decided_by = $6::text, decided_at = now(), decision_note = $7::text,
                          over_limit = over_limit OR (kind <> 'OH' AND $8::boolean AND (SELECT n FROM cap) IS NOT NULL AND (SELECT n FROM used) >= (SELECT n FROM cap)),
                          updated_at = now()
                   WHERE id = $1::uuid AND status = 'pending'
                     AND ($8::boolean OR kind = 'OH' OR (SELECT n FROM cap) IS NULL OR (SELECT n FROM used) < (SELECT n FROM cap))
                   RETURNING id)
                 SELECT (SELECT n FROM cap) AS cap, (SELECT n FROM used) AS used, (SELECT count(*)::int FROM upd) AS changed`,
          params: [entry.id, entry.team_key, entry.day, defaultCap, Boolean(entry.is_test), actor.login, note, override],
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                 SELECT $2::text, $3::text, 'approve', id, agent_email, team_key, day, jsonb_build_object('kind', kind, 'overLimit', over_limit), $4::text
                 FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
          params: [entry.id, actor.login, actor.role, note],
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
                 SELECT agent_email, 'approved', 'Request approved', $2::text, id FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
          params: [entry.id, `Your ${label} on ${dayLabel(entry.day)} was approved.`],
        },
      ]);
      const info = results[1][0] || {};
      if (info.changed !== 1) {
        const fresh = await getEntry(db, entry.id);
        if (fresh && fresh.status !== 'pending') throw new RosterError(409, 'STATE', 'This request has already been decided.');
        throw new RosterError(409, 'LIMIT_REACHED', `Approving this would put ${(info.used ?? 0) + 1} off against a limit of ${info.cap} on ${dayLabel(entry.day)}. Approve over the limit with a reason, or reject.`);
      }
      return res.json({ entry: toEntry((await getEntry(db, entry.id))!, name) });
    })
  );

  api.post(
    '/api/roster/entries/:id/revoke',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can revoke.');
      const db = needDb();
      const nowMs = clock();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, 'NOT_FOUND', 'Entry not found.');
      if (entry.status !== 'approved') throw new RosterError(409, 'STATE', 'Only an approved entry can be revoked.');
      if (!canChangeDay(entry.day, actor.role, nowMs) && !isStaffCorrectionDay(entry.day, actor.role, nowMs)) {
        throw new RosterError(409, 'CUTOFF', `${dayLabel(entry.day)} has started, so this can no longer be changed.`);
      }
      const note = clean(req.body?.note, 300, 'The note');
      if (!note) throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are revoking this.');
      const label = KIND_LABEL[entry.kind as RosterKind].toLowerCase();
      const changed = await changeStatus(db, entry, actor, 'revoked', ['approved'], note, {
        recipient: entry.agent_email, kind: 'revoked', title: 'Day off withdrawn', body: `Your ${label} on ${dayLabel(entry.day)} was withdrawn: ${note}`,
      });
      if (!changed) throw new RosterError(409, 'STATE', 'This entry changed. Reload and try again.');
      return res.json({ entry: toEntry((await getEntry(db, entry.id))!, nameOf(actor)) });
    })
  );

  /**
   * Corrects a past day's attendance mark (P, HD, A, UPL), or with mark null goes back to the mark from staffed time.
   * Staff only, from 25 Nov up to the day before they could change the day the normal way, with a reason. A day
   * with a weekly off or planned leave is changed through that entry instead. The agent is told.
   */
  api.put(
    '/api/roster/attendance',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can correct attendance.');
      const db = needDb();
      if (!(await attendanceFixReady(db))) throw new RosterError(503, 'ATTENDANCE_FIX_OFF', 'Attendance corrections are not set up yet (the database update has not run).');
      const nowMs = clock();
      const email = norm(req.body?.agentEmail);
      const day = String(req.body?.day ?? '');
      const mark = req.body?.mark ?? null;
      const agent = actor.members.find((m) => norm(m.officialEmail) === email);
      if (!agent || !inScope(actor, email)) throw new RosterError(404, 'NOT_FOUND', 'Agent not found.');
      if (!isDay(day)) throw new RosterError(400, 'BAD_REQUEST', 'Pick a valid date.');
      if (!isStaffCorrectionDay(day, actor.role, nowMs)) throw new RosterError(409, 'WINDOW', `Attendance can be corrected for past days from ${dayLabel(ATTENDANCE_FROM)} only.`);
      if (mark !== null && !isAttendanceMark(mark)) throw new RosterError(400, 'BAD_MARK', 'The mark is P, HD, A or UPL.');
      const reason = clean(req.body?.reason, 300, 'The reason');
      if (!reason) throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are correcting this day.');
      const off = await db.query(`SELECT kind FROM roster_entry WHERE agent_email = $1::text AND day = $2::date AND status IN ('pending','approved')`, [email, day]);
      if (off.length) throw new RosterError(409, 'DAY_OFF', `${agent.name} has ${kindWithArticle(off[0].kind)} that day. Withdraw it first to give the day a mark.`);
      const text = mark ? `${actor.name} marked ${dayLabel(day)} as ${mark} on your attendance: ${reason}` : `${actor.name} set ${dayLabel(day)} back to the mark from your staffed time: ${reason}`;
      await db.batch([
        mark
          ? {
              text: `INSERT INTO roster_attendance_override (agent_email, day, mark, reason, team_key, set_by) VALUES ($1::text, $2::date, $3::text, $4::text, $5::text, $6::text)
                     ON CONFLICT (agent_email, day) DO UPDATE SET mark = EXCLUDED.mark, reason = EXCLUDED.reason, team_key = EXCLUDED.team_key, set_by = EXCLUDED.set_by, set_at = now()`,
              params: [email, day, mark, reason, teamKeyOf(agent), actor.login],
            }
          : { text: `DELETE FROM roster_attendance_override WHERE agent_email = $1::text AND day = $2::date`, params: [email, day] },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key, day, detail, note) VALUES ($1::text, $2::text, 'attendance_set', $3::text, $4::text, $5::date, $6::jsonb, $7::text)`,
          params: [actor.login, actor.role, email, teamKeyOf(agent), day, JSON.stringify({ mark }), reason],
        },
        { text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'attendance', 'Attendance corrected', $2::text)`, params: [email, text] },
      ]);
      const marks = (await attendanceFor(db, [agent], day, day)).marks;
      return res.json({ day, mark: marks.find((m) => m.day === day) ?? null });
    })
  );

  /**
   * An agent asks their TL to check a past day (a mark or a day off they think is wrong). The TL gets it in the
   * inbox (and as a push) and can correct the day. Once per agent and day.
   */
  api.post(
    '/api/roster/attendance/query',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== 'agent' || !actor.agent) throw new RosterError(403, 'FORBIDDEN', 'Only an agent can ask about their own day.');
      const db = needDb();
      const day = String(req.body?.day ?? '');
      const today = istDay(clock());
      if (!isDay(day) || day < ATTENDANCE_FROM || day >= today) throw new RosterError(409, 'WINDOW', `You can ask about past days from ${dayLabel(ATTENDANCE_FROM)}.`);
      const note = clean(req.body?.note, 300, 'The note');
      if (!note) throw new RosterError(400, 'NOTE_REQUIRED', 'Say what is wrong with the day.');
      const email = norm(actor.agent.officialEmail);
      const asked = await db.query(`SELECT 1 FROM roster_audit WHERE action = 'attendance_query' AND agent_email = $1::text AND day = $2::date LIMIT 1`, [email, day]);
      if (asked.length) throw new RosterError(409, 'ALREADY_ASKED', `You have already asked your TL about ${dayLabel(day)}.`);
      const mark = (await attendanceFor(db, [actor.agent], day, day)).marks.find((m) => m.day === day);
      const key = teamKeyOf(actor.agent);
      const now = mark ? `${mark.mark}${mark.staffed ? `, staffed ${durationText(mark.staffed)}` : ''}` : 'a day off';
      await db.batch([
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'attendance_query', $2::text, $3::text)`,
          params: [key, `${actor.agent.name} asks you to check ${dayLabel(day)}`, `Now ${now}. "${note}" Open the day in the team grid to correct it.`],
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key, day, detail, note) VALUES ($1::text, 'agent', 'attendance_query', $2::text, $3::text, $4::date, $5::jsonb, $6::text)`,
          params: [actor.login, email, key, day, JSON.stringify({ mark: mark?.mark ?? null }), note],
        },
      ]);
      return res.json({ ok: true, message: 'Sent to your TL. They can correct the day if it is wrong.' });
    })
  );

  // ------------------------------------------------------------------ the team grid (TL, manager, Super Admin)

  api.get(
    '/api/roster/team',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Staff only.');
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const today = istDay(nowMs);
      const from = isDay(req.query.from) ? String(req.query.from) : weekStart(today);
      let to = isDay(req.query.to) ? String(req.query.to) : lastBookableDay('WO', today);
      const maxTo = addDays(from, 69);
      if (to > maxTo) to = maxTo;
      if (to < from) throw new RosterError(400, 'BAD_REQUEST', 'to must not be before from.');

      // A TL sees their team; a manager picks one (the first by default)
      const keys = actor.teamKeys;
      const wantedKey = String(req.query.team ?? '').trim().toLowerCase();
      const key = wantedKey && keys.includes(wantedKey) ? wantedKey : keys[0] || '';
      if (actor.role === 'tl' && wantedKey && !keys.includes(wantedKey)) throw new RosterError(403, 'FORBIDDEN', 'That is not your team.');
      const agents = actor.members.filter((m) => teamKeyOf(m) === key);
      const test = agents.length ? isTestAgent(agents[0]) : false;
      const size = agents.filter((a) => isTestAgent(a) === test).length;
      const name = nameOf(actor);

      const [entryRows, days, limitRow, pendingRow, unread] = await Promise.all([
        db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.team_key = $1 AND e.day BETWEEN $2::date AND $3::date ORDER BY e.day, e.created_at`, [key, weekStart(from), weekEnd(to)]),
        dayInfos(db, actor, key, test, from, to, size, actor.role, nowMs),
        db.query(`SELECT max_inactive FROM roster_limit WHERE team_key = $1 AND day IS NULL`, [key]),
        db.query(`SELECT count(*)::int AS n FROM roster_entry WHERE team_key = $1 AND (status = 'pending' OR (status = 'approved' AND cancel_requested_at IS NOT NULL))`, [key]),
        unreadCount(db, actor.inboxKeys),
      ]);
      const entries = entryRows.map((r) => toEntry(r, name));
      const noWo: Array<{ weekStart: string; agents: string[] }> = [];
      for (let w = weekStart(from); w <= to; w = addDays(w, 7)) {
        if (weekEnd(w) < today || w > lastBookableDay('WO', today)) continue;
        const have = new Set(entries.filter((e) => e.kind === 'WO' && (e.status === 'pending' || e.status === 'approved') && e.day >= w && e.day <= weekEnd(w)).map((e) => norm(e.agentEmail)));
        noWo.push({ weekStart: w, agents: agents.filter((a) => !have.has(norm(a.officialEmail))).map((a) => a.name) });
      }
      let feasibility: string | undefined;
      for (let w = weekStart(from); w <= to && !feasibility; w = addDays(w, 7)) {
        const limits = days.filter((d) => d.day >= w && d.day <= addDays(w, 4) && d.day >= today).map((d) => d.limit ?? 0);
        if (limits.length === 5) feasibility = feasibilityWarning(size, limits);
      }
      const att = await attendanceFor(db, agents, from, to);
      // The prompt covers the whole time since marks began, so a worked day off is not missed when paging
      const worked = from > ATTENDANCE_FROM ? (await attendanceFor(db, agents, ATTENDANCE_FROM, to)).workedOff : att.workedOff;
      const body: RosterTeamResponse = {
        today,
        teamKeys: keys,
        teamSize: size,
        agents: agents.map((a) => ({ email: norm(a.officialEmail), name: a.name, agentType: a.agentType, location: a.location })),
        entries,
        days,
        allDaysLimit: limitRow[0]?.max_inactive ?? null,
        pending: pendingRow[0]?.n ?? 0,
        noWo,
        feasibility,
        unread,
        attendance: att.marks,
        workedOff: worked,
        // The blocks of the days shown and of the booking window
        allowances: Object.fromEntries(await allowancesFor(db, agents.map((a) => norm(a.officialEmail)), from < today ? from : today, lastBookableDay('PL', today) > to ? lastBookableDay('PL', today) : to)),
        holidays: holidaysFrom(actor.appConfig, from < today ? from : today),
      };
      return res.json({ ...body, teamKey: key });
    })
  );

  // ------------------------------------------------------------------ limits

  const limitKeys = (actor: Actor, team: unknown): string[] => {
    const wanted = String(team ?? '').trim().toLowerCase();
    if (actor.role === 'tl') {
      if (wanted && !actor.teamKeys.includes(wanted)) throw new RosterError(403, 'FORBIDDEN', 'That is not your team.');
      return wanted ? [wanted] : actor.teamKeys;
    }
    if (!wanted) throw new RosterError(400, 'BAD_REQUEST', 'Say which team.');
    if (!actor.teamKeys.includes(wanted)) throw new RosterError(404, 'NOT_FOUND', 'Team not found.');
    return [wanted];
  };

  api.put(
    '/api/roster/limits',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can set limits.');
      const db = needDb();
      const nowMs = clock();
      const keys = limitKeys(actor, req.body?.team);
      const max = Number(req.body?.maxInactive);
      if (!Number.isInteger(max) || max < 0 || max > 200) throw new RosterError(400, 'BAD_REQUEST', 'The limit must be a whole number from 0 to 200.');
      const day = req.body?.day === null || req.body?.day === undefined || req.body?.day === '' ? null : String(req.body.day);
      if (day !== null) {
        if (!isDay(day)) throw new RosterError(400, 'BAD_REQUEST', 'Pick a valid date.');
        if (day < istDay(nowMs)) throw new RosterError(409, 'WINDOW', 'That day has already passed.');
        if (day > addDays(istDay(nowMs), 120)) throw new RosterError(409, 'WINDOW', 'That is too far ahead.');
      }
      const note = clean(req.body?.note, 200, 'The note');
      const stmts: Stmt[] = [];
      for (const key of keys) {
        stmts.push({
          text: day === null
            ? `INSERT INTO roster_limit (team_key, day, max_inactive, note, set_by) VALUES ($1::text, NULL, $2::int, $3::text, $4::text)
               ON CONFLICT (team_key) WHERE day IS NULL DO UPDATE SET max_inactive = EXCLUDED.max_inactive, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now()`
            : `INSERT INTO roster_limit (team_key, day, max_inactive, note, set_by) VALUES ($1::text, $5::date, $2::int, $3::text, $4::text)
               ON CONFLICT (team_key, day) WHERE day IS NOT NULL DO UPDATE SET max_inactive = EXCLUDED.max_inactive, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now()`,
          params: day === null ? [key, max, note, actor.login] : [key, max, note, actor.login, day],
        });
        stmts.push({
          text: `INSERT INTO roster_audit (actor, actor_role, action, team_key, day, detail, note) VALUES ($1::text, $2::text, 'limit_set', $3::text, $4::date, jsonb_build_object('maxInactive', $5::int), $6::text)`,
          params: [actor.login, actor.role, key, day, max, note],
        });
      }
      await db.batch(stmts);
      return res.json({ ok: true, teamKeys: keys, day, maxInactive: max });
    })
  );

  api.delete(
    '/api/roster/limits',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can change limits.');
      const db = needDb();
      const keys = limitKeys(actor, req.query.team);
      const day = req.query.day ? String(req.query.day) : null;
      if (day !== null && !isDay(day)) throw new RosterError(400, 'BAD_REQUEST', 'Pick a valid date.');
      const stmts: Stmt[] = [];
      for (const key of keys) {
        stmts.push({ text: day === null ? `DELETE FROM roster_limit WHERE team_key = $1::text AND day IS NULL` : `DELETE FROM roster_limit WHERE team_key = $1::text AND day = $2::date`, params: day === null ? [key] : [key, day] });
        stmts.push({ text: `INSERT INTO roster_audit (actor, actor_role, action, team_key, day) VALUES ($1::text, $2::text, 'limit_clear', $3::text, $4::date)`, params: [actor.login, actor.role, key, day] });
      }
      await db.batch(stmts);
      return res.json({ ok: true });
    })
  );

  // ------------------------------------------------------------------ approvals, history, export

  api.get(
    '/api/roster/approvals',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Staff only.');
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const keys = actor.teamKeys;
      const rows = keys.length ? await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE (e.status = 'pending' OR (e.status = 'approved' AND e.cancel_requested_at IS NOT NULL)) AND e.team_key = ANY($1::text[]) ORDER BY COALESCE(e.cancel_requested_at, e.created_at)`, [keys]) : [];
      const name = nameOf(actor);
      const entries = rows.map((r) => toEntry(r, name));
      // The load on each requested day: "2 of 3 are already off"
      const loads: Record<string, { used: number; limit: number | null }> = {};
      for (const key of new Set(rows.map((r) => r.team_key as string))) {
        const mine = rows.filter((r) => r.team_key === key);
        const lo = mine.reduce((m, r) => (r.day < m ? r.day : m), mine[0].day);
        const hi = mine.reduce((m, r) => (r.day > m ? r.day : m), mine[0].day);
        const test = Boolean(mine[0].is_test);
        const infos = await dayInfos(db, actor, key, test, lo, hi, teamSizeOf(actor, key, test), actor.role, nowMs);
        for (const r of mine) {
          const info = infos.find((i) => i.day === r.day);
          if (info) loads[r.id] = { used: info.used, limit: info.limit };
        }
      }
      return res.json({ entries, loads, count: entries.length, unread: await unreadCount(db, actor.inboxKeys) });
    })
  );

  const auditQuery = async (db: Queryable, actor: Actor, from: string, to: string, agent: string, limit: number) => {
    const params: any[] = [from, to];
    let where = `a.day BETWEEN $1::date AND $2::date OR (a.day IS NULL AND a.at >= $1::date)`;
    where = `(${where})`;
    if (actor.role === 'tl') {
      params.push(actor.teamKeys);
      where += ` AND a.team_key = ANY($${params.length}::text[])`;
    }
    if (agent) {
      params.push(agent);
      where += ` AND a.agent_email = $${params.length}::text`;
    }
    params.push(limit);
    return db.query(
      `SELECT a.id, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, a.actor, a.actor_role, a.action, a.agent_email, a.team_key, a.day::text AS day, a.detail, a.note
       FROM roster_audit a WHERE ${where} ORDER BY a.at DESC, a.id DESC LIMIT $${params.length}::int`,
      params
    );
  };

  api.get(
    '/api/roster/audit',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Staff only.');
      const db = needDb();
      const today = istDay(clock());
      const from = isDay(req.query.from) ? String(req.query.from) : addDays(today, -30);
      const to = isDay(req.query.to) ? String(req.query.to) : addDays(today, 70);
      const agent = norm(String(req.query.agent ?? ''));
      if (agent && !inScope(actor, agent)) throw new RosterError(404, 'NOT_FOUND', 'Agent not found.');
      const rows = await auditQuery(db, actor, from, to, agent, 300);
      const name = nameOf(actor);
      return res.json({ items: rows.map((r) => ({ id: Number(r.id), at: r.at, actor: r.actor, actorRole: r.actor_role, action: r.action, agentEmail: r.agent_email, agentName: r.agent_email ? name(r.agent_email) : null, teamKey: r.team_key, day: r.day, detail: r.detail, note: r.note })) });
    })
  );

  api.get(
    '/api/roster/export',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Staff only.');
      const db = needDb();
      const today = istDay(clock());
      const from = isDay(req.query.from) ? String(req.query.from) : weekStart(today);
      const to = isDay(req.query.to) ? String(req.query.to) : lastBookableDay('PL', today);
      const keys = actor.role === 'tl' ? actor.teamKeys : actor.teamKeys;
      // The download is the roster as it stands: approved days only (no cancelled, rejected, expired or waiting ones)
      const rows = keys.length ? await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.team_key = ANY($1::text[]) AND e.day BETWEEN $2::date AND $3::date AND e.status = 'approved' ORDER BY e.day, e.agent_email`, [keys, from, to]) : [];
      const name = nameOf(actor);
      const csv = toCsv([
        ['Date', 'Agent', 'Official Email', 'Type', 'Status', 'Source', 'Note', 'Decided By', 'Decision Note'],
        ...rows.map((r) => [r.day, name(r.agent_email), r.agent_email, KIND_LABEL[r.kind as RosterKind] || r.kind, r.status, r.source, r.reason || '', r.decided_by || '', r.decision_note || '']),
      ]);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return res.send(csv);
    })
  );

  // ------------------------------------------------------------------ shifts (Store and Pre Sales callers)

  /** Shifts work once migration 015 has run (until then the routes say so, and nothing else changes). */
  async function shiftsReady(db: Queryable): Promise<boolean> {
    const rows = await db.query(`SELECT to_regclass('roster_shift') IS NOT NULL AS ok`);
    return Boolean(rows[0]?.ok);
  }
  const requireShifts = async (db: Queryable) => {
    if (!(await shiftsReady(db))) throw new RosterError(503, 'SHIFTS_OFF', 'Shift times are not set up yet (the database update has not run).');
  };

  /** A staff member's team for a shift screen: a TL's own; a manager picks one (the first by default). */
  const shiftTeam = (actor: Actor, wanted: unknown): string => {
    const keys = actor.teamKeys;
    const w = String(wanted ?? '').trim().toLowerCase();
    if (w && !keys.includes(w)) throw new RosterError(actor.role === 'tl' ? 403 : 404, actor.role === 'tl' ? 'FORBIDDEN' : 'NOT_FOUND', actor.role === 'tl' ? 'That is not your team.' : 'Team not found.');
    return w || keys[0] || '';
  };

  const shiftRange = (q: any, today: string): { from: string; to: string } => {
    const from = isDay(q.from) ? String(q.from) : weekStart(today);
    const to = isDay(q.to) ? String(q.to) : weekEnd(from);
    if (to < from) throw new RosterError(400, 'BAD_REQUEST', 'to must not be before from.');
    if (addDays(from, SHIFT_MAX_DAYS - 1) < to) throw new RosterError(400, 'BAD_REQUEST', `At most ${SHIFT_MAX_DAYS} days at a time.`);
    return { from, to };
  };

  api.get(
    '/api/roster/shifts',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Staff only.');
      const db = needDb();
      await requireShifts(db);
      const nowMs = clock();
      const today = istDay(nowMs);
      const { from, to } = shiftRange(req.query, today);
      const key = shiftTeam(actor, req.query.team);
      const agents = actor.members.filter((m) => teamKeyOf(m) === key && hasShifts(m.agentType));
      const emails = agents.map((a) => norm(a.officialEmail));
      const [shiftRows, offRows] = emails.length
        ? await Promise.all([
            db.query(`SELECT agent_email, day::text AS day, start_time FROM roster_shift WHERE agent_email = ANY($1::text[]) AND day BETWEEN $2::date AND $3::date ORDER BY day, agent_email`, [emails, from, to]),
            db.query(`SELECT agent_email, day::text AS day, kind, status FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status IN ('pending','approved') AND day BETWEEN $2::date AND $3::date`, [emails, from, to]),
          ])
        : [[], []];
      const body: RosterShiftsResponse = {
        today,
        from,
        to,
        teamKey: key,
        teamKeys: actor.teamKeys,
        agents: agents.map((a) => ({ email: norm(a.officialEmail), name: a.name, agentType: a.agentType })).sort((a, b) => a.name.localeCompare(b.name)),
        shifts: shiftRows.map((r) => ({ agentEmail: r.agent_email, day: r.day, start: r.start_time })),
        offs: offRows.map((r) => ({ agentEmail: r.agent_email, day: r.day, kind: r.kind, status: r.status })),
        firstDay: firstChangeableDay(actor.role, nowMs),
      };
      return res.json(body);
    })
  );

  /**
   * Sets or clears shift start times: items [{ agentEmail, day, start }] with start one of SHIFT_TIMES, or null to
   * clear. Days with a weekly off or planned leave (pending or approved) and days that can no longer be changed are
   * skipped and listed. Each agent gets one notice per save.
   */
  api.put(
    '/api/roster/shifts',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can set shift times.');
      const db = needDb();
      await requireShifts(db);
      const nowMs = clock();
      const items = Array.isArray(req.body?.items) ? req.body.items : null;
      if (!items || items.length === 0) throw new RosterError(400, 'BAD_REQUEST', 'Nothing to save.');
      if (items.length > 1000) throw new RosterError(400, 'BAD_REQUEST', 'At most 1000 days at a time.');

      const byEmail = new Map(actor.members.map((m) => [norm(m.officialEmail), m]));
      const clean: Array<{ email: string; day: string; start: string | null; agent: AgentRecord }> = [];
      const seen = new Set<string>();
      for (const it of items) {
        const email = norm(it?.agentEmail);
        const day = String(it?.day ?? '');
        const start = it?.start === null || it?.start === '' ? null : it?.start;
        const agent = byEmail.get(email);
        if (!agent || !inScope(actor, email)) throw new RosterError(404, 'NOT_FOUND', `Agent not found: ${email || '(none)'}.`);
        if (!hasShifts(agent.agentType)) throw new RosterError(400, 'NOT_SHIFT_AGENT', `${agent.name} is not a Store or Pre Sales caller, so has no shift times.`);
        if (!isDay(day)) throw new RosterError(400, 'BAD_REQUEST', 'Each item needs a day (YYYY-MM-DD).');
        if (start !== null && !isShiftTime(start)) throw new RosterError(400, 'BAD_SHIFT', 'A shift starts at 09:30, 10:00, 10:30, 11:00, 11:30 or 12:00.');
        const k = `${email}|${day}`;
        if (seen.has(k)) throw new RosterError(400, 'BAD_REQUEST', `${agent.name}, ${dayLabel(day)} is listed twice.`);
        seen.add(k);
        clean.push({ email, day, start, agent });
      }

      const emails = [...new Set(clean.map((c) => c.email))];
      const days = clean.map((c) => c.day).sort();
      const offRows = await db.query(
        `SELECT agent_email, day::text AS day, kind FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status IN ('pending','approved') AND day BETWEEN $2::date AND $3::date`,
        [emails, days[0], days[days.length - 1]]
      );
      const off = new Map(offRows.map((r) => [`${r.agent_email}|${r.day}`, r.kind as string]));

      const skipped: RosterShiftSaveResponse['skipped'] = [];
      const stmts: Stmt[] = [];
      const changed = new Map<string, { agent: AgentRecord; days: string[] }>();
      let saved = 0;
      let cleared = 0;
      for (const c of clean) {
        if (!canChangeDay(c.day, actor.role, nowMs)) {
          skipped.push({ agentEmail: c.email, day: c.day, reason: 'This day can no longer be changed.' });
          continue;
        }
        const offKind = off.get(`${c.email}|${c.day}`);
        if (c.start !== null && offKind) {
          skipped.push({ agentEmail: c.email, day: c.day, reason: offKind === 'PL' ? 'On planned leave.' : offKind === 'OH' ? 'Optional holiday.' : 'Weekly off.' });
          continue;
        }
        if (c.start === null) {
          stmts.push({ text: `DELETE FROM roster_shift WHERE agent_email = $1::text AND day = $2::date`, params: [c.email, c.day] });
          cleared++;
        } else {
          stmts.push({
            text: `INSERT INTO roster_shift (agent_email, day, start_time, team_key, is_test, set_by) VALUES ($1::text, $2::date, $3::text, $4::text, $5::boolean, $6::text)
                   ON CONFLICT (agent_email, day) DO UPDATE SET start_time = EXCLUDED.start_time, team_key = EXCLUDED.team_key, set_by = EXCLUDED.set_by, set_at = now()`,
            params: [c.email, c.day, c.start, teamKeyOf(c.agent), isTestAgent(c.agent), actor.login],
          });
          saved++;
        }
        const ch = changed.get(c.email) || { agent: c.agent, days: [] };
        ch.days.push(c.day);
        changed.set(c.email, ch);
      }
      // One notice and one history line per agent
      for (const [email, ch] of changed) {
        const ds = ch.days.sort();
        const span = ds[0] === ds[ds.length - 1] ? dayLabel(ds[0]) : `${dayLabel(ds[0])} to ${dayLabel(ds[ds.length - 1])}`;
        stmts.push({
          text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'shift', 'Shift times updated', $2::text)`,
          params: [email, `${actor.name} updated your shift times for ${span}. See your Roster tab.`],
        });
        stmts.push({
          text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key, day, detail) VALUES ($1::text, $2::text, 'shift_set', $3::text, $4::text, $5::date, $6::jsonb)`,
          params: [actor.login, actor.role, email, teamKeyOf(ch.agent), ds[0], JSON.stringify({ days: ds.length, from: ds[0], to: ds[ds.length - 1] })],
        });
      }
      if (stmts.length) await db.batch(stmts);
      const body: RosterShiftSaveResponse = { saved, cleared, skipped };
      return res.json(body);
    })
  );

  /**
   * The roster as a grid: one row per agent, one column per date; each cell the shift time, WO, PL or empty.
   * Approved days off only. A TL gets their team; a manager everyone (or one team with ?team=).
   */
  api.get(
    '/api/roster/export-grid',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Staff only.');
      const db = needDb();
      const today = istDay(clock());
      const { from, to } = shiftRange(req.query, today);
      const wanted = String(req.query.team ?? '').trim().toLowerCase();
      const keys = wanted ? [shiftTeam(actor, wanted)] : actor.teamKeys;
      const agents = actor.members.filter((m) => keys.includes(teamKeyOf(m))).sort((a, b) => a.name.localeCompare(b.name));
      const emails = agents.map((a) => norm(a.officialEmail));
      const ready = await shiftsReady(db);
      const [offRows, shiftRows] = emails.length
        ? await Promise.all([
            db.query(`SELECT agent_email, day::text AS day, kind FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status = 'approved' AND day BETWEEN $2::date AND $3::date`, [emails, from, to]),
            ready ? db.query(`SELECT agent_email, day::text AS day, start_time FROM roster_shift WHERE agent_email = ANY($1::text[]) AND day BETWEEN $2::date AND $3::date`, [emails, from, to]) : Promise.resolve([]),
          ])
        : [[], []];
      const cell = new Map<string, string>();
      for (const r of shiftRows) cell.set(`${r.agent_email}|${r.day}`, shiftLabel(r.start_time));
      // Past days with data: P / HD / A / UPL instead of the planned shift
      for (const m of (await attendanceFor(db, agents, from, to)).marks) cell.set(`${m.agentEmail}|${m.day}`, m.mark);
      for (const r of offRows) cell.set(`${r.agent_email}|${r.day}`, r.kind); // a day off wins over a shift
      const dates: string[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
      const csv = toCsv([
        ['Name', ...dates.map((d) => `${dayLabel(d)} ${d.slice(0, 4)}`)],
        ...agents.map((a) => [a.name, ...dates.map((d) => cell.get(`${norm(a.officialEmail)}|${d}`) || '')]),
      ]);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return res.send(csv);
    })
  );

  // ------------------------------------------------------------------ swaps (phase 2)

  const SWAP_COLS = `s.id::text AS id, s.requester_email, s.partner_email, s.requester_entry::text AS requester_entry, s.partner_entry::text AS partner_entry,
    s.requester_day::text AS requester_day, s.partner_day::text AS partner_day, s.team_key, s.is_test, s.status, s.note, s.decision_note, s.fail_reason,
    to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at, to_char(s.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS expires_at`;

  const toSwap = (row: any, name: (e: string) => string): RosterSwapDTO => ({
    id: row.id,
    requesterEmail: row.requester_email,
    requesterName: name(row.requester_email),
    partnerEmail: row.partner_email,
    partnerName: name(row.partner_email),
    requesterDay: row.requester_day,
    partnerDay: row.partner_day,
    requesterEntryId: row.requester_entry,
    partnerEntryId: row.partner_entry,
    status: row.status,
    note: row.note,
    decisionNote: row.decision_note,
    failReason: row.fail_reason,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  });

  async function getSwap(db: Queryable, id: string): Promise<any | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const rows = await db.query(`SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.id = $1::uuid`, [id]);
    return rows[0] ?? null;
  }

  const isOpenSwap = (status: string) => status === 'awaiting_partner' || status === 'awaiting_tl';
  const iso = (ms: number) => new Date(ms).toISOString();
  const myEmail = (actor: Actor) => norm(actor.agent?.officialEmail);
  const lockDays = (team: string, a: string, b: string): Stmt[] =>
    [a, b].sort().map((d) => ({ text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${team}:${d}`] }));

  /** Agents (and the TL) of a swap, for the screens. */
  const swapInScope = (actor: Actor, s: any) =>
    actor.role === 'agent' ? myEmail(actor) === s.requester_email || myEmail(actor) === s.partner_email : inScope(actor, s.requester_email, s.team_key);

  async function notifyBoth(db: Queryable, swapId: string, kind: string, title: string, body: string): Promise<void> {
    await db.batch([
      { text: `INSERT INTO app_notification (recipient, kind, title, body) SELECT requester_email, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid`, params: [swapId, kind, title, body] },
      { text: `INSERT INTO app_notification (recipient, kind, title, body) SELECT partner_email, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid`, params: [swapId, kind, title, body] },
    ]);
  }

  /** Code swaps are on once the key is set and migration 013 has run. */
  async function totpReady(db: Queryable): Promise<boolean> {
    if (!totpConfigured()) return false;
    const rows = await db.query(`SELECT to_regclass('roster_totp') IS NOT NULL AS ok`);
    return Boolean(rows[0]?.ok);
  }

  /** Who among these agents has a working authenticator code. */
  async function enrolledAmong(db: Queryable, emails: string[]): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const rows = await db.query(`SELECT agent_email FROM roster_totp WHERE agent_email = ANY($1::text[]) AND confirmed_at IS NOT NULL`, [emails]);
    return new Set(rows.map((r) => r.agent_email));
  }

  /**
   * Checks an agent's code, once. Throws when it is wrong, already used, locked or not set up. The same checks
   * confirm a new setup (`confirming`).
   */
  async function useCode(db: Queryable, email: string, code: string, nowMs: number, whose: string, confirming = false): Promise<void> {
    const row = (await db.query(`SELECT secret_enc, confirmed_at FROM roster_totp WHERE agent_email = $1::text`, [email]))[0];
    if (!row || (!confirming && !row.confirmed_at)) throw new RosterError(409, 'NO_CODE', `${whose} not set up Google Authenticator yet.`);
    const secret = decryptSecret(row.secret_enc, email);
    if (!secret) throw new RosterError(409, 'NO_CODE', 'The saved code can no longer be read. Ask your TL to reset it, then set it up again.');
    // The attempt is counted before the code is looked at, in one statement, so many guesses sent at the same
    // moment cannot get past the limit. A right code sets the count back to zero below.
    const attempt = await db.query(
      `UPDATE roster_totp SET failed_count = CASE WHEN failed_count + 1 >= $2::int THEN 0 ELSE failed_count + 1 END,
              locked_until = CASE WHEN failed_count + 1 >= $2::int THEN $3::timestamptz ELSE NULL END, updated_at = now()
       WHERE agent_email = $1::text AND (locked_until IS NULL OR locked_until <= $4::timestamptz) RETURNING agent_email`,
      [email, TOTP_MAX_FAILURES, iso(nowMs + TOTP_LOCK_MINUTES * 60000), iso(nowMs)]
    );
    if (!attempt.length) throw new RosterError(429, 'CODE_LOCKED', `Too many wrong codes. Try again in ${TOTP_LOCK_MINUTES} minutes.`);
    const step = matchTotp(secret, code, nowMs);
    if (step === null) throw new RosterError(400, 'BAD_CODE', 'That code is not right. Use the 6 digits showing in Google Authenticator now.');
    // one statement, so the same code cannot be spent twice
    const used = await db.query(
      `UPDATE roster_totp SET last_step = $2::bigint, failed_count = 0, locked_until = NULL, confirmed_at = COALESCE(confirmed_at, now()), updated_at = now()
       WHERE agent_email = $1::text AND last_step < $2::bigint RETURNING agent_email`,
      [email, step]
    );
    if (!used.length) throw new RosterError(409, 'CODE_USED', 'That code was already used. Wait for the next one.');
  }

  const requireTotp = async (db: Queryable) => {
    if (!(await totpReady(db))) throw new RosterError(404, 'TOTP_OFF', 'Authenticator codes are not switched on.');
  };

  api.get(
    '/api/roster/totp',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      if (!(await totpReady(db))) return res.json({ available: false } as RosterTotpResponse);
      if (actor.role === 'agent') {
        const me = myEmail(actor);
        return res.json({ available: true, enrolled: (await enrolledAmong(db, [me])).has(me) } as RosterTotpResponse);
      }
      const have = await enrolledAmong(db, actor.members.map((m) => norm(m.officialEmail)));
      const agents = actor.members.filter((m) => have.has(norm(m.officialEmail))).map((m) => ({ email: norm(m.officialEmail), name: m.name }));
      return res.json({ available: true, agents } as RosterTotpResponse);
    })
  );

  api.post(
    '/api/roster/totp/setup',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== 'agent' || !actor.agent) throw new RosterError(403, 'FORBIDDEN', 'Only an agent can set up their own code.');
      const db = needDb();
      await requireTotp(db);
      const me = myEmail(actor);
      const secret = newTotpSecret();
      // a confirmed code is never replaced here: a TL has to reset it first
      const rows = await db.query(
        `INSERT INTO roster_totp (agent_email, secret_enc) VALUES ($1::text, $2::text)
         ON CONFLICT (agent_email) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, last_step = 0, updated_at = now() WHERE roster_totp.confirmed_at IS NULL
         RETURNING agent_email`,
        [me, encryptSecret(secret, me)]
      );
      if (!rows.length) throw new RosterError(409, 'ALREADY_SET_UP', 'Your code is already set up. If you changed phones, ask your TL to reset it.');
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ secret, url: otpauthUrl(secret, actor.agent.name) });
    })
  );

  api.post(
    '/api/roster/totp/confirm',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== 'agent' || !actor.agent) throw new RosterError(403, 'FORBIDDEN', 'Only an agent can set up their own code.');
      const db = needDb();
      await requireTotp(db);
      const me = myEmail(actor);
      await useCode(db, me, String(req.body?.code ?? '').replace(/\s/g, ''), clock(), 'You have', true);
      await db.query(`INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key) VALUES ($1::text, 'agent', 'totp_setup', $2::text, $3::text)`, [actor.login, me, teamKeyOf(actor.agent)]);
      return res.json({ ok: true });
    })
  );

  api.post(
    '/api/roster/totp/reset',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can reset a code.');
      const db = needDb();
      await requireTotp(db);
      const wanted = norm(String(req.body?.agentEmail ?? ''));
      const agent = actor.members.find((m) => norm(m.officialEmail) === wanted);
      if (!agent) throw new RosterError(404, 'NOT_FOUND', 'Agent not found.');
      const key = teamKeyOf(agent);
      await db.batch([
        { text: `DELETE FROM roster_totp WHERE agent_email = $1::text`, params: [wanted] },
        { text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key) VALUES ($1::text, $2::text, 'totp_reset', $3::text, $4::text)`, params: [actor.login, actor.role, wanted, key] },
        { text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'totp_reset', 'Your swap code was reset', $2::text)`, params: [wanted, `${actor.name} reset it. Open Roster to set it up again.`] },
      ]);
      return res.json({ ok: true });
    })
  );


  /** For a swap just marked 'applied' in this transaction: cancel both weekly offs and create the traded ones. */
  function tradeStmts(swapId: string, actor: Actor, note: string | null): Stmt[] {
    const entryCols = `agent_email, day, kind, status, needs_approval, team_key, agent_type, location, source, swap_id, created_by, request_id, is_test, decided_by, decided_at`;
    const create = (who: 'requester' | 'partner', day: 'partner_day' | 'requester_day', suffix: 'r' | 'p'): Stmt => ({
      text: `INSERT INTO roster_entry (${entryCols})
             SELECT s.${who}_email, s.${day}, 'WO', 'approved', false, s.team_key, s.agent_type, s.location, 'swap', s.id, $2::text, 'swap-' || s.id::text || '-${suffix}', s.is_test, $2::text, now()
             FROM roster_swap s WHERE s.id = $1::uuid AND s.status = 'applied' AND s.updated_at = now()`,
      params: [swapId, actor.login],
    });
    return [
      {
        text: `UPDATE roster_entry SET status = 'cancelled', swap_id = $1::uuid, decided_by = $2::text, decided_at = now(), decision_note = 'Swapped', updated_at = now()
               WHERE id IN (SELECT requester_entry FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()
                            UNION SELECT partner_entry FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now())`,
        params: [swapId, actor.login],
      },
      create('requester', 'partner_day', 'r'),
      create('partner', 'requester_day', 'p'),
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, 'swap_apply', requester_entry, requester_email, team_key, requester_day,
                      jsonb_build_object('swapId', id::text, 'partner', partner_email, 'partnerDay', partner_day::text), $4::text
               FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()`,
        params: [swapId, actor.login, actor.role, note],
      },
    ];
  }

  /** Both entries must be confirmed weekly offs, still open, of two agents who may swap, in one week. Returns the colleague. */
  /**
   * Agents this agent may swap with: same caller type, location and TL. Their days off are never sent to an
   * agent: the TL tells them which day a colleague has off.
   */
  function colleaguesFor(actor: Actor): AgentRecord[] {
    const me = actor.agent!;
    const seen = new Set<string>();
    return actor.everyone
      .filter((a) => {
        const email = norm(a.officialEmail);
        if (!email || email === myEmail(actor) || seen.has(email)) return false;
        seen.add(email);
        return swapEligible(me, a) && isTestAgent(a) === isTestAgent(me);
      })
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }

  /** The agent's own weekly off a swap starts from. */
  function myWoOrRefuse(actor: Actor, mine: any): void {
    if (!mine || norm(mine.agent_email) !== myEmail(actor)) throw new RosterError(404, 'NOT_FOUND', 'Your weekly off was not found.');
  }

  /** The colleague and the day typed in for a swap, checked without looking at anyone's roster. */
  function readPartner(actor: Actor, mine: any, body: any): { partnerEmail: string; partnerDay: string; partner: AgentRecord } {
    const partnerEmail = norm(String(body.partnerEmail ?? ''));
    const partnerDay = String(body.partnerDay ?? '').trim();
    const partner = colleaguesFor(actor).find((a) => norm(a.officialEmail) === partnerEmail);
    if (!partner) throw new RosterError(409, 'NOT_ELIGIBLE', 'You can only swap with an agent of the same caller type, location and team leader.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(partnerDay) || Number.isNaN(Date.parse(`${partnerDay}T00:00:00Z`))) {
      throw new RosterError(400, 'BAD_REQUEST', 'Enter the day of your colleague\'s weekly off. Your TL can tell you.');
    }
    if (partnerDay === mine.day) throw new RosterError(409, 'NOT_ELIGIBLE', 'Pick a weekly off on a different day.');
    if (!sameWeek(mine.day, partnerDay)) throw new RosterError(409, 'NOT_ELIGIBLE', 'Both weekly offs must be in the same week.');
    return { partnerEmail, partnerDay, partner };
  }

  /** The colleague's confirmed weekly off on that day, or null. */
  async function partnerWoOn(db: Queryable, mine: any, partnerEmail: string, partnerDay: string): Promise<any | null> {
    const rows = await db.query(
      `SELECT ${ENTRY_COLS} FROM roster_entry e
       WHERE e.agent_email = $1::text AND e.day = $2::date AND e.kind = 'WO' AND e.status = 'approved' AND e.team_key = $3::text
       LIMIT 1`,
      [partnerEmail, partnerDay, mine.team_key]
    );
    return rows[0] ?? null;
  }

  const noMatch = (partnerName: string, partnerDay: string) =>
    new RosterError(409, 'NO_MATCH', `${partnerName} has no confirmed weekly off on ${dayLabel(partnerDay)} that can be swapped. Check the day with your TL.`);

  function checkSwapPair(actor: Actor, mine: any, theirs: any, nowMs: number): AgentRecord {
    if (!mine || norm(mine.agent_email) !== myEmail(actor)) throw new RosterError(404, 'NOT_FOUND', 'Your weekly off was not found.');
    if (!theirs || theirs.agent_email === mine.agent_email) throw new RosterError(404, 'NOT_FOUND', 'That colleague\'s weekly off was not found.');
    for (const e of [mine, theirs]) {
      if (e.kind !== 'WO' || e.status !== 'approved') throw new RosterError(409, 'NOT_ALLOWED', 'Only confirmed weekly offs can be swapped.');
      if (e.cancel_requested) throw new RosterError(409, 'NOT_ALLOWED', 'A cancellation is waiting for the TL on one of these days, so it cannot be swapped.');
      if (!canChangeDay(e.day, 'agent', nowMs)) throw new RosterError(409, 'CUTOFF', `Changes for ${dayLabel(e.day)} have closed. Ask your TL.`);
    }
    const partner = actor.everyone.find((a) => norm(a.officialEmail) === theirs.agent_email);
    if (!partner || !swapEligible(actor.agent!, partner) || mine.team_key !== theirs.team_key || Boolean(mine.is_test) !== Boolean(theirs.is_test)) {
      throw new RosterError(409, 'NOT_ELIGIBLE', 'You can only swap with an agent of the same caller type, location and team leader.');
    }
    if (!sameWeek(mine.day, theirs.day)) throw new RosterError(409, 'NOT_ELIGIBLE', 'Both weekly offs must be in the same week.');
    if (mine.day === theirs.day) throw new RosterError(409, 'NOT_ELIGIBLE', 'Pick a weekly off on a different day.');
    return partner;
  }

  /** One open request at a time, and only so many swaps a week. */
  async function checkSwapAllowance(db: Queryable, actor: Actor, nowMs: number, counted: 'swap_request' | 'swap_apply'): Promise<void> {
    const ws = istMidnightMs(weekStart(istDay(nowMs)));
    const [open, recent] = await Promise.all([
      db.query(`SELECT count(*)::int AS n FROM roster_swap WHERE requester_email = $1::text AND status IN ('awaiting_partner','awaiting_tl')`, [myEmail(actor)]),
      db.query(`SELECT count(*)::int AS n FROM roster_audit WHERE actor = $1::text AND action = $3::text AND at >= $2::timestamptz`, [actor.login, iso(ws), counted]),
    ]);
    if ((open[0]?.n ?? 0) >= 1) throw new RosterError(409, 'SWAP_OPEN', 'You already have a swap request waiting. Cancel it or wait for the answer.');
    if ((recent[0]?.n ?? 0) >= ROSTER_SWAP.maxRequestsPerWeek) {
      throw new RosterError(409, 'CHURN_LIMIT', `You have ${counted === 'swap_apply' ? 'made' : 'sent'} ${ROSTER_SWAP.maxRequestsPerWeek} swap${counted === 'swap_apply' ? 's' : ' requests'} this week. Ask your TL.`);
    }
  }

  api.get(
    '/api/roster/swap-candidates',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== 'agent' || !actor.agent) throw new RosterError(403, 'FORBIDDEN', 'Only an agent can ask for a swap.');
      const db = needDb();
      const nowMs = clock();
      const mine = await getEntry(db, String(req.query.entryId ?? ''));
      if (!mine || norm(mine.agent_email) !== myEmail(actor)) throw new RosterError(404, 'NOT_FOUND', 'Entry not found.');
      if (mine.kind !== 'WO' || mine.status !== 'approved') throw new RosterError(409, 'NOT_ALLOWED', 'Only a confirmed weekly off can be swapped.');
      if (!canChangeDay(mine.day, 'agent', nowMs)) throw new RosterError(409, 'CUTOFF', `Changes for ${dayLabel(mine.day)} have closed. Ask your TL.`);
      // Colleagues only: their days off come from the TL, never from the app
      const colleagues: SwapColleagueDTO[] = colleaguesFor(actor).map((a) => ({ agentEmail: norm(a.officialEmail), agentName: a.name }));
      return res.json({ myDay: mine.day, colleagues });
    })
  );

  api.get(
    '/api/roster/swaps',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      await expireOverdue(db, clock());
      const name = nameOf(actor);
      let rows: any[];
      if (actor.role === 'agent') {
        rows = await db.query(
          `SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.requester_email = $1::text OR s.partner_email = $1::text
           ORDER BY (s.status IN ('awaiting_partner','awaiting_tl')) DESC, s.created_at DESC LIMIT 20`,
          [myEmail(actor)]
        );
      } else {
        rows = actor.teamKeys.length
          ? await db.query(
              `SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.team_key = ANY($1::text[])
               ORDER BY (s.status = 'awaiting_tl') DESC, (s.status = 'awaiting_partner') DESC, s.created_at DESC LIMIT 40`,
              [actor.teamKeys]
            )
          : [];
      }
      const items = rows.map((r) => toSwap(r, name));
      const count = actor.role === 'agent' ? items.filter((s) => s.status === 'awaiting_partner' && s.partnerEmail === myEmail(actor)).length : items.filter((s) => s.status === 'awaiting_tl').length;
      return res.json({ items, count });
    })
  );

  api.post(
    '/api/roster/swaps',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== 'agent' || !actor.agent) throw new RosterError(403, 'FORBIDDEN', 'Only an agent can ask for a swap.');
      const db = needDb();
      const nowMs = clock();
      const body = req.body || {};
      const requestId = String(body.requestId ?? '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new RosterError(400, 'BAD_REQUEST', 'requestId is required (8 to 64 letters, digits, - or _).');
      const note = clean(body.note, 300, 'The note');
      if (await totpReady(db)) throw new RosterError(409, 'USE_CODE', 'Swaps are now confirmed with your colleague\'s authenticator code. Use WO Swap.');
      const mine = await getEntry(db, String(body.myEntryId ?? ''));
      myWoOrRefuse(actor, mine);
      const typed = readPartner(actor, mine, body);
      await checkSwapAllowance(db, actor, nowMs, 'swap_request');
      const theirs = await partnerWoOn(db, mine, typed.partnerEmail, typed.partnerDay);
      if (!theirs) {
        // Counted like a request, so the weekly limit stops anyone trying day after day to find a colleague's weekly off
        await db.query(
          `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
           VALUES ($1::text, 'agent', 'swap_request', $2::uuid, $3::text, $4::text, $5::date, jsonb_build_object('noMatch', true, 'partner', $6::text, 'partnerDay', $7::text))`,
          [actor.login, mine.id, myEmail(actor), mine.team_key, mine.day, typed.partnerEmail, typed.partnerDay]
        );
        throw noMatch(typed.partner.name, typed.partnerDay);
      }
      const partner = checkSwapPair(actor, mine, theirs, nowMs);

      const expires = swapExpiryMs(mine.day, theirs.day, nowMs);
      const requesterName = actor.agent.name;
      const results = await db.batch([
        ...lockDays(mine.team_key, mine.day, theirs.day),
        {
          text: `INSERT INTO roster_swap (requester_email, partner_email, requester_entry, partner_entry, requester_day, partner_day, team_key, agent_type, location, is_test,
                                         status, note, expires_at, created_by, request_id)
                 SELECT $1::text, $2::text, $3::uuid, $4::uuid, $5::date, $6::date, $7::text, $8::text, $9::text, $10::boolean, 'awaiting_partner', $11::text, $12::timestamptz, $13::text, $14::text
                 WHERE (SELECT count(*) FROM roster_entry WHERE id = $3::uuid AND agent_email = $1::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $5::date) = 1
                   AND (SELECT count(*) FROM roster_entry WHERE id = $4::uuid AND agent_email = $2::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $6::date) = 1
                   AND NOT EXISTS (SELECT 1 FROM roster_swap s WHERE s.status IN ('awaiting_partner','awaiting_tl')
                                   AND (s.requester_entry IN ($3::uuid, $4::uuid) OR s.partner_entry IN ($3::uuid, $4::uuid)))
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $1::text AND day = $6::date AND status IN ('pending','approved') AND id <> $3::uuid)
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $2::text AND day = $5::date AND status IN ('pending','approved') AND id <> $4::uuid)
                 ON CONFLICT DO NOTHING
                 RETURNING id::text AS id`,
          params: [myEmail(actor), theirs.agent_email, mine.id, theirs.id, mine.day, theirs.day, mine.team_key, partner.agentType, partner.location, Boolean(mine.is_test), note, iso(expires), actor.login, requestId],
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                 SELECT $2::text, 'agent', 'swap_request', requester_entry, requester_email, team_key, requester_day,
                        jsonb_build_object('swapId', id::text, 'partner', partner_email, 'partnerDay', partner_day::text), $3::text
                 FROM roster_swap WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, actor.login, note],
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT partner_email, 'swap_request', $2::text, $3::text FROM roster_swap WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, `${requesterName} wants to swap weekly offs`, `They give up ${dayLabel(mine.day)} and would take your ${dayLabel(theirs.day)}. Open Roster to accept or decline.`],
        },
      ]);
      const inserted = results[2][0];
      const name = nameOf(actor);
      const row = (await db.query(`SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.request_id = $1::text`, [requestId]))[0];
      if (inserted && row) return res.json({ swap: toSwap(row, name) });
      if (row) {
        if (row.requester_email === myEmail(actor)) return res.json({ swap: toSwap(row, name), replayed: true });
        throw new RosterError(409, 'REQUEST_REUSED', 'That request id was already used.');
      }
      throw new RosterError(409, 'SWAP_STALE', 'One of the weekly offs changed or is already in another swap. Reload and try again.');
    })
  );

  /** Every swap open to me right now: each colleague's day I could take, and which of my days I would give. */
  api.get(
    '/api/roster/swap-options',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== 'agent' || !actor.agent) throw new RosterError(403, 'FORBIDDEN', 'Only an agent can ask for a swap.');
      const db = needDb();
      await requireTotp(db);
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const mineRows = await db.query(
        `SELECT ${ENTRY_COLS} FROM roster_entry e
         WHERE e.agent_email = $1::text AND e.kind = 'WO' AND e.status = 'approved' AND e.cancel_requested_at IS NULL AND e.day >= $2::date
           AND NOT EXISTS (SELECT 1 FROM roster_swap s WHERE s.status IN ('awaiting_partner','awaiting_tl') AND (s.requester_entry = e.id OR s.partner_entry = e.id))
         ORDER BY e.day`,
        [myEmail(actor), istDay(nowMs)]
      );
      // My own swappable weekly offs, and who I may swap with. Never a colleague's days off: the TL gives those.
      const mine = mineRows.filter((m) => canChangeDay(m.day, 'agent', nowMs)).map((m) => ({ entryId: m.id, day: m.day }));
      const people = colleaguesFor(actor);
      const ready = await enrolledAmong(db, people.map((a) => norm(a.officialEmail)));
      const colleagues: SwapColleagueDTO[] = people.map((a) => ({ agentEmail: norm(a.officialEmail), agentName: a.name, ready: ready.has(norm(a.officialEmail)) }));
      const out: SwapOptionsResponse = { mine, colleagues };
      return res.json(out);
    })
  );

  /** A swap agreed in person: the colleague's authenticator code is their consent; the days move when the TL approves. */
  api.post(
    '/api/roster/swaps/with-code',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== 'agent' || !actor.agent) throw new RosterError(403, 'FORBIDDEN', 'Only an agent can ask for a swap.');
      const db = needDb();
      await requireTotp(db);
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const body = req.body || {};
      const requestId = String(body.requestId ?? '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new RosterError(400, 'BAD_REQUEST', 'requestId is required (8 to 64 letters, digits, - or _).');
      const code = String(body.code ?? '').replace(/\s/g, '');
      if (!/^\d{6}$/.test(code)) throw new RosterError(400, 'BAD_CODE', 'Enter the 6-digit code.');
      const name = nameOf(actor);
      const byRequest = async () => (await db.query(`SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.request_id = $1::text`, [requestId]))[0];
      const before = await byRequest();
      if (before) {
        if (before.requester_email === myEmail(actor)) return res.json({ swap: toSwap(before, name), replayed: true });
        throw new RosterError(409, 'REQUEST_REUSED', 'That request id was already used.');
      }
      const mine = await getEntry(db, String(body.myEntryId ?? ''));
      myWoOrRefuse(actor, mine);
      const typed = readPartner(actor, mine, body);
      await checkSwapAllowance(db, actor, nowMs, 'swap_request');
      // The colleague's code comes first: only after they agreed does the app say whether the typed day is right,
      // so nobody can find out a colleague's weekly off by trying days
      await useCode(db, typed.partnerEmail, code, nowMs, `${typed.partner.name} has`);
      const theirs = await partnerWoOn(db, mine, typed.partnerEmail, typed.partnerDay);
      if (!theirs) throw noMatch(typed.partner.name, typed.partnerDay);
      const partner = checkSwapPair(actor, mine, theirs, nowMs);

      const swapId = crypto.randomUUID();
      const locks = lockDays(mine.team_key, mine.day, theirs.day);
      const tell = (column: 'requester_email' | 'partner_email' | 'team_key', kind: string, title: string, text: string): Stmt => ({
        text: `INSERT INTO app_notification (recipient, kind, title, body) SELECT ${column}, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND created_at = now()`,
        params: [swapId, kind, title, text],
      });
      const waiting: Stmt[] = [
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
                 SELECT $2::text, 'agent', 'swap_request', requester_entry, requester_email, team_key, requester_day,
                        jsonb_build_object('swapId', id::text, 'partner', partner_email, 'partnerDay', partner_day::text, 'byCode', true)
                 FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND created_at = now()`,
          params: [swapId, actor.login],
        },
        tell('team_key', 'swap_approval_needed', `${actor.agent.name} and ${partner.name} want to swap weekly offs`, `${dayLabel(mine.day)} and ${dayLabel(theirs.day)}. Needs approval: weekly off swap, agreed with ${partner.name}'s code. Open Roster to approve.`),
        tell('requester_email', 'swap_accepted', 'Swap waiting for your TL', `Your weekly off stays on ${dayLabel(mine.day)} until your TL approves.`),
        tell('partner_email', 'swap_accepted', `${actor.agent.name} asked to swap weekly offs with you`, `Your code was used. Your weekly off stays on ${dayLabel(theirs.day)} until your TL approves. If you did not agree, tell your TL.`),
      ];
      const results = await db.batch([
        ...locks,
        {
          text: `INSERT INTO roster_swap (id, requester_email, partner_email, requester_entry, partner_entry, requester_day, partner_day, team_key, agent_type, location, is_test,
                                         status, partner_confirmed_at, decided_by, decided_at, decision_note, expires_at, created_by, request_id)
                 SELECT $14::uuid, $1::text, $2::text, $3::uuid, $4::uuid, $5::date, $6::date, $7::text, $8::text, $9::text, $10::boolean,
                        'awaiting_tl', now(), NULL, NULL, NULL, $11::timestamptz, $12::text, $13::text
                 WHERE (SELECT count(*) FROM roster_entry WHERE id = $3::uuid AND agent_email = $1::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $5::date) = 1
                   AND (SELECT count(*) FROM roster_entry WHERE id = $4::uuid AND agent_email = $2::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $6::date) = 1
                   AND NOT EXISTS (SELECT 1 FROM roster_swap s WHERE s.status IN ('awaiting_partner','awaiting_tl')
                                   AND (s.requester_entry IN ($3::uuid, $4::uuid) OR s.partner_entry IN ($3::uuid, $4::uuid)))
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $1::text AND day = $6::date AND status IN ('pending','approved') AND id <> $3::uuid)
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $2::text AND day = $5::date AND status IN ('pending','approved') AND id <> $4::uuid)
                 ON CONFLICT DO NOTHING
                 RETURNING id::text AS id`,
          params: [myEmail(actor), theirs.agent_email, mine.id, theirs.id, mine.day, theirs.day, mine.team_key, partner.agentType, partner.location, Boolean(mine.is_test), iso(swapExpiryMs(mine.day, theirs.day, nowMs)), actor.login, requestId, swapId],
        },
        ...waiting,
      ]);
      if (!results[locks.length][0]) throw new RosterError(409, 'SWAP_STALE', 'One of the weekly offs changed or is already in another swap. Reload and try again.');
      return res.json({ swap: toSwap((await getSwap(db, swapId))!, name) });
    })
  );

  /** A swap the caller may act on, with the day/state checks every action shares. */
  async function loadSwapFor(db: Queryable, actor: Actor, id: string): Promise<any> {
    const s = await getSwap(db, id);
    if (!s || !swapInScope(actor, s)) throw new RosterError(404, 'NOT_FOUND', 'Swap not found.');
    return s;
  }

  api.post(
    '/api/roster/swaps/:id/accept',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (actor.role !== 'agent' || s.partner_email !== myEmail(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only the colleague who was asked can accept.');
      if (s.status !== 'awaiting_partner') throw new RosterError(409, 'STATE', 'This swap is no longer waiting for you.');
      if (Date.parse(s.expires_at) <= nowMs) throw new RosterError(409, 'EXPIRED', 'This swap request has expired.');
      const name = nameOf(actor);
      const results = await db.batch([
        {
          text: `UPDATE roster_swap SET status = 'awaiting_tl', partner_confirmed_at = now(), updated_at = now()
                 WHERE id = $1::uuid AND status = 'awaiting_partner' AND partner_email = $2::text AND expires_at > $3::timestamptz RETURNING id::text AS id`,
          params: [s.id, myEmail(actor), iso(nowMs)],
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
                 SELECT $2::text, 'agent', 'swap_accept', partner_entry, partner_email, team_key, partner_day, jsonb_build_object('swapId', id::text)
                 FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND updated_at = now()`,
          params: [s.id, actor.login],
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT team_key, 'swap_approval_needed', $2::text, $3::text FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND updated_at = now()`,
          params: [s.id, `${name(s.requester_email)} and ${name(s.partner_email)} want to swap weekly offs`, `${dayLabel(s.requester_day)} and ${dayLabel(s.partner_day)}. Both agreed. Open Roster to approve.`],
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT requester_email, 'swap_accepted', $2::text, $3::text FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND updated_at = now()`,
          params: [s.id, `${name(s.partner_email)} accepted your swap`, 'It now waits for your TL to approve.'],
        },
      ]);
      if (results[0].length !== 1) throw new RosterError(409, 'STATE', 'This swap changed. Reload and try again.');
      return res.json({ swap: toSwap((await getSwap(db, s.id))!, name) });
    })
  );

  /** Decline (the partner) or cancel (the requester, or a TL's rejection): one open swap to a closed state, with notices. */
  async function closeSwap(db: Queryable, s: any, actor: Actor, to: 'declined' | 'cancelled' | 'rejected', note: string | null, notify: Array<{ to: 'requester' | 'partner'; kind: string; title: string; body: string }>): Promise<boolean> {
    const action = to === 'declined' ? 'swap_decline' : to === 'cancelled' ? 'swap_cancel' : 'swap_reject';
    const stmts: Stmt[] = [
      {
        text: `UPDATE roster_swap SET status = $2::text, decided_by = $3::text, decided_at = now(), decision_note = $4::text, updated_at = now()
               WHERE id = $1::uuid AND status IN ('awaiting_partner','awaiting_tl') RETURNING id::text AS id`,
        params: [s.id, to, actor.login, note],
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, $4::text, requester_entry, requester_email, team_key, requester_day, jsonb_build_object('swapId', id::text), $5::text
               FROM roster_swap WHERE id = $1::uuid AND status = $6::text AND updated_at = now()`,
        params: [s.id, actor.login, actor.role, action, note, to],
      },
    ];
    for (const n of notify) {
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body)
               SELECT ${n.to === 'requester' ? 'requester_email' : 'partner_email'}, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid AND status = $5::text AND updated_at = now()`,
        params: [s.id, n.kind, n.title, n.body, to],
      });
    }
    const results = await db.batch(stmts);
    return results[0].length === 1;
  }

  api.post(
    '/api/roster/swaps/:id/decline',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (actor.role !== 'agent' || s.partner_email !== myEmail(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only the colleague who was asked can decline.');
      if (s.status !== 'awaiting_partner') throw new RosterError(409, 'STATE', 'This swap is no longer waiting for you.');
      const name = nameOf(actor);
      const ok = await closeSwap(db, s, actor, 'declined', clean(req.body?.note, 300, 'The note'), [
        { to: 'requester', kind: 'swap_declined', title: `${name(s.partner_email)} declined your swap`, body: `Your weekly off on ${dayLabel(s.requester_day)} stays as it is.` },
      ]);
      if (!ok) throw new RosterError(409, 'STATE', 'This swap changed. Reload and try again.');
      return res.json({ swap: toSwap((await getSwap(db, s.id))!, name) });
    })
  );

  api.post(
    '/api/roster/swaps/:id/cancel',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (actor.role !== 'agent' || s.requester_email !== myEmail(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only the agent who asked can cancel the request.');
      if (!isOpenSwap(s.status)) throw new RosterError(409, 'STATE', 'This swap is already closed.');
      const name = nameOf(actor);
      const ok = await closeSwap(db, s, actor, 'cancelled', null, [
        { to: 'partner', kind: 'swap_cancelled', title: `${name(s.requester_email)} cancelled the swap request`, body: `Your weekly off on ${dayLabel(s.partner_day)} stays as it is.` },
      ]);
      if (!ok) throw new RosterError(409, 'STATE', 'This swap changed. Reload and try again.');
      return res.json({ swap: toSwap((await getSwap(db, s.id))!, name) });
    })
  );

  api.post(
    '/api/roster/swaps/:id/decision',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, 'FORBIDDEN', 'Only a TL or manager can approve or reject a swap.');
      const db = needDb();
      const nowMs = clock();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (s.status !== 'awaiting_tl') throw new RosterError(409, 'STATE', s.status === 'awaiting_partner' ? 'The colleague has not accepted yet.' : 'This swap has already been decided.');
      if (!canChangeDay(s.requester_day, actor.role, nowMs) || !canChangeDay(s.partner_day, actor.role, nowMs)) {
        throw new RosterError(409, 'CUTOFF', 'One of the days has started, so this swap can no longer be decided.');
      }
      if (Date.parse(s.expires_at) <= nowMs) throw new RosterError(409, 'EXPIRED', 'This swap request has expired.');
      const decision = String(req.body?.decision ?? '');
      const note = clean(req.body?.note, 300, 'The note');
      const name = nameOf(actor);
      const when = `${dayLabel(s.requester_day)} and ${dayLabel(s.partner_day)}`;

      if (decision === 'reject') {
        if (!note) throw new RosterError(400, 'NOTE_REQUIRED', 'Say why you are rejecting this swap.');
        const ok = await closeSwap(db, s, actor, 'rejected', note, [
          { to: 'requester', kind: 'swap_rejected', title: 'Swap not approved', body: `Your swap (${when}) was not approved: ${note}` },
          { to: 'partner', kind: 'swap_rejected', title: 'Swap not approved', body: `The swap (${when}) was not approved: ${note}` },
        ]);
        if (!ok) throw new RosterError(409, 'STATE', 'This swap has already been decided.');
        return res.json({ swap: toSwap((await getSwap(db, s.id))!, name) });
      }
      if (decision !== 'approve') throw new RosterError(400, 'BAD_REQUEST', 'decision must be approve or reject.');

      // Apply: both weekly offs trade places in one transaction, after checking that nothing changed since the request
      const results = await db.batch([
        ...lockDays(s.team_key, s.requester_day, s.partner_day),
        {
          text: `UPDATE roster_swap s SET status = 'applied', decided_by = $2::text, decided_at = now(), decision_note = $3::text, updated_at = now()
                 WHERE s.id = $1::uuid AND s.status = 'awaiting_tl' AND s.expires_at > $4::timestamptz
                   AND (SELECT count(*) FROM roster_entry e WHERE e.id = s.requester_entry AND e.agent_email = s.requester_email AND e.kind = 'WO' AND e.status = 'approved' AND e.cancel_requested_at IS NULL AND e.day = s.requester_day) = 1
                   AND (SELECT count(*) FROM roster_entry e WHERE e.id = s.partner_entry AND e.agent_email = s.partner_email AND e.kind = 'WO' AND e.status = 'approved' AND e.cancel_requested_at IS NULL AND e.day = s.partner_day) = 1
                   AND NOT EXISTS (SELECT 1 FROM roster_entry e WHERE e.agent_email = s.requester_email AND e.day = s.partner_day AND e.status IN ('pending','approved') AND e.id <> s.requester_entry)
                   AND NOT EXISTS (SELECT 1 FROM roster_entry e WHERE e.agent_email = s.partner_email AND e.day = s.requester_day AND e.status IN ('pending','approved') AND e.id <> s.partner_entry)
                 RETURNING s.id::text AS id`,
          params: [s.id, actor.login, note, iso(nowMs)],
        },
        ...tradeStmts(s.id, actor, note),
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT requester_email, 'swap_applied', 'Swap approved', 'Your weekly off is now on ' || partner_day::text || '.' FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()`,
          params: [s.id],
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT partner_email, 'swap_applied', 'Swap approved', 'Your weekly off is now on ' || requester_day::text || '.' FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()`,
          params: [s.id],
        },
      ]);
      if (results[lockDays(s.team_key, s.requester_day, s.partner_day).length][0] === undefined) {
        // Something changed since the request (a weekly off was cancelled, revoked or covered by another entry)
        const stale = 'One of the weekly offs changed after the request was made, so the swap could not be applied.';
        await db.batch([
          { text: `UPDATE roster_swap SET status = 'failed', fail_reason = $2::text, updated_at = now() WHERE id = $1::uuid AND status = 'awaiting_tl'`, params: [s.id, stale] },
          {
            text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                   SELECT $2::text, $3::text, 'swap_fail', requester_entry, requester_email, team_key, requester_day, jsonb_build_object('swapId', id::text), $4::text
                   FROM roster_swap WHERE id = $1::uuid AND status = 'failed' AND updated_at = now()`,
            params: [s.id, actor.login, actor.role, stale],
          },
        ]);
        const fresh = await getSwap(db, s.id);
        if (fresh?.status === 'failed') {
          await notifyBoth(db, s.id, 'swap_failed', 'Swap could not be applied', `${when}: ${stale}`);
          throw new RosterError(409, 'SWAP_STALE', stale);
        }
        throw new RosterError(409, 'STATE', 'This swap has already been decided.');
      }
      return res.json({ swap: toSwap((await getSwap(db, s.id))!, name) });
    })
  );

  // ------------------------------------------------------------------ in-app inbox

  api.get(
    '/api/notifications',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      if (!actor.inboxKeys.length) return res.json({ items: [], unread: 0 });
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
      const rows = await db.query(
        `SELECT id, kind, title, body, entry_id::text AS entry_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at, read_at IS NOT NULL AS read
         FROM app_notification WHERE recipient = ANY($1::text[]) ORDER BY created_at DESC, id DESC LIMIT $2::int`,
        [actor.inboxKeys, limit]
      );
      const items: RosterNotificationDTO[] = rows.map((r) => ({ id: Number(r.id), kind: r.kind, title: r.title, body: r.body, entryId: r.entry_id, createdAt: r.created_at, read: Boolean(r.read) }));
      return res.json({ items, unread: await unreadCount(db, actor.inboxKeys) });
    })
  );

  // ------------------------------------------------------------------ web push

  api.get(
    '/api/push/config',
    route(async (req, res) => {
      await ctx.authenticate(req);
      return res.json({ enabled: pushConfigured(), publicKey: pushConfigured() ? pushPublicKey() : '' });
    })
  );

  api.post(
    '/api/push/subscribe',
    route(async (req, res) => {
      const actor = (await resolveActor(req)) as Actor;
      const db = needDb();
      const sub = req.body?.subscription;
      const endpoint = String(sub?.endpoint || '');
      const p256dh = String(sub?.keys?.p256dh || '');
      const auth = String(sub?.keys?.auth || '');
      if (!endpoint.startsWith('https://') || endpoint.length > 2048 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
        throw new RosterError(400, 'BAD_SUBSCRIPTION', 'That notification address is not valid.');
      }
      await db.query(
        `INSERT INTO push_subscription (endpoint, p256dh, auth, login_email, keys, user_agent)
         VALUES ($1::text, $2::text, $3::text, $4::text, $5::text[], $6::text)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, login_email = EXCLUDED.login_email,
           keys = EXCLUDED.keys, user_agent = EXCLUDED.user_agent, failed_count = 0, last_seen_at = now()`,
        [endpoint, p256dh, auth, norm(actor.login), actor.inboxKeys, String(req.headers['user-agent'] || '').slice(0, 200)]
      );
      return res.json({ ok: true, receives: actor.inboxKeys.length > 0 });
    })
  );

  api.post(
    '/api/push/unsubscribe',
    route(async (req, res) => {
      const actor = (await resolveActor(req)) as Actor;
      const db = needDb();
      await db.query(`DELETE FROM push_subscription WHERE endpoint = $1::text AND login_email = $2::text`, [String(req.body?.endpoint || ''), norm(actor.login)]);
      return res.json({ ok: true });
    })
  );

  api.post(
    '/api/push/test',
    route(async (req, res) => {
      const actor = (await resolveActor(req)) as Actor;
      const db = needDb();
      if (!pushConfigured()) throw new RosterError(503, 'PUSH_OFF', 'Notifications are not set up on the server yet.');
      return res.json({ ok: true, reached: await sendTestPush(db, norm(actor.login)) });
    })
  );

  // Super Admin: see the devices registered on this account and send any message to them
  api.get(
    '/api/admin/push/status',
    route(async (req, res) => {
      const actor = (await resolveActor(req)) as Actor;
      if (actor.role !== 'superAdmin') throw new RosterError(403, 'FORBIDDEN', 'Super Admin only.');
      const db = needDb();
      return res.json({ configured: pushConfigured(), devices: await listDevices(db, norm(actor.login)) });
    })
  );

  api.post(
    '/api/admin/push/test',
    route(async (req, res) => {
      const actor = (await resolveActor(req)) as Actor;
      if (actor.role !== 'superAdmin') throw new RosterError(403, 'FORBIDDEN', 'Super Admin only.');
      const db = needDb();
      if (!pushConfigured()) throw new RosterError(503, 'PUSH_OFF', 'Notifications are not set up on the server yet. Add the VAPID keys in Vercel and redeploy.');
      const title = String(req.body?.title || '').trim().slice(0, 80) || 'Test notification';
      const body = String(req.body?.body || '').trim().slice(0, 200) || 'This is a test from the Super Admin panel.';
      const out = await sendPushToLogin(db, norm(actor.login), { title, body, kind: 'test', url: '/' });
      return res.json({ ok: true, ...out });
    })
  );

  api.post(
    '/api/notifications/read',
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      if (!actor.inboxKeys.length) return res.json({ ok: true });
      const ids: number[] | null = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : null;
      await db.query(
        ids
          ? `UPDATE app_notification SET read_at = now() WHERE recipient = ANY($1::text[]) AND read_at IS NULL AND id = ANY($2::bigint[])`
          : `UPDATE app_notification SET read_at = now() WHERE recipient = ANY($1::text[]) AND read_at IS NULL`,
        ids ? [actor.inboxKeys, ids] : [actor.inboxKeys]
      );
      return res.json({ ok: true });
    })
  );
}
