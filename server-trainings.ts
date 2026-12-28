/**
 * Trainings API: PKTs (product knowledge tests).
 *
 * Trainers (AppConfig.trainers, and the Super Admin) upload a PKT as a CSV; agents in its audience take it once,
 * timed; leaving the page submits it (the screen reports that; an attempt nobody submitted is finished when its time
 * is up). Start, submit and upload may be repeated safely after a lost connection. Marks: 1 per question; an MCQ needs the right option, a paragraph every keyword. Agents are reminded
 * at most every 6 hours about PKTs still to do, through the same inbox and push as the roster.
 *
 * Tables: training_pkt, training_question, training_attempt, training_reminder (migration 018), in the roster
 * database. Agents never receive answers or keywords.
 */
import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import { getRosterDb, Queryable, Stmt } from './server-roster-db';
import type { RosterContext } from './server-roster';
import { isAgentOfTl } from './server-scope';
import { dispatchPendingPushes, pushConfigured } from './server-push';
import { normalizeEmail } from './src/shared/incentive';
import { isTestAgentIdentifier } from './src/shared/leaderboard';
import { istDay } from './src/shared/roster';
import type { AgentRecord, AppConfig } from './src/shared/types';
import {
  AgentPktDTO,
  PktAttemptDTO,
  PktDrillRow,
  PktHeader,
  PktStatus,
  PktSummaryDTO,
  PKT_REMINDER_HOURS,
  checkPktMeta,
  inPktAudience,
  PKT_MAX_SELECTED,
  markAnswer,
  parsePktCsv,
  pktAgentType,
} from './src/shared/trainings';

class TrainingError extends Error {
  constructor(public status: number, message: string, public details?: string[]) {
    super(message);
  }
}

const norm = (s: unknown) => normalizeEmail(s);
const isTestAgent = (a: AgentRecord) => Boolean(a.isTest) || isTestAgentIdentifier(a.officialEmail, a.name);
const iso = (v: any) => (v ? new Date(v).toISOString() : null);
/** A few seconds' grace for answers sent as the time runs out (network delay). */
const GRACE_MS = 20000;
/** A repeated "start" (its first answer never arrived) gets the same attempt back for this long, while nothing is answered. */
const START_REPLAY_MS = 2 * 60000;

let clock: () => number = () => Date.now();
/** Tests move the clock. */
export function setTrainingClockForTests(fn: (() => number) | null): void {
  clock = fn ?? (() => Date.now());
}

interface Who {
  email: string;
  name: string;
  role: 'superAdmin' | 'manager' | 'tl' | 'agent' | 'trainer';
  trainer: boolean;
  agent?: AgentRecord;
  /** agents this person may see in the drilldown */
  members: AgentRecord[];
  everyone: AgentRecord[];
  appConfig: AppConfig;
}

let tick: ((appConfig: AppConfig) => Promise<void>) | null = null;
/** Sends due PKT reminders (at most every 10 minutes per server). Called on sign-in and by the Trainings routes. */
export async function pktReminderTick(appConfig: AppConfig): Promise<void> {
  try {
    await tick?.(appConfig);
  } catch (err: any) {
    console.error('[trainings] reminders failed:', err?.message || err);
  }
}

export function registerTrainingRoutes(api: Express, ctx: RosterContext): void {
  const route =
    (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
    (req: Request, res: Response, next: NextFunction) => {
      fn(req, res).catch((err: any) => {
        if (err instanceof TrainingError) return res.status(err.status).json({ error: err.message, errors: err.details });
        if (err && typeof err.status === 'number' && err.message) return res.status(err.status).json({ error: err.message });
        next(err);
      });
    };

  const needDb = async (): Promise<Queryable> => {
    const db = getRosterDb();
    if (!db) throw new TrainingError(503, 'Trainings are temporarily unavailable.');
    const ok = (await db.query(`SELECT to_regclass('training_pkt') IS NOT NULL AS ok`))[0]?.ok;
    if (!ok) throw new TrainingError(503, 'Trainings are not set up yet (the database update has not run).');
    return db;
  };

  async function who(req: Request): Promise<Who> {
    const user = await ctx.authenticate(req);
    const { appConfig } = await ctx.ensureSeedData();
    const identity = await ctx.identify(user.email, appConfig);
    const listed = (appConfig.trainers || []).map(norm).includes(norm(user.email));
    const trainer = listed || identity?.role === 'superAdmin';
    if (!identity && !trainer) throw new TrainingError(403, 'Access denied.');
    const cycleId = appConfig.activeCycleId;
    const excluded = await ctx.getExcludedEmails(cycleId);
    let everyone = (await ctx.loadAgents(cycleId)).filter((a) => !excluded.has(norm(a.officialEmail)));
    if (!appConfig.testMode) everyone = everyone.filter((a) => !isTestAgent(a));
    const role = (identity?.role as Who['role']) || 'trainer';
    const base = { email: norm(user.email), name: user.name || identity?.access?.name || user.email, role, trainer, everyone, appConfig };
    if (role === 'agent') {
      const agent = everyone.find((a) => norm(a.officialEmail) === norm(identity?.access?.officialEmail));
      if (!agent) throw new TrainingError(403, 'Your agent record was not found.');
      return { ...base, agent, members: [agent] };
    }
    if (role === 'tl') return { ...base, members: everyone.filter((a) => isAgentOfTl(a, user.email, identity?.access)) };
    return { ...base, members: everyone };
  }

  const assigned = (pkt: any, a: AgentRecord) => inPktAudience(pkt.audience, { officialEmail: norm(a.officialEmail), agentType: a.agentType, location: a.location });

  /** Selected agents must be agents the trainer can see (official emails, deduplicated). */
  const cleanSelected = (w: Who, raw: unknown): string[] => {
    const known = new Map(w.everyone.map((a) => [norm(a.officialEmail), a]));
    const list = [...new Set((Array.isArray(raw) ? raw : []).map((e) => norm(e)).filter(Boolean))];
    const unknown = list.filter((e) => !known.has(e));
    if (unknown.length) throw new TrainingError(400, `Not found among the agents: ${unknown.slice(0, 10).join(', ')}.`);
    if (list.length > PKT_MAX_SELECTED) throw new TrainingError(400, `At most ${PKT_MAX_SELECTED} selected agents.`);
    return list;
  };

  const header = (p: any): PktHeader => ({
    id: Number(p.id),
    topic: p.topic,
    pktDate: p.pkt_date,
    dueDate: p.due_date,
    durationMin: p.duration_min,
    questionCount: p.question_count,
    passingMarks: p.passing_marks,
  });
  const PKT_COLS = `id, topic, pkt_date::text AS pkt_date, due_date::text AS due_date, duration_min, passing_marks, question_count, audience, status, created_by, created_at`;
  const ATT_COLS = `pkt_id, agent_email, started_at, ends_at, submitted_at, submit_reason, answers, score, passed`;

  /** Finishes an attempt (once): marks it and records how it ended. Returns the finished row, or null if it was already finished. */
  async function finish(db: Queryable, pktId: number, email: string, reason: 'submitted' | 'left_page' | 'time_up', extra?: Record<string, string>): Promise<any | null> {
    const qs = await db.query(`SELECT q_no, kind, answer, keywords FROM training_question WHERE pkt_id = $1`, [pktId]);
    const att = (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [pktId, email]))[0];
    if (!att || att.submitted_at) return null;
    const answers = { ...(att.answers || {}), ...(extra || {}) };
    const score = qs.reduce((s: number, q: any) => s + markAnswer({ kind: q.kind, answer: q.answer, keywords: q.keywords || [] }, answers[String(q.q_no)]), 0);
    const pkt = (await db.query(`SELECT passing_marks FROM training_pkt WHERE id = $1`, [pktId]))[0];
    const rows = await db.query(
      `UPDATE training_attempt SET submitted_at = now(), submit_reason = $3, answers = $4::jsonb, score = $5, passed = $6
       WHERE pkt_id = $1 AND agent_email = $2 AND submitted_at IS NULL RETURNING ${ATT_COLS}`,
      [pktId, email, reason, JSON.stringify(answers), score, score >= Number(pkt?.passing_marks ?? 0)]
    );
    return rows[0] ?? null;
  }

  /** Attempts whose time ran out are finished on read, with what was saved. */
  async function finishOverdue(db: Queryable, rows: any[], nowMs: number): Promise<void> {
    for (const a of rows) {
      if (!a.submitted_at && new Date(a.ends_at).getTime() + GRACE_MS < nowMs) {
        const done = await finish(db, Number(a.pkt_id), a.agent_email, 'time_up');
        if (done) Object.assign(a, done);
      }
    }
  }

  const statusOf = (p: any, att: any | undefined, today: string): PktStatus => {
    if (att?.submitted_at) return 'completed';
    if (att) return 'in_progress';
    if (p.status === 'withdrawn') return 'withdrawn';
    if (today < p.pkt_date) return 'upcoming';
    if (today > p.due_date) return 'missed';
    return 'open';
  };

  // ------------------------------------------------------------------ reminders (every 6 hours at most)

  let lastRun = 0;
  tick = async (appConfig: AppConfig) => {
    const nowMs = clock();
    if (nowMs - lastRun < 10 * 60000 && nowMs >= lastRun) return;
    lastRun = nowMs;
    const db = getRosterDb();
    if (!db) return;
    if (!(await db.query(`SELECT to_regclass('training_pkt') IS NOT NULL AS ok`))[0]?.ok) return;
    const today = istDay(nowMs);
    const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE status = 'active' AND pkt_date <= $1::date AND due_date >= $1::date`, [today]);
    if (!pkts.length) return;
    const ids = pkts.map((p) => Number(p.id));
    const started = new Set((await db.query(`SELECT pkt_id, agent_email FROM training_attempt WHERE pkt_id = ANY($1::bigint[])`, [ids])).map((r) => `${r.pkt_id}|${r.agent_email}`));
    const last = new Map((await db.query(`SELECT agent_email, last_sent_at FROM training_reminder`)).map((r) => [r.agent_email, new Date(r.last_sent_at).getTime()]));
    const cycleId = appConfig.activeCycleId;
    const excluded = await ctx.getExcludedEmails(cycleId);
    let agents = (await ctx.loadAgents(cycleId)).filter((a) => !excluded.has(norm(a.officialEmail)));
    if (!appConfig.testMode) agents = agents.filter((a) => !isTestAgent(a));
    const stmts: Stmt[] = [];
    for (const a of agents) {
      const email = norm(a.officialEmail);
      const due = pkts.filter((p) => assigned(p, a) && !started.has(`${p.id}|${email}`));
      if (!due.length) continue;
      const sent = last.get(email);
      if (sent !== undefined && nowMs - sent < PKT_REMINDER_HOURS * 3600000) continue;
      const list = due.map((p) => `PKT ${p.id} "${p.topic}" (due ${p.due_date})`).join('; ');
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'pkt_reminder', $2::text, $3::text)`,
        params: [email, due.length === 1 ? 'A PKT is waiting for you' : `${due.length} PKTs are waiting for you`, `Please complete ${list} in the Trainings tab.`],
      });
      stmts.push({
        text: `INSERT INTO training_reminder (agent_email, last_sent_at) VALUES ($1::text, $2::timestamptz) ON CONFLICT (agent_email) DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at`,
        params: [email, new Date(nowMs).toISOString()],
      });
    }
    if (stmts.length) {
      await db.batch(stmts);
      if (pushConfigured()) await dispatchPendingPushes(db);
    }
  };

  // ------------------------------------------------------------------ status (tab badge)

  api.get(
    '/api/trainings/status',
    route(async (req, res) => {
      const w = await who(req);
      await pktReminderTick(w.appConfig);
      const db = getRosterDb();
      let pending = 0;
      if (w.agent && db && (await db.query(`SELECT to_regclass('training_pkt') IS NOT NULL AS ok`))[0]?.ok) {
        const today = istDay(clock());
        const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE status = 'active' AND pkt_date <= $1::date AND due_date >= $1::date`, [today]);
        const done = new Set((await db.query(`SELECT pkt_id FROM training_attempt WHERE agent_email = $1`, [norm(w.agent.officialEmail)])).map((r) => String(r.pkt_id)));
        pending = pkts.filter((p) => assigned(p, w.agent!) && !done.has(String(p.id))).length;
      }
      return res.json({ trainer: w.trainer, role: w.role, pending });
    })
  );

  // ------------------------------------------------------------------ agents

  api.get(
    '/api/trainings/me',
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, 'Only agents take PKTs.');
      const db = await needDb();
      const nowMs = clock();
      const today = istDay(nowMs);
      const email = norm(w.agent.officialEmail);
      const atts = await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE agent_email = $1`, [email]);
      // Only an attempt whose time is over is finished here. Reading the list never ends a running one: the list can be
      // read again while the test is open (a second device, a refresh). The browser that left a test submits it itself.
      await finishOverdue(db, atts, nowMs);
      const byPkt = new Map(atts.map((a) => [String(a.pkt_id), a]));
      const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt ORDER BY id DESC`);
      const items: AgentPktDTO[] = pkts
        .filter((p) => assigned(p, w.agent!) && (p.status === 'active' || byPkt.has(String(p.id))))
        .map((p) => {
          const a = byPkt.get(String(p.id));
          return { ...header(p), status: statusOf(p, a, today), score: a?.score ?? undefined, passed: a?.passed ?? undefined, submittedAt: iso(a?.submitted_at), submitReason: a?.submit_reason ?? null };
        });
      await pktReminderTick(w.appConfig);
      return res.json({ today, agent: email, items });
    })
  );

  api.post(
    '/api/trainings/:id/start',
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, 'Only agents take PKTs.');
      const db = await needDb();
      const id = Number(req.params.id);
      const nowMs = clock();
      const today = istDay(nowMs);
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [id]))[0];
      if (!p || p.status !== 'active' || !assigned(p, w.agent)) throw new TrainingError(404, 'PKT not found.');
      if (today < p.pkt_date) throw new TrainingError(409, `This PKT opens on ${p.pkt_date}.`);
      if (today > p.due_date) throw new TrainingError(409, 'The due date of this PKT has passed.');
      const email = norm(w.agent.officialEmail);
      const qs = await db.query(`SELECT q_no, kind, question, options FROM training_question WHERE pkt_id = $1 ORDER BY q_no`, [id]);
      // Never use up the only attempt on a PKT that has no (or not all) questions
      if (qs.length !== Number(p.question_count)) throw new TrainingError(409, 'This PKT is not complete. Ask your trainer to upload it again.');
      let ends = new Date(nowMs + p.duration_min * 60000).toISOString();
      // One attempt only. A second start is refused, unless it repeats one whose answer was lost on the way
      const ins = await db.query(
        `INSERT INTO training_attempt (pkt_id, agent_email, started_at, ends_at) VALUES ($1, $2, $3::timestamptz, $4::timestamptz) ON CONFLICT DO NOTHING RETURNING pkt_id`,
        [id, email, new Date(nowMs).toISOString(), ends]
      );
      if (!ins.length) {
        const att = (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [id, email]))[0];
        const lost =
          att && !att.submitted_at && nowMs - new Date(att.started_at).getTime() <= START_REPLAY_MS && new Date(att.ends_at).getTime() > nowMs && Object.keys(att.answers || {}).length === 0;
        if (!lost) throw new TrainingError(409, 'You have already taken this PKT. It cannot be taken again.');
        ends = iso(att.ends_at)!; // the clock keeps running from the first start
      }
      const body: PktAttemptDTO = {
        agent: email,
        pkt: header(p),
        questions: qs.map((q) => ({ qNo: q.q_no, kind: q.kind, question: q.question, options: q.kind === 'MCQ' ? q.options : [] })),
        endsAt: ends,
        answers: {},
      };
      res.setHeader('Cache-Control', 'no-store');
      return res.json(body);
    })
  );

  const cleanAnswers = (raw: any): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, v] of Object.entries(raw)) {
      if (!/^\d{1,4}$/.test(k)) continue;
      out[k] = String(v ?? '').slice(0, 5000);
    }
    return out;
  };

  /** Saves answers as the agent goes, so nothing is lost if the attempt ends suddenly. */
  api.put(
    '/api/trainings/:id/answers',
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, 'Only agents take PKTs.');
      const db = await needDb();
      const id = Number(req.params.id);
      const email = norm(w.agent.officialEmail);
      const rows = await db.query(
        `UPDATE training_attempt SET answers = answers || $3::jsonb WHERE pkt_id = $1 AND agent_email = $2 AND submitted_at IS NULL AND ends_at + interval '20 seconds' >= $4::timestamptz RETURNING pkt_id`,
        [id, email, JSON.stringify(cleanAnswers(req.body?.answers)), new Date(clock()).toISOString()]
      );
      if (!rows.length) throw new TrainingError(409, 'This PKT has ended.');
      return res.json({ ok: true });
    })
  );

  api.post(
    '/api/trainings/:id/submit',
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, 'Only agents take PKTs.');
      const db = await needDb();
      const id = Number(req.params.id);
      const email = norm(w.agent.officialEmail);
      // Answers kept on a shared computer are sent again later: they may only count for the agent who gave them
      if (req.body?.agent && norm(req.body.agent) !== email) throw new TrainingError(403, 'These answers belong to another agent.');
      const readAttempt = async () => (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [id, email]))[0];
      const att = await readAttempt();
      if (!att) throw new TrainingError(404, 'You have not started this PKT.');
      const late = new Date(att.ends_at).getTime() + GRACE_MS < clock();
      const asked = req.body?.reason === 'left_page' ? 'left_page' : req.body?.reason === 'time_up' ? 'time_up' : 'submitted';
      // Answers sent after the time (plus a little grace) do not count. Already finished (a repeated submit, or two at
      // once): the saved result is given again, never a second marking
      const done = (await finish(db, id, email, late ? 'time_up' : asked, late ? undefined : cleanAnswers(req.body?.answers))) || (await readAttempt());
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [id]))[0];
      return res.json({ score: done.score, total: p?.question_count, passingMarks: p?.passing_marks, passed: done.passed, reason: done.submit_reason });
    })
  );

  // ------------------------------------------------------------------ trainers, managers and TLs

  const staffOnly = (w: Who) => {
    if (w.role === 'agent') throw new TrainingError(403, 'Staff only.');
  };

  api.get(
    '/api/trainings/pkts',
    route(async (req, res) => {
      const w = await who(req);
      staffOnly(w);
      const db = await needDb();
      const nowMs = clock();
      const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt ORDER BY id DESC`);
      const atts = await db.query(`SELECT ${ATT_COLS} FROM training_attempt`);
      await finishOverdue(db, atts, nowMs);
      const mine = new Set(w.members.map((a) => norm(a.officialEmail)));
      const items: PktSummaryDTO[] = pkts.map((p) => {
        const people = w.members.filter((a) => assigned(p, a));
        const ats = atts.filter((a) => String(a.pkt_id) === String(p.id) && mine.has(a.agent_email));
        return {
          ...header(p),
          status: p.status,
          audience: p.audience,
          createdBy: p.created_by,
          createdAt: iso(p.created_at)!,
          assigned: people.length,
          completed: ats.filter((a) => a.submitted_at).length,
          passed: ats.filter((a) => a.passed).length,
          inProgress: ats.filter((a) => !a.submitted_at).length,
        };
      });
      return res.json({
        items,
        trainer: w.trainer,
        locations: [...new Set(w.everyone.map((a) => a.location).filter(Boolean))].sort(),
        // for the trainer's "selected agents" picker
        agents: w.trainer ? w.everyone.map((a) => ({ email: norm(a.officialEmail), name: a.name, agentType: a.agentType, location: a.location })).sort((x, y) => x.name.localeCompare(y.name)) : [],
      });
    })
  );

  api.post(
    '/api/trainings/pkts',
    route(async (req, res) => {
      const w = await who(req);
      if (!w.trainer) throw new TrainingError(403, 'Only a trainer can upload a PKT.');
      const db = await needDb();
      const b = req.body || {};
      const meta = {
        topic: String(b.topic ?? '').trim(),
        pktDate: String(b.pktDate ?? ''),
        dueDate: String(b.dueDate ?? ''),
        durationMin: Number(b.durationMin),
        audience: {
          types: [...new Set((Array.isArray(b.audience?.types) ? b.audience.types : []).map(pktAgentType).filter(Boolean))] as any[],
          locations: [...new Set((Array.isArray(b.audience?.locations) ? b.audience.locations : []).map((l: any) => String(l).trim()).filter(Boolean))] as string[],
          agents: cleanSelected(w, b.audience?.agents),
        },
      };
      const metaErrors = checkPktMeta(meta, istDay(clock()));
      const parsed = parsePktCsv(String(b.csv ?? ''));
      const errors = [...metaErrors, ...(parsed.ok ? [] : parsed.errors)];
      if (errors.length || !parsed.ok) throw new TrainingError(400, `The PKT was not saved. Fix ${errors.length === 1 ? 'this' : `these ${errors.length} things`} and upload again.`, errors);
      const qs = parsed.pkt.questions;
      // The PKT and its questions are saved in one statement: never a live PKT without its questions. The very same PKT
      // that is already live (a double click, or a retry after a lost answer) is not added a second time.
      const same = `p.status = 'active' AND p.created_by = $8::text AND p.topic = $1::text AND p.pkt_date = $2::date AND p.due_date = $3::date
             AND p.duration_min = $4::int AND p.passing_marks = $5::int AND p.question_count = $6::int AND p.audience = $7::jsonb
             AND NOT EXISTS (
               SELECT 1 FROM q LEFT JOIN training_question t ON t.pkt_id = p.id AND t.q_no = q.q_no
               WHERE ROW(t.kind, t.question, t.options, t.answer, t.keywords) IS DISTINCT FROM ROW(q.kind, q.question, q.options, q.answer, q.keywords))`;
      const q = `q AS (SELECT * FROM jsonb_to_recordset($9::jsonb) AS x(q_no int, kind text, question text, options jsonb, answer int, keywords jsonb))`;
      const params = [
        meta.topic, meta.pktDate, meta.dueDate, meta.durationMin, parsed.pkt.passingMarks, qs.length, JSON.stringify(meta.audience), w.email,
        JSON.stringify(qs.map((x) => ({ q_no: x.qNo, kind: x.kind, question: x.question, options: x.options, answer: x.answer, keywords: x.keywords }))),
      ];
      const [, added, saved] = await db.batch([
        { text: `SELECT pg_advisory_xact_lock(hashtext('training_pkt_upload'))` },
        {
          text: `WITH ${q},
             ins AS (
               INSERT INTO training_pkt (topic, pkt_date, due_date, duration_min, passing_marks, question_count, audience, created_by)
               SELECT $1::text, $2::date, $3::date, $4::int, $5::int, $6::int, $7::jsonb, $8::text
               WHERE NOT EXISTS (SELECT 1 FROM training_pkt p WHERE ${same})
               RETURNING id),
             put AS (
               INSERT INTO training_question (pkt_id, q_no, kind, question, options, answer, keywords)
               SELECT ins.id, q.q_no, q.kind, q.question, q.options, q.answer, q.keywords FROM ins, q
               RETURNING q_no)
             SELECT id FROM ins`,
          params,
        },
        { text: `WITH ${q} SELECT ${PKT_COLS} FROM training_pkt p WHERE ${same} ORDER BY id DESC LIMIT 1`, params },
      ]);
      const pkt = saved[0];
      const mcq = qs.filter((x) => x.kind === 'MCQ').length;
      if (!added.length) return res.json({ pkt: header(pkt), mcq, paragraph: qs.length - mcq, already: true });
      console.log(`[trainings] PKT ${pkt.id} "${meta.topic}" uploaded by ${w.email} (${qs.length} questions)`);
      // Its audience is reminded at the next check, not up to 10 minutes (or 6 hours, after another PKT's reminder) later
      const audienceEmails = w.everyone.filter((a) => assigned(pkt, a)).map((a) => norm(a.officialEmail));
      if (audienceEmails.length) await db.query(`DELETE FROM training_reminder WHERE agent_email = ANY($1::text[])`, [audienceEmails]);
      lastRun = 0;
      return res.json({ pkt: header(pkt), mcq, paragraph: qs.length - mcq });
    })
  );

  /** Gives an existing PKT to more agents, as and when needed (for example a new joiner). Each is reminded. */
  api.post(
    '/api/trainings/pkts/:id/agents',
    route(async (req, res) => {
      const w = await who(req);
      if (!w.trainer) throw new TrainingError(403, 'Only a trainer can give a PKT to agents.');
      const db = await needDb();
      const add = cleanSelected(w, req.body?.agents);
      if (!add.length) throw new TrainingError(400, 'Select at least one agent.');
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [Number(req.params.id)]))[0];
      if (!p || p.status !== 'active') throw new TrainingError(404, 'PKT not found or withdrawn.');
      if (p.due_date < istDay(clock())) throw new TrainingError(409, 'The due date of this PKT has passed. Upload it again with new dates.');
      const before = new Set<string>((p.audience?.agents || []).map(norm));
      const fresh = add.filter((e) => !before.has(e));
      const audience = { ...p.audience, agents: [...before, ...fresh] };
      if (audience.agents.length > PKT_MAX_SELECTED) throw new TrainingError(400, `At most ${PKT_MAX_SELECTED} selected agents on one PKT.`);
      await db.query(`UPDATE training_pkt SET audience = $2::jsonb WHERE id = $1`, [p.id, JSON.stringify(audience)]);
      // The newly added agents are reminded at the next check, not up to 6 hours later
      if (fresh.length) await db.query(`DELETE FROM training_reminder WHERE agent_email = ANY($1::text[])`, [fresh]);
      lastRun = 0;
      console.log(`[trainings] PKT ${p.id}: ${fresh.length} agent(s) added by ${w.email}`);
      return res.json({ added: fresh.length, already: add.length - fresh.length });
    })
  );

  /** Takes a wrongly uploaded PKT away from agents who have not taken it (taken ones stay in the results). */
  api.post(
    '/api/trainings/pkts/:id/withdraw',
    route(async (req, res) => {
      const w = await who(req);
      if (!w.trainer) throw new TrainingError(403, 'Only a trainer can withdraw a PKT.');
      const db = await needDb();
      const rows = await db.query(`UPDATE training_pkt SET status = 'withdrawn' WHERE id = $1 AND status = 'active' RETURNING id`, [Number(req.params.id)]);
      if (!rows.length) throw new TrainingError(404, 'PKT not found or already withdrawn.');
      return res.json({ ok: true });
    })
  );

  api.get(
    '/api/trainings/pkts/:id/drilldown',
    route(async (req, res) => {
      const w = await who(req);
      staffOnly(w);
      const db = await needDb();
      const nowMs = clock();
      const today = istDay(nowMs);
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [Number(req.params.id)]))[0];
      if (!p) throw new TrainingError(404, 'PKT not found.');
      const atts = await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1`, [p.id]);
      await finishOverdue(db, atts, nowMs);
      const byEmail = new Map(atts.map((a) => [a.agent_email, a]));
      const tlName = (a: AgentRecord) => a.tlOfficialEmail || a.tlPersonalEmail || '';
      const people = w.members.filter((a) => assigned(p, a) || byEmail.has(norm(a.officialEmail)));
      const rows: PktDrillRow[] = people
        .map((a) => {
          const at = byEmail.get(norm(a.officialEmail));
          const score = at?.submitted_at ? Number(at.score) : null;
          return {
            agentEmail: norm(a.officialEmail),
            agentName: a.name,
            agentType: a.agentType,
            location: a.location,
            tl: tlName(a),
            status: statusOf(p, at, today),
            score,
            total: p.question_count,
            pct: score === null ? null : Math.round((score / p.question_count) * 1000) / 10,
            passed: at?.submitted_at ? Boolean(at.passed) : null,
            startedAt: iso(at?.started_at),
            submittedAt: iso(at?.submitted_at),
            submitReason: at?.submit_reason ?? null,
          };
        })
        .sort((x, y) => x.agentName.localeCompare(y.agentName));
      return res.json({ pkt: { ...header(p), status: p.status, audience: p.audience }, rows });
    })
  );

  /** One agent's answers to a PKT, with the right answers and marks (staff only; a TL only for their team). */
  api.get(
    '/api/trainings/pkts/:id/answers',
    route(async (req, res) => {
      const w = await who(req);
      staffOnly(w);
      const db = await needDb();
      const email = norm(String(req.query.agent ?? ''));
      if (!w.members.some((a) => norm(a.officialEmail) === email)) throw new TrainingError(404, 'Agent not found.');
      const id = Number(req.params.id);
      const at = (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [id, email]))[0];
      if (!at || !at.submitted_at) throw new TrainingError(404, 'This agent has not finished the PKT.');
      const qs = await db.query(`SELECT q_no, kind, question, options, answer, keywords FROM training_question WHERE pkt_id = $1 ORDER BY q_no`, [id]);
      const items = qs.map((q) => {
        const given = at.answers?.[String(q.q_no)] ?? '';
        return { qNo: q.q_no, kind: q.kind, question: q.question, options: q.options, answer: q.answer, keywords: q.keywords, given, mark: markAnswer({ kind: q.kind, answer: q.answer, keywords: q.keywords || [] }, given) };
      });
      return res.json({ items, score: at.score, passed: at.passed, reason: at.submit_reason });
    })
  );
}
