import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { adminDb, resetBackendForTests } from '../server-firebase-admin';
import { ensureSeedData } from '../server-import';
import { createApiApp } from '../server-routes';
import { setRawSheetFetchForTests } from '../server-raw-data';
import { setRosterDbForTests } from '../server-roster-db';
import { setRosterClockForTests } from '../server-roster';
import { setPushSenderForTests } from '../server-push';
import { matchTotp, totpCode, totpStep } from '../server-totp';
import { check, section } from './harness';
import { saveTeamOps } from '../server-team-ops';
import { attendanceMark } from '../src/shared/roster';
import { setTrainingClockForTests } from '../server-trainings';
import { PKT_GROUPS, inPktAudience, pktGroupAudience } from '../src/shared/trainings';
import { createTestRosterDb } from './pglite';

// A token is just "test:<email>:<name>". The fake verifier stands in for Firebase Admin.
const tok = (email: string, name = email.split('@')[0]) => `test:${email}:${name}`;
const fakeVerify = async (token: string) => {
  const parts = token.split(':');
  if (parts[0] !== 'test' || !parts[1]) throw new Error('bad test token');
  return { email: parts[1], name: parts[2], email_verified: true };
};

/** An IST wall-clock moment as a UTC timestamp. */
const ist = (day: string, h = 0, m = 0) => Date.parse(day + 'T00:00:00Z') + (h * 60 + m) * 60000 - 330 * 60000;

const L = {
  admin: 'agha.h489@gmail.com',
  manager: 'roster.manager@gmail.com',
  tlA: 'tl.a.login@gmail.com',
  tlB: 'tl.b.login@gmail.com',
  tlC: 'tl.c.login@gmail.com',
  stranger: 'nobody.at.all@gmail.com',
};
const A = (i: number) => ({ official: `a${i}@co.in`, login: `a${i}.login@gmail.com`, name: `Agent ${i}` });
const B = (i: number) => ({ official: `b${i}@co.in`, login: `b${i}.login@gmail.com`, name: `Store ${i}` });
const TEAM_A = 'tl.a@x.in';
const TEAM_B = 'tl.b@x.in';
const TEAM_C = 'tl.c@x.in';
const C = (i: number) => ({ official: `c${i}@co.in`, login: `c${i}.login@gmail.com`, name: `Caller ${i}` });

function row(o: Record<string, any>) {
  return {
    Date: '2026-10-01', Month: 'Oct-26', Agent_Name: '', Agent_Email_Official: '', Agent_Email_Personal: '', Agent_Location: 'Dighe',
    Agent_Tier: 'HO Callers', Count_of_Orders: 4, Sales: 200000, Average_Order_Value: 50000, Unique_Connects: 150, Talk_Time_Minutes: 183,
    TL_Official_Email: TEAM_A, TL_Personal_Email: L.tlA, Store_Visits_Booked: 3, Store_Visits_Attributed: 3, Day: 1, Inbound_Calls: '', Avg_TT_per_day: '', ...o,
  };
}

function rows() {
  const out: any[] = [];
  for (let d = 1; d <= 2; d++) {
    const Date = `2026-10-0${d}`;
    for (let i = 1; i <= 6; i++) out.push(row({ Date, Agent_Name: A(i).name, Agent_Email_Official: A(i).official, Agent_Email_Personal: A(i).login }));
    for (let i = 1; i <= 2; i++) {
      out.push(row({ Date, Agent_Name: B(i).name, Agent_Email_Official: B(i).official, Agent_Email_Personal: B(i).login, Agent_Location: 'Andheri', Agent_Tier: 'Store Callers', TL_Official_Email: TEAM_B, TL_Personal_Email: L.tlB }));
    }
  }
  // Team C (swap scenarios): c1, c2, c3, c5 are HO callers in Dighe; c4 is a Store caller in Andheri, under the same TL
  for (let d = 1; d <= 2; d++) {
    const Date = `2026-10-0${d}`;
    for (const i of [1, 2, 3, 5]) out.push(row({ Date, Agent_Name: C(i).name, Agent_Email_Official: C(i).official, Agent_Email_Personal: C(i).login, TL_Official_Email: TEAM_C, TL_Personal_Email: L.tlC }));
    out.push(row({ Date, Agent_Name: C(4).name, Agent_Email_Official: C(4).official, Agent_Email_Personal: C(4).login, Agent_Location: 'Andheri', Agent_Tier: 'Store Callers', TL_Official_Email: TEAM_C, TL_Personal_Email: L.tlC }));
  }
  return out;
}

export async function runRosterTests() {
  const savedManagerEmails = process.env.MANAGER_EMAILS;
  const savedDbUrl = process.env.DATABASE_URL;
  delete process.env.MANAGER_EMAILS;
  delete process.env.DATABASE_URL;
  delete process.env.TOTP_ENC_KEY;
  process.env.DB_MODE = 'local';
  process.env.DB_LOCAL_FILE = 'none';
  process.env.SYNC_KEY = 'sync-key-for-tests-1234567890';
  delete process.env.GEMINI_API_KEY;
  resetBackendForTests();
  setRawSheetFetchForTests((async () => new Response('"Order ID","Order Value","Agent"\n', { status: 200, headers: { 'content-type': 'text/csv' } })) as typeof fetch);

  const rosterDb = await createTestRosterDb();
  setRosterDbForTests(rosterDb);
  let now = ist('2026-11-18', 10, 0); // Wednesday
  setRosterClockForTests(() => now);
  setTrainingClockForTests(() => now);

  const app = createApiApp({ verifyIdToken: fakeVerify });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, opts: { token?: string; body?: any; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch (_e) { /* not json */ }
    return { status: res.status, json, text };
  };
  let n = 0;
  const rid = () => `req-${String(++n).padStart(8, '0')}`;
  const bookRaw = (login: string, day: string, kind: 'WO' | 'PL' = 'WO', extra: Record<string, any> = {}) =>
    call('POST', '/api/roster/entries', { token: tok(login), body: { day, kind, requestId: rid(), ...extra } });
  const book = bookRaw;
  const asAgent = (i: number) => A(i).login;
  const msg = (r: { json: any }) => `${r.json?.code || ''} ${r.json?.error || ''}`;

  try {
    // ------------------------------------------------------------------
    section('rostering: setup, the switch and the pilot');
    let r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: rows() } });
    check('sync: 13 agents in three teams', r.status === 200 && r.json.agents === 13, r.text.slice(0, 200));
    await call('POST', '/api/admin/config', { token: tok(L.admin), body: { managers: [L.manager] } });

    r = await call('GET', '/api/roster/status');
    check('status without a token: 401', r.status === 401);
    r = await call('GET', '/api/roster/status', { token: tok(L.stranger) });
    check('status for a stranger: not enabled, no error', r.status === 200 && r.json.enabled === false, r.text);
    r = await call('GET', '/api/roster/status', { token: tok(asAgent(1)) });
    check('switched off by default: the agent does not get the tab', r.status === 200 && r.json.enabled === false, r.text);
    r = await book(asAgent(1), '2026-11-19');
    check('switched off: booking is refused (404 ROSTER_OFF)', r.status === 404 && r.json.code === 'ROSTER_OFF', r.text);

    r = await call('POST', '/api/admin/config', { token: tok(asAgent(1)), body: { roster: { enabled: true } } });
    check('an agent cannot switch rostering on (403)', r.status === 403);
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { roster: { enabled: true, pilotTeams: [TEAM_A] } } });
    check('the Super Admin switches it on for one pilot team', r.status === 200 && r.json.config.roster.enabled === true && r.json.config.roster.pilotTeams[0] === TEAM_A, r.text.slice(0, 300));
    const st = async (login: string) => (await call('GET', '/api/roster/status', { token: tok(login) })).json;
    check('pilot: team A agent and TL get it; team B and its TL do not',
      (await st(asAgent(1))).enabled === true && (await st(L.tlA)).enabled === true && (await st(B(1).login)).enabled === false && (await st(L.tlB)).enabled === false);
    check('managers and the Super Admin always get it', (await st(L.manager)).enabled === true && (await st(L.admin)).role === 'superAdmin');
    r = await book(B(1).login, '2026-11-19');
    check('a team outside the pilot cannot book (404)', r.status === 404, r.text);

    setRosterDbForTests(null);
    r = await call('GET', '/api/roster/status', { token: tok(asAgent(1)) });
    check('no roster database: the tab is shown as unavailable', r.json?.enabled === true && r.json?.unavailable === true, r.text);
    r = await book(asAgent(1), '2026-11-19');
    check('no roster database: 503, and the rest of the app is untouched', r.status === 503 && r.json.code === 'ROSTER_DB_UNAVAILABLE', r.text);
    r = await call('GET', '/api/auth/session', { token: tok(asAgent(1)) });
    check('the rest of the app still works without it', r.status === 200 && r.json.role === 'agent');
    setRosterDbForTests(rosterDb);

    await call('POST', '/api/admin/config', { token: tok(L.admin), body: { roster: { enabled: true, pilotTeams: [TEAM_A, TEAM_B, TEAM_C] } } });

    // ------------------------------------------------------------------
    section('rostering: booking rules (team A has 6 agents: default weekday limit 2)');
    r = await book(asAgent(1), '2026-11-19');
    const first = r.json?.entry;
    check('the first weekday WO of a week, under the limit, is confirmed without the TL', r.status === 200 && first?.status === 'approved' && first.needsApproval === false && first.source === 'self', r.text);
    r = await book(asAgent(2), '2026-11-19');
    check('a second agent takes the second slot (2 of 2)', r.status === 200 && r.json.entry.status === 'approved', r.text);
    r = await book(asAgent(3), '2026-11-19');
    check('the third is refused: the day is full (LIMIT_REACHED, says the limit and the day)', r.status === 409 && r.json.code === 'LIMIT_REACHED' && /limit for Thu 19 Nov is 2/.test(r.json.error), msg(r));

    const reqId = 'req-replay-0001';
    r = await call('POST', '/api/roster/entries', { token: tok(asAgent(4)), body: { day: '2026-11-20', kind: 'WO', requestId: reqId } });
    const a4Fri = r.json?.entry;
    const r2 = await call('POST', '/api/roster/entries', { token: tok(asAgent(4)), body: { day: '2026-11-20', kind: 'WO', requestId: reqId } });
    check('a retry with the same request id returns the same entry (no second booking)', r2.status === 200 && r2.json.replayed === true && r2.json.entry.id === a4Fri?.id, r2.text);
    r = await call('POST', '/api/roster/entries', { token: tok(asAgent(5)), body: { day: '2026-11-20', kind: 'WO', requestId: reqId } });
    check('another agent cannot reuse that request id (409)', r.status === 409 && r.json.code === 'REQUEST_REUSED', msg(r));
    r = await call('GET', '/api/roster/me', { token: tok(asAgent(4)) });
    check('the replay created exactly one row', r.json.entries.filter((e: any) => e.day === '2026-11-20').length === 1, r.text.slice(0, 200));

    r = await book(asAgent(1), '2026-11-20');
    const a1Fri = r.json?.entry;
    check('a second WO in the same week waits for the TL (pending)', r.status === 200 && a1Fri?.status === 'pending' && a1Fri.needsApproval === true, r.text);
    r = await book(asAgent(4), '2026-11-21');
    const a4Sat = r.json?.entry;
    check('a Saturday WO always waits for the TL (pending), even with room', r.status === 200 && a4Sat?.status === 'pending', r.text);
    r = await book(asAgent(5), '2026-11-23', 'PL');
    const a5Pl = r.json?.entry;
    check('planned leave always waits for the TL (pending)', r.status === 200 && a5Pl?.status === 'pending' && a5Pl.kind === 'PL', r.text);
    r = await book(asAgent(5), '2027-01-17', 'PL', { reason: 'Family wedding' });
    check('PL can be booked 60 days ahead (17 Jan 2027)', r.status === 200 && r.json.entry.status === 'pending', r.text);
    r = await book(asAgent(5), '2027-01-18', 'PL');
    check('PL beyond 60 days is refused (409 WINDOW)', r.status === 409 && r.json.code === 'WINDOW', msg(r));
    r = await book(asAgent(6), '2026-12-19');
    check('a WO more than 30 days ahead is refused (18 Dec is the last day)', r.status === 409 && r.json.code === 'WINDOW', msg(r));
    r = await book(asAgent(6), '2026-12-06');
    check('a WO on a Sunday inside the window is allowed (pending: a weekend)', r.status === 200 && r.json.entry.status === 'pending', r.text);
    r = await book(asAgent(6), '2026-11-18');
    check('today is closed to agents (the cut-off was 18:00 yesterday)', r.status === 409 && r.json.code === 'WINDOW', msg(r));
    r = await book(asAgent(6), '2026-11-17');
    check('a past day is refused', r.status === 409 && /passed/.test(r.json.error), msg(r));
    r = await book(asAgent(1), '2026-11-19', 'PL');
    check('a second entry on the same day is refused (ALREADY_BOOKED)', r.status === 409 && r.json.code === 'ALREADY_BOOKED', msg(r));
    r = await call('POST', '/api/roster/entries', { token: tok(asAgent(6)), body: { day: '2026-11-24', kind: 'XX', requestId: rid() } });
    check('a bad kind is a 400', r.status === 400);
    r = await call('POST', '/api/roster/entries', { token: tok(asAgent(6)), body: { day: 'tomorrow', kind: 'WO', requestId: rid() } });
    check('a bad date is a 400', r.status === 400);
    r = await call('POST', '/api/roster/entries', { token: tok(asAgent(6)), body: { day: '2026-11-24', kind: 'WO' } });
    check('a missing request id is a 400', r.status === 400);
    r = await book(asAgent(6), '2026-11-24', 'PL', { reason: 'x'.repeat(301) });
    check('a note over 300 characters is a 400', r.status === 400);

    // The cut-off moves with the clock: at 18:01 Wednesday, Thursday is closed to agents but still open to the TL
    now = ist('2026-11-18', 18, 1);
    r = await book(asAgent(6), '2026-11-19');
    check('after 18:00 the day before, an agent can no longer book (cut-off)', r.status === 409 && r.json.code === 'WINDOW' && /closed at 18:00/.test(r.json.error), msg(r));
    r = await call('POST', '/api/roster/entries', { token: tok(L.tlA), body: { day: '2026-11-19', kind: 'WO', requestId: rid(), agentEmail: A(6).official, override: true, reason: 'Medical' } });
    check('the TL can still set it for them until the day starts (confirmed at once, source tl)', r.status === 200 && r.json.entry.status === 'approved' && r.json.entry.source === 'tl', r.text);
    r = await call('POST', '/api/roster/entries', { token: tok(L.tlA), body: { day: '2026-11-18', kind: 'WO', requestId: rid(), agentEmail: A(3).official } });
    check('but not for today', r.status === 409 && r.json.code === 'WINDOW', msg(r));
    now = ist('2026-11-18', 10, 0);

    section('rostering: no limit on booking or cancelling');
    const mineOn = async (day: string) => (await call('GET', '/api/roster/me', { token: tok(B(1).login) })).json.entries.find((e: any) => e.day === day && (e.status === 'approved' || e.status === 'pending'));
    // cancelling a confirmed day is a request: a manager approves it here so the day is really gone
    const drop = async (id: string) => {
      const x = await call('POST', `/api/roster/entries/${id}/cancel`, { token: tok(B(1).login), body: {} });
      return x.json?.entry?.cancelRequested ? call('POST', `/api/roster/entries/${id}/cancel-decision`, { token: tok(L.manager), body: { decision: 'approve' } }) : x;
    };
    for (const day of ['2026-11-24', '2026-11-25', '2026-11-26', '2026-12-01']) r = await book(B(1).login, day);
    check('b1 plans four days in one sitting', r.status === 200 && (await mineOn('2026-11-24')) !== undefined && (await mineOn('2026-12-01')) !== undefined, msg(r));
    for (const day of ['2026-11-24', '2026-11-26', '2026-12-01']) r = await drop((await mineOn(day)).id);
    check('cancels three of them', r.status === 200 && r.json.entry.status === 'cancelled', msg(r));
    r = await drop((await mineOn('2026-11-25')).id);
    check('a fourth cancellation in the same week is fine too', r.status === 200 && r.json.entry.status === 'cancelled', msg(r));
    for (let k = 0; k < 3; k++) {
      r = await book(B(1).login, '2026-11-27');
      if (r.status === 200) r = await drop(r.json.entry.id);
    }
    check('and booking and cancelling the same day again and again is never refused', r.status === 200, msg(r));
    r = await book(B(1).login, '2026-11-27');
    check('the day can still be taken afterwards', r.status === 200, msg(r));

    // ------------------------------------------------------------------
    section('rostering: who can see and do what');
    r = await call('GET', '/api/roster/me', { token: tok(L.stranger) });
    check('a stranger is refused', r.status === 403, r.text);
    r = await call('GET', '/api/roster/me?agent=a2@co.in', { token: tok(asAgent(1)) });
    check('an agent always gets their own roster, whatever agent= says', r.status === 200 && r.json.agentName === 'Agent 1', r.text.slice(0, 120));
    r = await call('GET', '/api/roster/me?agent=a1@co.in', { token: tok(L.tlA) });
    check('a TL opens one of their agents (read-only view)', r.status === 200 && r.json.agentName === 'Agent 1');
    r = await call('GET', '/api/roster/me?agent=b1@co.in', { token: tok(L.tlA) });
    check('a TL cannot open another team\'s agent (404)', r.status === 404, r.text);
    r = await call('GET', '/api/roster/team', { token: tok(asAgent(1)) });
    check('an agent cannot open the team grid (403)', r.status === 403);
    r = await call('GET', '/api/roster/team', { token: tok(L.tlA) });
    check('the TL sees their team: 6 agents, team size 6, default limit 2 on a weekday, none on a weekend',
      r.status === 200 && r.json.agents.length === 6 && r.json.teamSize === 6 && r.json.days.find((d: any) => d.day === '2026-11-19')?.limit === 2 && r.json.days.find((d: any) => d.day === '2026-11-21')?.limit === null, r.text.slice(0, 200));
    r = await call('GET', '/api/roster/team', { token: tok(L.tlB) });
    check('the other TL sees only theirs (2 agents)', r.status === 200 && r.json.agents.length === 2 && r.json.entries.every((e: any) => e.agentEmail.startsWith('b')), r.text.slice(0, 200));
    r = await call('GET', `/api/roster/team?team=${TEAM_A}`, { token: tok(L.tlB) });
    check('a TL asking for another team is refused (403)', r.status === 403);
    r = await call('GET', `/api/roster/team?team=${TEAM_A}`, { token: tok(L.manager) });
    check('a manager can open any team', r.status === 200 && r.json.agents.length === 6);
    r = await call('POST', `/api/roster/entries/${a1Fri.id}/decision`, { token: tok(L.tlB), body: { decision: 'approve' } });
    check('another team\'s TL cannot decide a request (404)', r.status === 404, r.text);
    r = await call('POST', `/api/roster/entries/${a1Fri.id}/cancel`, { token: tok(L.tlB), body: {} });
    check('nor cancel it', r.status === 404);
    r = await call('POST', `/api/roster/entries/${a1Fri.id}/decision`, { token: tok(asAgent(1)), body: { decision: 'approve' } });
    check('an agent cannot approve their own request (403)', r.status === 403);
    r = await call('POST', `/api/roster/entries/${a1Fri.id}/cancel`, { token: tok(asAgent(2)), body: {} });
    check('an agent cannot cancel someone else\'s entry (404)', r.status === 404);

    // ------------------------------------------------------------------
    section('rostering: approvals');
    r = await call('GET', '/api/roster/approvals', { token: tok(L.tlA) });
    const pendingIds = (r.json.entries || []).map((e: any) => e.id);
    check('the TL queue holds the pending requests (a1 2nd WO, a4 Saturday, a5 PL x2, a6 Sunday), oldest first',
      r.status === 200 && r.json.count === 5 && pendingIds.includes(a1Fri.id) && pendingIds.includes(a4Sat.id) && pendingIds.includes(a5Pl.id), r.text.slice(0, 300));
    check('each request shows the day\'s load', r.json.loads[a1Fri.id]?.limit === 2, JSON.stringify(r.json.loads[a1Fri.id]));
    r = await call('POST', `/api/roster/entries/${a5Pl.id}/decision`, { token: tok(L.tlA), body: { decision: 'reject' } });
    check('rejecting needs a reason (400)', r.status === 400 && r.json.code === 'NOTE_REQUIRED', msg(r));
    r = await call('POST', `/api/roster/entries/${a5Pl.id}/decision`, { token: tok(L.tlA), body: { decision: 'reject', note: 'Sale week' } });
    check('rejected with a reason', r.status === 200 && r.json.entry.status === 'rejected' && r.json.entry.decisionNote === 'Sale week', r.text);
    r = await call('POST', `/api/roster/entries/${a5Pl.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve' } });
    check('deciding again is a 409', r.status === 409 && r.json.code === 'STATE', msg(r));
    r = await call('GET', '/api/notifications', { token: tok(asAgent(5)) });
    check('the agent is told in the app', r.json.items.some((x: any) => x.kind === 'rejected' && /Sale week/.test(x.body)) && r.json.unread >= 1, r.text.slice(0, 300));
    r = await book(asAgent(5), '2026-11-23', 'PL');
    check('a rejected request frees the day: the agent can ask again', r.status === 200 && r.json.entry.status === 'pending', r.text);
    r = await call('POST', `/api/roster/entries/${a1Fri.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve', note: 'ok' } });
    check('the TL approves a second WO', r.status === 200 && r.json.entry.status === 'approved' && r.json.entry.decidedBy === L.tlA, r.text);
    r = await call('POST', `/api/roster/entries/${a4Sat.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve' } });
    check('and a Saturday WO (no weekend limit set: the TL decides)', r.status === 200 && r.json.entry.status === 'approved', r.text);
    r = await call('GET', '/api/notifications', { token: tok(L.tlA) });
    check('the TL\'s inbox has the approval requests', r.json.items.some((x: any) => x.kind === 'approval_needed') && r.json.unread > 0, r.text.slice(0, 200));
    const asks: string[] = r.json.items.filter((x: any) => x.kind === 'approval_needed').map((x: any) => `${x.title} | ${x.body}`);
    const said = (who: string, pattern: RegExp) => asks.some((a) => a.startsWith(who) && pattern.test(a));
    check('each approval request says why: a second weekly off in the week, with the other day', said('Agent 1', /Fri 20 Nov\. Needs approval: already has 1 weekly off that week \(Thu 19 Nov\)/), asks.join(' // '));
    check('approval reason: a weekend day off', said('Agent 4', /Needs approval: weekend day off/), asks.join(' // '));
    check('approval reason: planned leave', said('Agent 5', /Planned leave on .*Needs approval: planned leave/), asks.join(' // '));
    r = await call('POST', '/api/notifications/read', { token: tok(L.tlA), body: {} });
    const inbox = await call('GET', '/api/notifications', { token: tok(L.tlA) });
    check('marking read clears the badge', r.status === 200 && inbox.json.unread === 0);
    r = await call('POST', '/api/roster/entries', { token: tok(L.tlA), body: { day: '2026-12-03', kind: 'WO', requestId: rid(), agentEmail: A(3).official } });
    check('a TL can set a WO for an agent: confirmed at once', r.status === 200 && r.json.entry.status === 'approved' && r.json.entry.source === 'tl', r.text);
    r = await call('GET', '/api/notifications', { token: tok(asAgent(3)) });
    check('the agent is told what their TL did', r.json.items.some((x: any) => x.kind === 'set_by_staff'));
    r = await call('POST', '/api/roster/entries', { token: tok(L.manager), body: { day: '2026-12-02', kind: 'WO', requestId: rid(), agentEmail: A(3).official } });
    check('a manager acting for an agent must say why (400)', r.status === 400 && r.json.code === 'NOTE_REQUIRED', msg(r));
    r = await call('POST', '/api/roster/entries', { token: tok(L.manager), body: { day: '2026-12-02', kind: 'WO', requestId: rid(), agentEmail: A(3).official, reason: 'Agent asked by phone' } });
    check('with a reason it works (source manager)', r.status === 200 && r.json.entry.source === 'manager', r.text);
    r = await call('POST', '/api/roster/entries', { token: tok(L.tlA), body: { day: '2026-12-03', kind: 'WO', requestId: rid(), agentEmail: B(1).official } });
    check('a TL cannot book for another team\'s agent (404)', r.status === 404);

    // ------------------------------------------------------------------
    section('rostering: limits');
    r = await call('PUT', '/api/roster/limits', { token: tok(asAgent(1)), body: { maxInactive: 1 } });
    check('an agent cannot set limits (403)', r.status === 403);
    r = await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { maxInactive: -1 } });
    check('a negative limit is a 400', r.status === 400);
    r = await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { maxInactive: 1, day: '2026-11-10' } });
    check('a limit for a past day is refused', r.status === 409);
    r = await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { maxInactive: 1, team: TEAM_B } });
    check('a TL cannot set another team\'s limit (403)', r.status === 403);
    r = await call('PUT', '/api/roster/limits', { token: tok(L.manager), body: { maxInactive: 1 } });
    check('a manager must say which team (400)', r.status === 400);
    r = await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { day: '2026-11-26', maxInactive: 1, note: 'Sale' } });
    check('the TL sets a limit of 1 for Thu 26 Nov', r.status === 200 && r.json.maxInactive === 1, r.text);
    r = await book(asAgent(1), '2026-11-26');
    check('a1 takes the one slot (first WO that week: confirmed)', r.status === 200, r.text);
    r = await book(asAgent(2), '2026-11-26');
    check('a2 is refused: the date limit is 1', r.status === 409 && r.json.code === 'LIMIT_REACHED' && /limit for Thu 26 Nov is 1/.test(r.json.error), msg(r));

    r = await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { maxInactive: 1 } });
    check('the TL sets an all-days limit of 1', r.status === 200);
    r = await book(asAgent(2), '2026-11-27');
    check('a2 takes Fri 27 (all-days limit 1)', r.status === 200 && r.json.entry.status === 'approved', r.text);
    r = await book(asAgent(3), '2026-11-27');
    check('a3 is refused on Fri 27: the all-days limit applies', r.status === 409 && r.json.code === 'LIMIT_REACHED', msg(r));
    r = await call('GET', '/api/roster/team', { token: tok(L.tlA) });
    check('the grid warns that limits of 1 cannot give 6 agents a WO (5 weekday slots a week)', /allow only 5/.test(r.json.feasibility || ''), r.json.feasibility);
    r = await call('DELETE', '/api/roster/limits', { token: tok(L.tlA) });
    check('clearing the all-days limit', r.status === 200);
    r = await book(asAgent(3), '2026-11-27');
    check('back to the default of 2: a3 gets Fri 27', r.status === 200, r.text);

    section('rostering: lowering a limit keeps what is booked');
    r = await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { day: '2026-11-19', maxInactive: 1 } });
    r = await call('GET', '/api/roster/team', { token: tok(L.tlA) });
    const d19 = r.json.days.find((d: any) => d.day === '2026-11-19');
    check('Thu 19 now has 3 off (a1, a2 and the TL-set a6) against a limit of 1: flagged over-booked, nothing cancelled', d19.used === 3 && d19.limit === 1 && d19.overBooked === true, JSON.stringify(d19));
    r = await call('GET', '/api/roster/me', { token: tok(asAgent(1)) });
    const a1Thu = r.json.entries.find((e: any) => e.day === '2026-11-19');
    check('the agent still sees their WO', a1Thu?.status === 'approved');
    now = ist('2026-11-18', 12, 0);
    const a2Thu = (await call('GET', '/api/roster/me', { token: tok(asAgent(2)) })).json.entries.find((e: any) => e.day === '2026-11-19');
    r = await call('POST', `/api/roster/entries/${a2Thu.id}/revoke`, { token: tok(L.tlA), body: {} });
    check('revoking needs a reason (400)', r.status === 400 && r.json.code === 'NOTE_REQUIRED');
    r = await call('POST', `/api/roster/entries/${a2Thu.id}/revoke`, { token: tok(L.tlA), body: { note: 'Short-staffed' } });
    check('the TL revokes a WO', r.status === 200 && r.json.entry.status === 'revoked', r.text);
    r = await call('GET', '/api/notifications', { token: tok(asAgent(2)) });
    check('the agent is told why', r.json.items.some((x: any) => x.kind === 'revoked' && /Short-staffed/.test(x.body)));
    r = await call('POST', `/api/roster/entries/${a2Thu.id}/revoke`, { token: tok(L.tlA), body: { note: 'again' } });
    check('revoking twice is a 409', r.status === 409);

    section('rostering: weekend approvals follow a limit the TL set');
    await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { day: '2026-11-28', maxInactive: 1 } });
    r = await book(asAgent(3), '2026-11-28');
    const wkA = r.json?.entry;
    r = await book(asAgent(6), '2026-11-28');
    const wkB = r.json?.entry;
    check('two agents ask for the same Saturday: both requests are accepted (the TL decides)', wkA?.status === 'pending' && wkB?.status === 'pending');
    r = await call('POST', `/api/roster/entries/${wkA.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve' } });
    check('the first approval uses the one slot', r.status === 200 && r.json.entry.status === 'approved', r.text);
    r = await call('POST', `/api/roster/entries/${wkB.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve' } });
    check('the second would exceed the limit: refused (LIMIT_REACHED)', r.status === 409 && r.json.code === 'LIMIT_REACHED', msg(r));
    r = await call('POST', `/api/roster/entries/${wkB.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve', override: true } });
    check('an override needs a reason (400)', r.status === 400 && r.json.code === 'NOTE_REQUIRED');
    r = await call('POST', `/api/roster/entries/${wkB.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve', override: true, note: 'Covered by Priya' } });
    check('with a reason it is approved and marked over the limit', r.status === 200 && r.json.entry.status === 'approved' && r.json.entry.overLimit === true, r.text);

    section('rostering: the last slot goes to exactly one agent');
    await call('PUT', '/api/roster/limits', { token: tok(L.tlA), body: { day: '2026-12-01', maxInactive: 2 } });
    const racers = [2, 3, 4, 6].map((i) => book(asAgent(i), '2026-12-01'));
    const results = await Promise.all(racers);
    const won = results.filter((x) => x.status === 200).length;
    const lost = results.filter((x) => x.status === 409 && x.json.code === 'LIMIT_REACHED').length;
    check('four agents ask for a day with 2 slots at the same time: exactly 2 get it, 2 are refused', won === 2 && lost === 2, JSON.stringify(results.map((x) => x.status)));
    const day = (await call('GET', '/api/roster/team', { token: tok(L.tlA) })).json.days.find((d: any) => d.day === '2026-12-01');
    check('and the count says so', day.used === 2 && day.left === 0);

    // ------------------------------------------------------------------
    section('rostering: history, export, expiry');
    r = await call('GET', '/api/roster/audit', { token: tok(asAgent(1)) });
    check('an agent cannot read the audit trail (403)', r.status === 403);
    r = await call('GET', '/api/roster/audit', { token: tok(L.tlA) });
    const actions = new Set((r.json.items || []).map((x: any) => x.action));
    check('the TL reads their team\'s history: book, approve, reject, revoke and limit changes are all there',
      r.status === 200 && ['book', 'approve', 'reject', 'revoke', 'limit_set', 'limit_clear'].every((a) => actions.has(a)), [...actions].join());
    check('every audit row names who did it and in what role', (r.json.items as any[]).every((x) => x.actor && x.actorRole));
    r = await call('GET', '/api/roster/audit', { token: tok(L.tlB) });
    check('another team\'s TL sees only their own history (b1\'s cancel), none of team A\'s', r.status === 200 && r.json.items.length > 0 && r.json.items.every((x: any) => x.teamKey === TEAM_B) && r.json.items.some((x: any) => x.action === 'cancel'), r.text.slice(0, 200));
    r = await call('GET', '/api/roster/export', { token: tok(L.tlA) });
    check('CSV export: header and team A rows only', r.status === 200 && /^Date,Agent,Official Email/.test(r.text) && r.text.includes('a1@co.in') && !r.text.includes('b1@co.in'), r.text.slice(0, 200));
    check('CSV export: approved days only, nothing cancelled, rejected or waiting', r.text.includes(',approved,') && !/,(cancelled|rejected|revoked|pending|expired),/.test(r.text), r.text.slice(0, 600));
    r = await call('GET', '/api/roster/export', { token: tok(L.tlB) });
    check('CSV export: a cancelled day is left out (b1 cancelled theirs)', r.status === 200 && !/,cancelled,/.test(r.text), r.text.slice(0, 400));

    now = ist('2026-11-23', 10, 0); // Monday: a5's pending PL for today was never approved
    r = await call('GET', '/api/roster/me', { token: tok(asAgent(5)) });
    const a5Mon = r.json.entries.filter((e: any) => e.day === '2026-11-23');
    check('a request nobody approved before its day started has expired (the earlier rejected one stays rejected)', a5Mon.some((e: any) => e.status === 'expired') && a5Mon.some((e: any) => e.status === 'rejected'), JSON.stringify(a5Mon.map((e: any) => e.status)));
    r = await call('GET', '/api/notifications', { token: tok(asAgent(5)) });
    check('and the agent was told', r.json.items.some((x: any) => x.kind === 'expired'));
    r = await call('GET', '/api/roster/me', { token: tok(asAgent(5)) });
    check('the window moved with the clock: WOs now run to Wed 23 Dec (30 days)', r.json.woLastDay === '2026-12-23' && r.json.today === '2026-11-23', JSON.stringify([r.json.woLastDay, r.json.today]));

    // ------------------------------------------------------------------
    section('rostering: swaps (team C: 5 agents, limit 1 a day; c1-c3 HO Dighe, c4 Store Andheri)');
    const loginC = (i: number) => C(i).login;
    // a confirmed weekly off to start from: a later booking in a week is a change, so a manager approves it
    const wo = async (login: string, day: string) => {
      let entry = (await book(login, day)).json?.entry as any;
      if (entry?.status === 'pending') entry = (await call('POST', `/api/roster/entries/${entry.id}/decision`, { token: tok(L.manager), body: { decision: 'approve' } })).json?.entry;
      return entry;
    };
    const mine = async (login: string, day: string) => {
      const x = await call('GET', '/api/roster/me', { token: tok(login) });
      return (x.json.entries as any[]).find((e) => e.day === day && e.status === 'approved');
    };
    const inboxOf = async (login: string) => (await call('GET', '/api/notifications?limit=50', { token: tok(login) })).json.items as any[];
    const swapsOf = async (login: string) => (await call('GET', '/api/roster/swaps', { token: tok(login) })).json;

    const e1 = await wo(loginC(1), '2026-11-24');
    const e2 = await wo(loginC(2), '2026-11-25');
    const e3 = await wo(loginC(3), '2026-11-26');
    const e4 = await wo(loginC(4), '2026-11-27');
    check('four weekly offs on four days, each confirmed (team C limit is 1 a day)', [e1, e2, e3, e4].every((e) => e?.status === 'approved'), JSON.stringify([e1, e2, e3, e4].map((e) => e?.status)));

    r = await call('GET', `/api/roster/swap-candidates?entryId=${e1.id}`, { token: tok(loginC(1)) });
    const c1Names = ((r.json?.colleagues || []) as any[]).map((c) => c.agentName);
    check('c1 may swap with c2 and c3 (same type, location and TL) but not c4 (a Store caller)',
      r.status === 200 && c1Names.includes('Caller 2') && c1Names.includes('Caller 3') && !c1Names.includes('Caller 4'), JSON.stringify(r.json));
    check('… and is never told the weekly off of a colleague: names only, no days', !/2026-11-2[5-7]/.test(r.text) && ((r.json?.colleagues || []) as any[]).every((c) => c.day === undefined && c.entryId === undefined), r.text);
    r = await call('GET', `/api/roster/swap-candidates?entryId=${e4.id}`, { token: tok(loginC(4)) });
    check('the Store caller is offered no HO caller', r.status === 200 && !((r.json?.colleagues || []) as any[]).some((c) => /Caller [123]$/.test(c.agentName)), r.text);
    r = await call('GET', `/api/roster/swap-candidates?entryId=${e1.id}`, { token: tok(loginC(2)) });
    check('nobody else can ask for candidates for your day (404)', r.status === 404);
    r = await call('GET', `/api/roster/swap-candidates?entryId=${e1.id}`, { token: tok(L.tlC) });
    check('a TL cannot ask for a swap (403)', r.status === 403);
    const a1Entry = await (async () => {
      const x = await call('GET', '/api/roster/me', { token: tok(asAgent(1)) });
      return (x.json.entries as any[]).find((e) => e.day === '2026-11-26' && e.status === 'approved');
    })();
    // The agent types the colleague and the day (told by the TL); the app never lists them
    const swapBody = (my: any, partner: any, extra: any = {}) => ({ myEntryId: my.id, partnerEmail: partner.agentEmail, partnerDay: partner.day, requestId: rid(), ...extra });
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(1)), body: swapBody(e1, e4) });
    check('swapping with a Store caller is refused (NOT_ELIGIBLE: type and location differ)', r.status === 409 && r.json.code === 'NOT_ELIGIBLE', msg(r));
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(1)), body: swapBody(e1, a1Entry) });
    check('swapping with another team\'s agent is refused', r.status === 409 && r.json.code === 'NOT_ELIGIBLE', msg(r));
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(1)), body: swapBody(e1, e1) });
    check('swapping with yourself is refused', r.status === 404 || r.status === 409, msg(r));
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(2)), body: { myEntryId: e2.id, partnerEmail: e3.agentEmail, partnerDay: '2026-11-27', requestId: rid() } });
    check('a wrong day for a colleague is refused (NO_MATCH), telling them to ask the TL', r.status === 409 && r.json.code === 'NO_MATCH' && /TL/.test(r.json.error), msg(r));
    const probes = await rosterDb.query(`SELECT count(*)::int AS n FROM roster_audit WHERE action = 'swap_request' AND detail->>'noMatch' = 'true' AND agent_email = $1`, [e2.agentEmail]);
    check('… and the miss counts toward the weekly swap limit, so days cannot be guessed one by one', probes[0]?.n === 1, JSON.stringify(probes));
    // clean up, so the scenarios below start with c2's weekly allowance unused
    await rosterDb.query(`DELETE FROM roster_audit WHERE detail->>'noMatch' = 'true'`);

    // request, accept, approve
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(1)), body: swapBody(e1, e2, { note: 'Doctor visit' }) });
    const sw1 = r.json?.swap;
    check('c1 asks c2 to swap Tue 24 for Wed 25 (waits for c2)', r.status === 200 && sw1?.status === 'awaiting_partner' && sw1.requesterDay === '2026-11-24' && sw1.partnerDay === '2026-11-25', r.text);
    check('c2 is told in the app', (await inboxOf(loginC(2))).some((n) => n.kind === 'swap_request' && /Tue 24 Nov/.test(n.body)));
    const again = await call('POST', '/api/roster/swaps', { token: tok(loginC(1)), body: { myEntryId: e1.id, partnerEmail: e2.agentEmail, partnerDay: e2.day, requestId: r.json && sw1 ? 'req-swap-replay' : rid() } });
    check('a second request while one is open is refused (SWAP_OPEN)', again.status === 409 && again.json.code === 'SWAP_OPEN', msg(again));
    r = await call('POST', `/api/roster/entries/${e1.id}/cancel`, { token: tok(loginC(1)), body: {} });
    check('a weekly off that is in an open swap cannot be cancelled by the agent (SWAP_OPEN)', r.status === 409 && r.json.code === 'SWAP_OPEN', msg(r));
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(3)), body: swapBody(e3, e2) });
    check('a third agent cannot take a weekly off that is already in a swap (SWAP_STALE)', r.status === 409 && r.json.code === 'SWAP_STALE', msg(r));
    r = await call('POST', `/api/roster/swaps/${sw1.id}/accept`, { token: tok(loginC(3)), body: {} });
    check('someone outside the swap cannot even see it (404)', r.status === 404);
    r = await call('POST', `/api/roster/swaps/${sw1.id}/accept`, { token: tok(loginC(1)), body: {} });
    check('the requester cannot accept their own request (403)', r.status === 403);
    r = await call('POST', `/api/roster/swaps/${sw1.id}/decision`, { token: tok(L.tlC), body: { decision: 'approve' } });
    check('the TL cannot approve before the colleague accepts (409)', r.status === 409 && r.json.code === 'STATE', msg(r));
    r = await call('POST', `/api/roster/swaps/${sw1.id}/accept`, { token: tok(loginC(2)), body: {} });
    check('c2 accepts: now it waits for the TL', r.status === 200 && r.json.swap.status === 'awaiting_tl', r.text);
    check('the TL and c1 are told', (await inboxOf(L.tlC)).some((n) => n.kind === 'swap_approval_needed') && (await inboxOf(loginC(1))).some((n) => n.kind === 'swap_accepted'));
    r = await call('GET', '/api/roster/swaps', { token: tok(L.tlC) });
    check('the TL sees it in their swap list, counted as waiting for them', r.json.count === 1 && r.json.items[0].id === sw1.id, r.text.slice(0, 200));
    r = await call('GET', '/api/roster/swaps', { token: tok(L.tlA) });
    check('another team\'s TL sees none of team C\'s swaps', r.json.items.length === 0);
    r = await call('POST', `/api/roster/swaps/${sw1.id}/decision`, { token: tok(L.tlA), body: { decision: 'approve' } });
    check('and cannot decide it (404)', r.status === 404);
    r = await call('POST', `/api/roster/swaps/${sw1.id}/decision`, { token: tok(loginC(1)), body: { decision: 'approve' } });
    check('an agent cannot approve a swap (403)', r.status === 403);
    r = await call('POST', `/api/roster/swaps/${sw1.id}/decision`, { token: tok(L.tlC), body: { decision: 'approve' } });
    check('the TL approves: the swap is applied', r.status === 200 && r.json.swap.status === 'applied', r.text);
    const c1Now = await mine(loginC(1), '2026-11-25');
    const c2Now = await mine(loginC(2), '2026-11-24');
    check('c1 now has Wed 25 and c2 has Tue 24 (confirmed, source swap); the old days are gone', c1Now?.source === 'swap' && c2Now?.source === 'swap' && !(await mine(loginC(1), '2026-11-24')) && !(await mine(loginC(2), '2026-11-25')));
    r = await call('GET', '/api/roster/team', { token: tok(L.tlC) });
    const d24 = r.json.days.find((d: any) => d.day === '2026-11-24');
    const d25 = r.json.days.find((d: any) => d.day === '2026-11-25');
    check('the team count is unchanged: still 1 off on each of the two days', d24.used === 1 && d25.used === 1, JSON.stringify([d24.used, d25.used]));
    check('both agents were told', (await inboxOf(loginC(1))).some((n) => n.kind === 'swap_applied') && (await inboxOf(loginC(2))).some((n) => n.kind === 'swap_applied'));
    r = await call('GET', '/api/roster/audit', { token: tok(L.tlC) });
    check('the history records the request, the acceptance and the approval', ['swap_request', 'swap_accept', 'swap_apply'].every((a) => (r.json.items as any[]).some((x) => x.action === a)), (r.json.items as any[]).map((x) => x.action).join());
    r = await call('POST', `/api/roster/swaps/${sw1.id}/decision`, { token: tok(L.tlC), body: { decision: 'approve' } });
    check('deciding it again is a 409', r.status === 409);

    // decline
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(3)), body: swapBody(e3, c2Now) });
    const sw2 = r.json?.swap;
    check('c3 asks c2 (who now has Tue 24) to swap', r.status === 200 && sw2?.status === 'awaiting_partner', r.text);
    r = await call('POST', `/api/roster/swaps/${sw2.id}/decline`, { token: tok(loginC(2)), body: {} });
    check('c2 declines', r.status === 200 && r.json.swap.status === 'declined');
    check('c3 is told', (await inboxOf(loginC(3))).some((n) => n.kind === 'swap_declined'));
    check('nothing changed: c3 still has Thu 26', Boolean(await mine(loginC(3), '2026-11-26')));

    // cancel by the requester
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(3)), body: swapBody(e3, c1Now) });
    const sw3 = r.json?.swap;
    r = await call('POST', `/api/roster/swaps/${sw3.id}/cancel`, { token: tok(loginC(1)), body: {} });
    check('only the requester can cancel the request, not the colleague who was asked (403)', r.status === 403);
    r = await call('POST', `/api/roster/swaps/${sw3.id}/cancel`, { token: tok(loginC(3)), body: {} });
    check('c3 cancels their own request', r.status === 200 && r.json.swap.status === 'cancelled');
    check('c1 is told', (await inboxOf(loginC(1))).some((n) => n.kind === 'swap_cancelled'));

    // TL rejects
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(2)), body: swapBody(c2Now, c1Now) });
    const sw4 = r.json?.swap;
    await call('POST', `/api/roster/swaps/${sw4.id}/accept`, { token: tok(loginC(1)), body: {} });
    r = await call('POST', `/api/roster/swaps/${sw4.id}/decision`, { token: tok(L.tlC), body: { decision: 'reject' } });
    check('rejecting a swap needs a reason (400)', r.status === 400 && r.json.code === 'NOTE_REQUIRED');
    r = await call('POST', `/api/roster/swaps/${sw4.id}/decision`, { token: tok(L.tlC), body: { decision: 'reject', note: 'Both needed on those days' } });
    check('the TL rejects with a reason', r.status === 200 && r.json.swap.status === 'rejected' && r.json.swap.decisionNote === 'Both needed on those days');
    check('both agents are told why', (await inboxOf(loginC(1))).some((n) => n.kind === 'swap_rejected' && /needed on those days/.test(n.body)) && (await inboxOf(loginC(2))).some((n) => n.kind === 'swap_rejected'));

    // the TL withdraws a weekly off that is in an open swap: the swap is cancelled with it
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(1)), body: swapBody(c1Now, e3) });
    const sw5 = r.json?.swap;
    await call('POST', `/api/roster/swaps/${sw5.id}/accept`, { token: tok(loginC(3)), body: {} });
    r = await call('POST', `/api/roster/entries/${e3.id}/revoke`, { token: tok(L.tlC), body: { note: 'Short-staffed' } });
    check('the TL can still revoke a weekly off that is in an open swap', r.status === 200 && r.json.entry.status === 'revoked', r.text);
    r = await call('GET', '/api/roster/swaps', { token: tok(loginC(1)) });
    check('and that swap is cancelled with it (c1 is told)', r.json.items.find((x: any) => x.id === sw5.id)?.status === 'cancelled' && (await inboxOf(loginC(1))).some((n) => n.kind === 'swap_cancelled' && /withdrawn/.test(n.body)));

    // something changed behind the swap's back: it cannot be applied
    const f1 = await wo(loginC(3), '2026-11-26');
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(2)), body: swapBody(c2Now, f1) });
    const sw6 = r.json?.swap;
    await call('POST', `/api/roster/swaps/${sw6.id}/accept`, { token: tok(loginC(3)), body: {} });
    await rosterDb.query(`UPDATE roster_entry SET status = 'cancelled' WHERE id = $1::uuid`, [f1.id]);
    r = await call('POST', `/api/roster/swaps/${sw6.id}/decision`, { token: tok(L.tlC), body: { decision: 'approve' } });
    check('the TL approves, but a weekly off changed meanwhile: not applied (SWAP_STALE), both are told', r.status === 409 && r.json.code === 'SWAP_STALE' && (await inboxOf(loginC(2))).some((n) => n.kind === 'swap_failed'), msg(r));
    r = await call('GET', '/api/roster/swaps', { token: tok(loginC(2)) });
    check('the swap is marked failed, with the reason', r.json.items.find((x: any) => x.id === sw6.id)?.status === 'failed' && /changed/.test(r.json.items.find((x: any) => x.id === sw6.id)?.failReason || ''));
    check('c2 still has Tue 24', Boolean(await mine(loginC(2), '2026-11-24')));

    // a request nobody finishes lapses (after 72 hours, or at the agent cut-off of its first day if that comes sooner)
    const g5 = await wo(loginC(5), '2026-12-01');
    const g3 = await wo(loginC(3), '2026-12-02');
    check('c5 and c3 each get a weekly off in the week of 30 Nov', g5?.status === 'approved' && g3?.status === 'approved', JSON.stringify([g5?.status, g3?.status]));
    r = await call('POST', '/api/roster/swaps', { token: tok(loginC(5)), body: swapBody(g5, g3) });
    const sw7 = r.json?.swap;
    check('c5 asks c3 to swap Tue 1 Dec for Wed 2 Dec; with both days far off, the request lapses after 72 hours (Thu 26 Nov, 10:00 IST)', r.status === 200 && sw7.expiresAt === new Date(ist('2026-11-26', 10, 0)).toISOString().slice(0, 19) + 'Z', r.text);
    now = ist('2026-11-26', 10, 1);
    r = await call('POST', `/api/roster/swaps/${sw7.id}/accept`, { token: tok(loginC(3)), body: {} });
    check('after that it can no longer be accepted (EXPIRED)', r.status === 409 && r.json.code === 'EXPIRED', msg(r));
    r = await call('GET', '/api/roster/swaps', { token: tok(loginC(5)) });
    check('it shows as expired, and both agents were told', r.json.items.find((x: any) => x.id === sw7.id)?.status === 'expired' && (await inboxOf(loginC(3))).some((n) => n.kind === 'swap_expired'));

    // ------------------------------------------------------------------
    section('rostering: web push');
    process.env.VAPID_PUBLIC_KEY = 'test-public-key';
    process.env.VAPID_PRIVATE_KEY = 'test-private-key';
    const pushed: Array<{ endpoint: string; title: string }> = [];
    let failWith: number | null = null;
    setPushSenderForTests(async (t, p) => {
      if (failWith) throw Object.assign(new Error('gone'), { statusCode: failWith });
      pushed.push({ endpoint: t.endpoint, title: p.title });
    });
    const tlSub = { endpoint: 'https://push.example/tl-device', keys: { p256dh: 'p256dh-tl', auth: 'auth-tl' } };
    const agSub = { endpoint: 'https://push.example/agent-device', keys: { p256dh: 'p256dh-ag', auth: 'auth-ag' } };
    const subs = async () => (await rosterDb.query('SELECT endpoint FROM push_subscription ORDER BY endpoint')).map((x) => String(x.endpoint));

    r = await call('GET', '/api/push/config');
    check('push config needs a sign-in (401)', r.status === 401);
    r = await call('GET', '/api/push/config', { token: tok(asAgent(6)) });
    check('push config gives the public key when set up', r.status === 200 && r.json.enabled === true && r.json.publicKey === 'test-public-key', r.text);
    r = await call('POST', '/api/push/subscribe', { token: tok(L.tlC), body: { subscription: { endpoint: 'http://insecure', keys: { p256dh: 'a', auth: 'b' } } } });
    check('a subscription must be an https address (400)', r.status === 400 && r.json.code === 'BAD_SUBSCRIPTION', msg(r));
    r = await call('POST', '/api/push/subscribe', { token: tok(L.tlA), body: { subscription: tlSub } });
    check('the TL turns notifications on', r.status === 200 && r.json.receives === true, r.text);
    r = await call('POST', '/api/push/subscribe', { token: tok(asAgent(6)), body: { subscription: agSub } });
    check('so does an agent', r.status === 200 && r.json.receives === true, r.text);
    check('both devices are stored once', (await subs()).length === 2);
    await call('POST', '/api/push/subscribe', { token: tok(L.tlA), body: { subscription: tlSub } });
    check('subscribing again does not add a second row', (await subs()).length === 2);

    r = await call('POST', '/api/push/test', { token: tok(L.tlA), body: {} });
    check('a test push reaches the caller own device only', r.status === 200 && r.json.reached === 1 && pushed.length === 1 && pushed[0].endpoint === tlSub.endpoint, r.text);

    // The audit log stamps real time while this test runs on a made-up clock: move earlier changes out of the
    // "this week" count so these checks do not depend on today's date.
    await rosterDb.query(`UPDATE roster_audit SET at = at - interval '90 days'`);
    pushed.length = 0;
    r = await book(asAgent(6), '2026-12-05');
    check('an agent asks for a Saturday off (waits for the TL)', r.status === 200 || r.status === 201, msg(r));
    check('the TL device gets a push, the agent does not', pushed.length >= 1 && pushed.every((p) => p.endpoint === tlSub.endpoint), JSON.stringify(pushed));
    const before = pushed.length;
    await call('GET', '/api/roster/me', { token: tok(asAgent(6)) });
    await call('POST', '/api/notifications/read', { token: tok(L.tlA), body: {} });
    check('the same notification is never pushed twice', pushed.length === before, JSON.stringify(pushed));

    failWith = 410;
    const b2 = await book(asAgent(6), '2026-12-12');
    check('the second request is accepted', b2.status === 200 || b2.status === 201, msg(b2));
    failWith = null;
    check('a device that is gone (410) is removed', !(await subs()).includes(tlSub.endpoint));
    r = await call('POST', '/api/push/unsubscribe', { token: tok(asAgent(6)), body: { endpoint: agSub.endpoint } });
    check('turning notifications off removes the device', r.status === 200 && (await subs()).length === 0, r.text);
    r = await call('POST', '/api/push/subscribe', { token: tok(L.tlA), body: { subscription: tlSub } });
    r = await call('POST', '/api/push/unsubscribe', { token: tok(asAgent(6)), body: { endpoint: tlSub.endpoint } });
    check('nobody can remove someone else device', (await subs()).length === 1);

    // Super Admin test panel
    r = await call('GET', '/api/admin/push/status', { token: tok(L.tlA) });
    check('the test panel is Super Admin only (403)', r.status === 403, msg(r));
    r = await call('POST', '/api/admin/push/test', { token: tok(L.manager), body: {} });
    check('a manager cannot send test notifications (403)', r.status === 403, msg(r));
    r = await call('POST', '/api/admin/push/test', { token: tok(L.admin), body: {} });
    check('with no device registered the Super Admin sees 0 devices', r.status === 200 && r.json.reached === 0 && r.json.devices.length === 0, r.text);
    const adSub = { endpoint: 'https://push.example/admin-device', keys: { p256dh: 'p256dh-ad', auth: 'auth-ad' } };
    await call('POST', '/api/push/subscribe', { token: tok(L.admin), body: { subscription: adSub } });
    r = await call('GET', '/api/admin/push/status', { token: tok(L.admin) });
    check('status lists the admin device', r.status === 200 && r.json.configured === true && r.json.devices.length === 1, r.text);
    pushed.length = 0;
    r = await call('POST', '/api/admin/push/test', { token: tok(L.admin), body: { title: 'Hello', body: 'World' } });
    check('the test goes to the admin device only, with the typed title', r.status === 200 && r.json.reached === 1 && pushed.length === 1 && pushed[0].endpoint === adSub.endpoint && pushed[0].title === 'Hello', r.text);
    failWith = 500;
    r = await call('POST', '/api/admin/push/test', { token: tok(L.admin), body: {} });
    failWith = null;
    check('a failed send is reported, not hidden', r.status === 200 && r.json.reached === 0 && r.json.devices[0].ok === false && /500/.test(r.json.devices[0].error), r.text);
    await call('POST', '/api/push/unsubscribe', { token: tok(L.admin), body: { endpoint: adSub.endpoint } });
    setPushSenderForTests(null);
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;

    // ------------------------------------------------------------------
    section('rostering: swaps confirmed with the colleague\'s authenticator code');
    {
      const rfc = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // the RFC 6238 test secret
      check('codes match the published RFC 6238 test values', totpCode(rfc, totpStep(59_000)) === '287082' && totpCode(rfc, totpStep(1111111109_000)) === '081804');
      check('a code one step old is accepted, three steps old is not', matchTotp(rfc, '287082', 89_000) === 1 && matchTotp(rfc, '287082', 149_000) === null);

      now = ist('2026-12-14', 10, 0); // Monday
      const cw = async (i: number, day: string) => (await book(C(i).login, day)).json?.entry as any;
      const w1 = await cw(1, '2026-12-17'); // B in the owner's example: has Thursday
      const w2 = await cw(2, '2026-12-16'); // A: has Wednesday
      r = await call('GET', '/api/roster/totp', { token: tok(C(1).login) });
      check('without the key: codes are off and the older flow stays', r.status === 200 && r.json.available === false && (await call('GET', '/api/roster/me', { token: tok(C(1).login) })).json.swapByCode === false, r.text);
      process.env.TOTP_ENC_KEY = 'test-only-key-0123456789-abcdefghij';
      r = await call('GET', '/api/roster/me', { token: tok(C(1).login) });
      check('with the key: the page is told to use codes', r.json.swapByCode === true, r.text.slice(0, 100));
      r = await call('POST', '/api/roster/swaps', { token: tok(C(1).login), body: { myEntryId: w1.id, partnerEmail: w2.agentEmail, partnerDay: w2.day, requestId: rid() } });
      check('the older request flow is closed (USE_CODE)', r.status === 409 && r.json.code === 'USE_CODE', msg(r));

      const swap = (code: string, requestId = rid(), who = C(1).login) => call('POST', '/api/roster/swaps/with-code', { token: tok(who), body: { myEntryId: w1.id, partnerEmail: w2.agentEmail, partnerDay: w2.day, code, requestId } });
      r = await swap('123456');
      check('a colleague without a code cannot be swapped with (NO_CODE)', r.status === 409 && r.json.code === 'NO_CODE', msg(r));

      r = await call('POST', '/api/roster/totp/setup', { token: tok(C(2).login), body: {} });
      const secret: string = r.json?.secret;
      const good = () => totpCode(secret, totpStep(now));
      const bad = () => String((Number(good()) + 500000) % 1000000).padStart(6, '0');
      check('setup gives the agent a key and an authenticator link', r.status === 200 && /^[A-Z2-7]{32}$/.test(secret) && r.json.url.startsWith('otpauth://totp/'), r.text);
      const stored = (await rosterDb.query(`SELECT secret_enc FROM roster_totp WHERE agent_email = $1`, [C(2).official]))[0];
      check('the key is stored encrypted', Boolean(stored) && !stored.secret_enc.includes(secret));
      r = await swap(good());
      check('a setup that was never confirmed does not count', r.status === 409 && r.json.code === 'NO_CODE', msg(r));
      r = await call('POST', '/api/roster/totp/confirm', { token: tok(C(2).login), body: { code: bad() } });
      check('a wrong first code does not confirm it', r.status === 400 && r.json.code === 'BAD_CODE', msg(r));
      r = await call('POST', '/api/roster/totp/confirm', { token: tok(C(2).login), body: { code: good() } });
      check('the right code confirms it', r.status === 200, msg(r));
      r = await call('POST', '/api/roster/totp/setup', { token: tok(C(2).login), body: {} });
      check('a confirmed code cannot be replaced by setting up again', r.status === 409 && r.json.code === 'ALREADY_SET_UP', msg(r));
      r = await call('POST', '/api/roster/totp/setup', { token: tok(L.tlC), body: {} });
      check('a TL cannot set up a code', r.status === 403, msg(r));

      r = await call('GET', '/api/roster/swap-options', { token: tok(C(1).login) });
      const mate = (r.json.colleagues as any[])?.find((c) => c.agentEmail === w2.agentEmail);
      check('B sees their own Thursday and A as ready to swap', r.json.mine?.some((m: any) => m.entryId === w1.id && m.day === '2026-12-17') && mate?.ready === true, r.text.slice(0, 300));
      check('… but never the Wednesday of A: colleagues come without days', !r.text.includes('2026-12-16') && !r.text.includes(w2.id), r.text.slice(0, 300));

      now += 90_000;
      r = await swap(bad());
      check('a wrong code does not swap', r.status === 400 && r.json.code === 'BAD_CODE', msg(r));
      const wrongDay = (code: string) => call('POST', '/api/roster/swaps/with-code', { token: tok(C(1).login), body: { myEntryId: w1.id, partnerEmail: w2.agentEmail, partnerDay: '2026-12-18', code, requestId: rid() } });
      r = await wrongDay(bad());
      check('a wrong day with a wrong code says only that the code is wrong (no hint about the day)', r.status === 400 && r.json.code === 'BAD_CODE', msg(r));
      r = await wrongDay(good());
      check('with the code of A, a wrong day is refused (NO_MATCH) and nothing is swapped', r.status === 409 && r.json.code === 'NO_MATCH' && /TL/.test(r.json.error), msg(r));
      now += 30_000;
      const spent = good();
      const reqId = 'req-code-swap-0001';
      r = await swap(spent, reqId);
      check('A\'s code agrees the swap, which then waits for the TL', r.status === 200 && r.json.swap.status === 'awaiting_tl', r.text);
      const firstSwap = r.json.swap?.id;
      const offs = async (i: number) => ((await call('GET', '/api/roster/me', { token: tok(C(i).login) })).json.entries as any[]).filter((e) => e.status === 'approved' && e.day >= '2026-12-14' && e.day <= '2026-12-20').map((e) => `${e.day}:${e.source}`).join();
      check('nothing moves before the TL approves', (await offs(1)).startsWith('2026-12-17') && (await offs(2)).startsWith('2026-12-16'), `${await offs(1)} / ${await offs(2)}`);
      const told = async (login: string) => (await call('GET', '/api/notifications?limit=50', { token: tok(login) })).json.items as any[];
      check('A and the TL are told it is waiting', (await told(C(2).login)).some((x) => x.kind === 'swap_accepted') && (await told(L.tlC)).some((x) => x.kind === 'swap_approval_needed' && /weekly off swap/.test(x.body)));
      await call('POST', `/api/roster/swaps/${firstSwap}/decision`, { token: tok(L.tlC), body: { decision: 'approve' } });
      check('B now has Wednesday and A has Thursday', (await offs(1)) === '2026-12-16:swap' && (await offs(2)) === '2026-12-17:swap', `${await offs(1)} / ${await offs(2)}`);
      r = await swap(spent, reqId);
      check('sending the same request again does not swap back', r.status === 200 && r.json.replayed === true, r.text);
      const inbox = async (login: string) => (await call('GET', '/api/notifications?limit=50', { token: tok(login) })).json.items as any[];
      check('A is told once it is approved', (await inbox(C(2).login)).some((x) => x.kind === 'swap_applied'));

      const mineNow = async (i: number) => ((await call('GET', '/api/roster/me', { token: tok(C(i).login) })).json.entries as any[]).find((e) => e.status === 'approved' && e.day >= '2026-12-14' && e.day <= '2026-12-20');
      const n1 = await mineNow(1);
      const n2 = await mineNow(2);
      const back = (code: string) => call('POST', '/api/roster/swaps/with-code', { token: tok(C(1).login), body: { myEntryId: n1.id, partnerEmail: n2.agentEmail, partnerDay: n2.day, code, requestId: rid() } });
      r = await back(spent);
      check('a used code cannot be used again (CODE_USED)', r.status === 409 && r.json.code === 'CODE_USED', msg(r));
      for (let k = 0; k < 4; k++) r = await back(bad());
      r = await back(bad());
      now += 30_000;
      r = await back(good());
      check('after 5 wrong codes even the right one is refused for a while (CODE_LOCKED)', r.status === 429 && r.json.code === 'CODE_LOCKED', msg(r));
      now += 16 * 60_000;
      r = await back(good());
      check('and works again after 15 minutes', r.status === 200 && r.json.swap.status === 'awaiting_tl', msg(r));

      r = await call('POST', '/api/roster/totp/reset', { token: tok(C(1).login), body: { agentEmail: C(2).official } });
      check('an agent cannot reset a code', r.status === 403, msg(r));
      r = await call('POST', '/api/roster/totp/reset', { token: tok(L.tlB), body: { agentEmail: C(2).official } });
      check('another team\'s TL cannot either (404)', r.status === 404, msg(r));
      r = await call('GET', '/api/roster/totp', { token: tok(L.tlC) });
      check('the TL sees who has set one up, never the key', r.status === 200 && r.json.agents.length === 1 && !r.text.includes(secret), r.text);
      r = await call('POST', '/api/roster/totp/reset', { token: tok(L.tlC), body: { agentEmail: C(2).official } });
      check('the TL can reset it', r.status === 200 && (await call('GET', '/api/roster/totp', { token: tok(C(2).login) })).json.enrolled === false, msg(r));
      // The same for Store Callers, then cancelling a confirmed day
      now = ist('2026-12-14', 12, 0);
      const approvedStoreWo = async (i: number, day: string) => {
        const entry = (await book(B(i).login, day)).json?.entry as any;
        await call('POST', `/api/roster/entries/${entry.id}/decision`, { token: tok(L.tlB), body: { decision: 'approve' } });
        return entry;
      };
      const s1 = await approvedStoreWo(1, '2026-12-17');
      const s2 = await approvedStoreWo(2, '2026-12-16');
      check('a first weekly off asks nothing of the TL', !(await inbox(L.tlB)).some((x) => x.kind === 'approval_needed' && /17 Dec/.test(x.body)));
      // only a change needs the TL: another day after a confirmed one was given up is still a change
      const booked3 = await book(C(3).login, '2026-12-22');
      const first3 = booked3.json.entry;
      await call('POST', `/api/roster/entries/${first3.id}/cancel`, { token: tok(C(3).login), body: {} });
      await call('POST', `/api/roster/entries/${first3.id}/cancel-decision`, { token: tok(L.tlC), body: { decision: 'approve' } });
      let again = await book(C(3).login, '2026-12-23');
      check('moving a confirmed weekly off to another day waits for the TL', again.status === 200 && again.json.entry.status === 'pending' && /needs your TL/.test(again.json.message), again.text);
      check('the TL is told it is a change', (await inbox(L.tlC)).some((x) => x.kind === 'approval_needed' && /23 Dec\. Needs approval: a change to the weekly off/.test(x.body)));
      const week3 = (await call('GET', '/api/roster/me', { token: tok(C(3).login) })).json.weeks.find((w: any) => w.weekStart === '2026-12-21');
      check('the dashboard knows that week already had one', week3?.hadWo === true, JSON.stringify(week3));
      // a request that was only ever waiting, then withdrawn, does not count
      const sat = (await book(C(4).login, '2026-12-26')).json.entry;
      await call('POST', `/api/roster/entries/${sat.id}/cancel`, { token: tok(C(4).login), body: {} });
      again = await book(C(4).login, '2026-12-24');
      check('after withdrawing a request that was never approved, the next one is still the first', again.status === 200 && again.json.entry.status === 'approved', again.text);
      const key2: string = (await call('POST', '/api/roster/totp/setup', { token: tok(B(2).login), body: {} })).json.secret;
      await call('POST', '/api/roster/totp/confirm', { token: tok(B(2).login), body: { code: totpCode(key2, totpStep(now)) } });
      now += 60_000;
      r = await call('POST', '/api/roster/swaps/with-code', { token: tok(B(1).login), body: { myEntryId: s1.id, partnerEmail: s2.agentEmail, partnerDay: s2.day, code: totpCode(key2, totpStep(now)), requestId: rid() } });
      check('a Store code swap waits for the TL', r.status === 200 && r.json.swap.status === 'awaiting_tl', r.text);
      const storeSwap = r.json.swap?.id;
      const storeDays = async (i: number) => ((await call('GET', '/api/roster/me', { token: tok(B(i).login) })).json.entries as any[]).filter((e) => e.status === 'approved' && e.day >= '2026-12-14' && e.day <= '2026-12-20').map((e) => e.day).join();
      check('the days do not move before approval', (await storeDays(1)) === '2026-12-17' && (await storeDays(2)) === '2026-12-16');
      check('the Store TL is asked to approve the swap', (await inbox(L.tlB)).some((x) => x.kind === 'swap_approval_needed' && /weekly off swap/.test(x.body)));
      r = await call('POST', `/api/roster/swaps/${storeSwap}/decision`, { token: tok(L.tlB), body: { decision: 'approve' } });
      check('on approval the two days trade places', r.status === 200 && r.json.swap.status === 'applied' && (await storeDays(1)) === '2026-12-16' && (await storeDays(2)) === '2026-12-17', r.text);

      const entryOfB1 = async () => ((await call('GET', '/api/roster/me', { token: tok(B(1).login) })).json.entries as any[]).find((e) => e.day === '2026-12-16' && e.status === 'approved');
      const held = await entryOfB1();
      const act = (path: string, login: string, body: any = {}) => call('POST', `/api/roster/entries/${held.id}/${path}`, { token: tok(login), body });
      r = await act('cancel', B(1).login, { note: 'Plans changed' });
      check('cancelling a confirmed day only asks: the day stays approved', r.status === 200 && r.json.entry.status === 'approved' && r.json.entry.cancelRequested === true, r.text);
      r = await act('cancel', B(1).login);
      check('asking twice changes nothing', r.status === 200 && r.json.entry.cancelRequested === true, r.text);
      const queue = await call('GET', '/api/roster/approvals', { token: tok(L.tlB) });
      check('the request is in the TL\'s queue', (queue.json.entries as any[]).some((e) => e.id === held.id && e.cancelRequested && e.cancelNote === 'Plans changed'), queue.text.slice(0, 300));
      check('the TL is told why approval is needed', (await inbox(L.tlB)).some((x) => x.kind === 'approval_needed' && /cancelling a confirmed weekly off/.test(x.body)));
      r = await act('cancel-decision', B(1).login, { decision: 'approve' });
      check('an agent cannot approve their own cancellation (403)', r.status === 403, msg(r));
      r = await act('cancel-decision', L.tlA, { decision: 'approve' });
      check('nor can another team\'s TL (404)', r.status === 404, msg(r));
      r = await act('cancel-withdraw', B(1).login);
      check('the agent can take the request back', r.status === 200 && r.json.entry.cancelRequested === false && r.json.entry.status === 'approved', r.text);
      await act('cancel', B(1).login);
      r = await act('cancel-decision', L.tlB, { decision: 'reject' });
      check('rejecting a cancellation needs a reason', r.status === 400 && r.json.code === 'NOTE_REQUIRED', msg(r));
      r = await act('cancel-decision', L.tlB, { decision: 'reject', note: 'Sale day' });
      check('rejected: the day off stays', r.status === 200 && r.json.entry.status === 'approved' && r.json.entry.cancelRequested === false, r.text);
      await act('cancel', B(1).login);
      r = await act('cancel-decision', L.tlB, { decision: 'approve' });
      check('approved: the day is cancelled', r.status === 200 && r.json.entry.status === 'cancelled', r.text);

      delete process.env.TOTP_ENC_KEY;
      now = ist('2026-12-03', 10, 0);
    }

    // ------------------------------------------------------------------
    section('rostering: shift times (Store and Pre Sales callers)');
    {
      now = ist('2026-12-03', 10, 0); // Thursday
      const wk = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
      r = await call('GET', '/api/roster/shifts?from=2026-12-07&to=2026-12-13', { token: tok(B(1).login) });
      check('shifts: an agent cannot open the team shift screen (403)', r.status === 403, msg(r));
      r = await call('PUT', '/api/roster/shifts', { token: tok(B(1).login), body: { items: [{ agentEmail: B(1).official, day: '2026-12-07', start: '10:00' }] } });
      check('shifts: an agent cannot set shifts (403)', r.status === 403, msg(r));
      r = await call('GET', '/api/roster/shifts?from=2026-12-07&to=2026-12-13', { token: tok(L.tlA) });
      check('shifts: an HO team has no one with shifts', r.status === 200 && r.json.agents.length === 0, r.text.slice(0, 200));
      r = await call('GET', '/api/roster/shifts?from=2026-12-07&to=2026-12-13', { token: tok(L.tlB) });
      check('shifts: the Store TL sees their Store callers', r.status === 200 && r.json.agents.map((a: any) => a.email).join() === `${B(1).official},${B(2).official}`, r.text.slice(0, 300));
      r = await call('GET', '/api/roster/shifts?from=2026-12-01&to=2027-02-15', { token: tok(L.tlB) });
      check('shifts: more than 62 days at a time is refused', r.status === 400, msg(r));

      r = await book(B(1).login, '2026-12-09');
      check('shifts: b1 books a weekly off on Wednesday', r.status === 200 && r.json.entry.status === 'approved', msg(r));
      r = await call('PUT', '/api/roster/shifts', { token: tok(L.tlB), body: { items: [{ agentEmail: B(1).official, day: '2026-12-07', start: '09:00' }] } });
      check('shifts: a time outside the list is refused', r.status === 400 && r.json.code === 'BAD_SHIFT', msg(r));
      r = await call('PUT', '/api/roster/shifts', { token: tok(L.tlA), body: { items: [{ agentEmail: B(1).official, day: '2026-12-07', start: '10:00' }] } });
      check('shifts: another TL cannot set them (404)', r.status === 404, msg(r));
      r = await call('PUT', '/api/roster/shifts', { token: tok(L.manager), body: { items: [{ agentEmail: A(1).official, day: '2026-12-07', start: '10:00' }] } });
      check('shifts: an HO caller has no shifts', r.status === 400 && r.json.code === 'NOT_SHIFT_AGENT', msg(r));
      r = await call('PUT', '/api/roster/shifts', {
        token: tok(L.tlB),
        body: { items: [...wk.map((day) => ({ agentEmail: B(1).official, day, start: '10:00' })), { agentEmail: B(2).official, day: '2026-12-08', start: '09:30' }, { agentEmail: B(2).official, day: '2026-12-03', start: '09:30' }] },
      });
      check('shifts: a whole week saved; the weekly off and today are skipped and listed',
        r.status === 200 && r.json.saved === 7 && r.json.skipped.length === 2 && r.json.skipped.some((x: any) => x.day === '2026-12-09' && /Weekly off/.test(x.reason)) && r.json.skipped.some((x: any) => x.day === '2026-12-03' && /no longer/.test(x.reason)), r.text);
      r = await call('GET', '/api/roster/me', { token: tok(B(1).login) });
      check('shifts: the agent sees their own six shifts and nobody else\u2019s', r.status === 200 && r.json.shifts.length === 6 && r.json.shifts.every((x: any) => x.start === '10:00') && !r.text.includes(B(2).official), JSON.stringify(r.json?.shifts));
      r = await call('GET', '/api/roster/me', { token: tok(B(2).login) });
      check('shifts: the other agent sees only their own one', r.json.shifts.length === 1 && r.json.shifts[0].day === '2026-12-08' && r.json.shifts[0].start === '09:30', JSON.stringify(r.json?.shifts));
      r = await call('GET', '/api/roster/me', { token: tok(asAgent(1)) });
      check('shifts: an HO caller gets no shift list', r.status === 200 && r.json.shifts === undefined, JSON.stringify(r.json?.shifts));
      r = await call('GET', '/api/notifications', { token: tok(B(1).login) });
      const shiftNotes = (r.json?.items || []).filter((x: any) => x.title === 'Shift times updated');
      check('shifts: one notice per save, naming the days', shiftNotes.length === 1 && /Mon 7 Dec to Sun 13 Dec/.test(shiftNotes[0].body || ''), JSON.stringify(shiftNotes));

      r = await call('PUT', '/api/roster/shifts', { token: tok(L.tlB), body: { items: [{ agentEmail: B(2).official, day: '2026-12-08', start: null }] } });
      check('shifts: a shift can be cleared', r.status === 200 && r.json.cleared === 1 && (await call('GET', '/api/roster/me', { token: tok(B(2).login) })).json.shifts.length === 0, r.text);
      r = await call('PUT', '/api/roster/shifts', { token: tok(L.tlB), body: { items: [{ agentEmail: B(1).official, day: '2026-12-10', start: '11:30' }] } });
      r = await call('GET', '/api/roster/shifts?from=2026-12-07&to=2026-12-13', { token: tok(L.tlB) });
      check('shifts: the screen shows the shifts and the day off', r.json.shifts.length === 6 && r.json.shifts.find((x: any) => x.day === '2026-12-10').start === '11:30' && r.json.offs.some((o: any) => o.agentEmail === B(1).official && o.day === '2026-12-09' && o.kind === 'WO'), r.text.slice(0, 400));

      r = await call('GET', '/api/roster/export-grid?from=2026-12-07&to=2026-12-13', { token: tok(B(1).login) });
      check('grid export: staff only (403)', r.status === 403);
      r = await call('GET', '/api/roster/export-grid?from=2026-12-07&to=2026-12-13', { token: tok(L.tlB) });
      const grid = r.text.trim().split(/\r?\n/);
      check('grid export: Name and one column per date', r.status === 200 && grid[0] === 'Name,Mon 7 Dec 2026,Tue 8 Dec 2026,Wed 9 Dec 2026,Thu 10 Dec 2026,Fri 11 Dec 2026,Sat 12 Dec 2026,Sun 13 Dec 2026', grid[0]);
      check('grid export: shift times, WO for the weekly off, empty where nothing is set',
        grid[1] === 'Store 1,10:00 AM,10:00 AM,WO,11:30 AM,10:00 AM,10:00 AM,10:00 AM' && grid[2] === 'Store 2,,,,,,,', JSON.stringify(grid));
    }

    // ------------------------------------------------------------------
    section('rostering: attendance marks from staffed time (from the 25 Nov pay cycle)');
    {
      check('bands: under 4h 30m A, 4h 30m HD, 8h 29m 59s HD, 8h 30m P',
        attendanceMark(0) === 'A' && attendanceMark(16199) === 'A' && attendanceMark(16200) === 'HD' && attendanceMark(30599) === 'HD' && attendanceMark(30600) === 'P');
      now = ist('2026-12-03', 10, 0);
      const cycleId = (await ensureSeedData()).appConfig.activeCycleId;
      await adminDb.collection('cycles').doc(cycleId).set({ startDate: '2026-10-01', endDate: '2026-11-30' }, { merge: true });
      const bd = (date: string, agentEmail: string, staffed: number) => ({ date, agentEmail, dayType: 1, bio: 0, first: 0, lunch: 0, last: 0, total: 0, acw: 0, idle: 0, staffed, idleAcw: 0 });
      await saveTeamOps(cycleId, [
        bd('2026-11-24', B(1).official, 32400), // before the 25 Nov start: no mark
        bd('2026-11-25', B(1).official, 32400), // 9h: P
        bd('2026-11-26', B(1).official, 18000), // 5h: HD
        bd('2026-11-27', B(1).official, 3600), // 1h: A
        // 28 Nov: no row: UPL
        bd('2026-11-29', B(1).official, 32400), // worked the weekly off
        bd('2026-11-30', B(1).official, 30599), // 8h 29m 59s: HD
        bd('2026-11-28', B(2).official, 30600), // b2 joins on 28 Nov: 8h 30m P, nothing before
      ], null);
      now = ist('2026-11-25', 10, 0); // the TL sets the Sunday off ahead of time
      r = await call('POST', '/api/roster/entries', { token: tok(L.tlB), body: { agentEmail: B(1).official, day: '2026-11-29', kind: 'WO', requestId: rid() } });
      now = ist('2026-12-03', 10, 0);
      check('attendance: the TL gave b1 Sunday 29 Nov off', r.status === 200 && r.json.entry.status === 'approved', msg(r));

      r = await call('GET', '/api/roster/me', { token: tok(B(1).login) });
      const mine = Object.fromEntries((r.json?.attendance || []).map((m: any) => [m.day, m.mark]));
      check('attendance: the agent sees P, HD, A, UPL by staffed time; the weekly off keeps WO; nothing before 25 Nov',
        mine['2026-11-25'] === 'P' && mine['2026-11-26'] === 'HD' && mine['2026-11-27'] === 'A' && mine['2026-11-28'] === 'UPL' && mine['2026-11-29'] === undefined && mine['2026-11-30'] === 'HD' && mine['2026-11-24'] === undefined, JSON.stringify(mine));
      check('attendance: only the marks of the agent', (r.json?.attendance || []).every((m: any) => m.agentEmail === B(1).official));
      check('attendance: no marks after the last day with data (1 Dec onwards)', !(r.json?.attendance || []).some((m: any) => m.day >= '2026-12-01'));
      r = await call('GET', '/api/roster/me', { token: tok(B(2).login) });
      const theirs = Object.fromEntries((r.json?.attendance || []).map((m: any) => [m.day, m.mark]));
      check('attendance: a new joiner has no UPL before their first staffed day', theirs['2026-11-28'] === 'P' && theirs['2026-11-27'] === undefined && theirs['2026-11-29'] === 'UPL', JSON.stringify(theirs));

      r = await call('GET', '/api/roster/team?from=2026-11-25&to=2026-12-24', { token: tok(L.tlB) });
      check('attendance: the TL grid has the marks of the team', r.status === 200 && r.json.attendance.some((m: any) => m.agentEmail === B(1).official && m.day === '2026-11-27' && m.mark === 'A'), r.text.slice(0, 300));
      check('attendance: the TL is prompted about the weekly off b1 worked',
        r.json.workedOff.length === 1 && r.json.workedOff[0].agentEmail === B(1).official && r.json.workedOff[0].day === '2026-11-29' && r.json.workedOff[0].kind === 'WO' && r.json.workedOff[0].staffed === 32400, JSON.stringify(r.json.workedOff));
      r = await call('GET', '/api/roster/team?from=2026-12-07&to=2026-12-13', { token: tok(L.tlB) });
      check('attendance: the prompt stays when the TL looks at a later period', r.json.workedOff.length === 1, JSON.stringify(r.json.workedOff));
      r = await call('GET', '/api/roster/team?from=2026-11-25&to=2026-12-24', { token: tok(L.tlA) });
      check('attendance: another team sees none of it', r.json.workedOff.length === 0 && !r.json.attendance.some((m: any) => m.agentEmail === B(1).official));

      r = await call('GET', '/api/roster/export-grid?from=2026-11-24&to=2026-11-30', { token: tok(L.tlB) });
      const g = r.text.trim().split(/\r?\n/);
      check('attendance: the grid export shows the marks, WO for the day off, nothing before 25 Nov or before the first day of a joiner',
        g[1] === 'Store 1,,P,HD,A,UPL,WO,HD' && g[2] === 'Store 2,,,,,P,UPL,UPL', JSON.stringify(g));
    }

    // ------------------------------------------------------------------
    section('rostering: staff correct past days (marks, weekly offs, leave)');
    {
      now = ist('2026-12-03', 10, 0);
      const fix = (login: string, body: any) => call('PUT', '/api/roster/attendance', { token: tok(login), body });
      const marksOf = async (login: string) => Object.fromEntries(((await call('GET', '/api/roster/me', { token: tok(login) })).json?.attendance || []).map((m: any) => [m.day, m]));
      r = await fix(B(1).login, { agentEmail: B(1).official, day: '2026-11-28', mark: 'HD', reason: 'x' });
      check('corrections: an agent cannot correct attendance (403)', r.status === 403, msg(r));
      r = await fix(L.tlA, { agentEmail: B(1).official, day: '2026-11-28', mark: 'HD', reason: 'x' });
      check('corrections: another TL cannot (404)', r.status === 404, msg(r));
      r = await fix(L.tlB, { agentEmail: B(1).official, day: '2026-11-28', mark: 'HD' });
      check('corrections: a reason is needed', r.status === 400 && r.json.code === 'NOTE_REQUIRED', msg(r));
      r = await fix(L.tlB, { agentEmail: B(1).official, day: '2026-11-24', mark: 'HD', reason: 'x' });
      check('corrections: not before 25 Nov', r.status === 409 && r.json.code === 'WINDOW', msg(r));
      r = await fix(L.tlB, { agentEmail: B(1).official, day: '2026-12-05', mark: 'P', reason: 'x' });
      check('corrections: not for a day still ahead', r.status === 409 && r.json.code === 'WINDOW', msg(r));
      r = await fix(L.tlB, { agentEmail: B(1).official, day: '2026-11-28', mark: 'X', reason: 'x' });
      check('corrections: only P, HD, A or UPL', r.status === 400 && r.json.code === 'BAD_MARK', msg(r));
      r = await fix(L.tlB, { agentEmail: B(1).official, day: '2026-11-28', mark: 'HD', reason: 'Dialer was down, worked half a day' });
      let m = await marksOf(B(1).login);
      check('corrections: the TL turns a UPL into HD; the agent sees HD, with the worked-out mark and the reason kept',
        r.status === 200 && m['2026-11-28']?.mark === 'HD' && m['2026-11-28']?.corrected?.computed === 'UPL' && /Dialer/.test(m['2026-11-28']?.corrected?.reason || ''), JSON.stringify(m['2026-11-28']));
      r = await call('GET', '/api/notifications', { token: tok(B(1).login) });
      check('corrections: the agent is told', (r.json?.items || []).some((x: any) => x.title === 'Attendance corrected' && /28 Nov as HD/.test(x.body || '')), JSON.stringify((r.json?.items || []).slice(0, 2)));
      r = await fix(L.tlB, { agentEmail: B(1).official, day: '2026-11-29', mark: 'P', reason: 'x' });
      check('corrections: a day with a weekly off is changed through the day off', r.status === 409 && r.json.code === 'DAY_OFF', msg(r));

      const team = await call('GET', '/api/roster/team?from=2026-11-25&to=2026-12-24', { token: tok(L.tlB) });
      const wo29 = team.json.entries.find((e: any) => e.agentEmail === B(1).official && e.day === '2026-11-29' && e.status === 'approved');
      r = await call('POST', `/api/roster/entries/${wo29.id}/revoke`, { token: tok(L.tlB), body: { note: 'Worked that day; WO moves to 2 Dec' } });
      check('corrections: the TL withdraws the weekly off b1 worked (past day)', r.status === 200 && r.json.entry.status === 'revoked', msg(r));
      r = await call('POST', '/api/roster/entries', { token: tok(L.tlB), body: { agentEmail: B(1).official, day: '2026-11-27', kind: 'WO', requestId: rid() } });
      check('corrections: a past day off needs a reason', r.status === 400 && r.json.code === 'NOTE_REQUIRED', msg(r));
      r = await call('POST', '/api/roster/entries', { token: tok(L.tlB), body: { agentEmail: B(1).official, day: '2026-11-27', kind: 'WO', requestId: rid(), reason: 'Was on WO, not absent' } });
      check('corrections: the TL sets a past weekly off (confirmed at once)', r.status === 200 && r.json.entry.status === 'approved', msg(r));
      r = await call('POST', '/api/roster/entries', { token: tok(L.tlB), body: { agentEmail: B(1).official, day: '2026-11-20', kind: 'WO', requestId: rid(), reason: 'too early' } });
      check('corrections: not before 25 Nov', r.status === 409 && r.json.code === 'WINDOW', msg(r));
      r = await call('POST', '/api/roster/entries', { token: tok(B(1).login), body: { day: '2026-11-30', kind: 'WO', requestId: rid(), reason: 'me' } });
      check('corrections: an agent still cannot book a past day', r.status === 409 && r.json.code === 'WINDOW', msg(r));
      m = await marksOf(B(1).login);
      r = await call('GET', '/api/roster/team?from=2026-11-25&to=2026-12-24', { token: tok(L.tlB) });
      check('corrections: 29 Nov is now P from staffed time, 27 Nov a weekly off, and the worked-day-off prompt is gone',
        m['2026-11-29']?.mark === 'P' && m['2026-11-27'] === undefined && r.json.workedOff.length === 0, JSON.stringify([m['2026-11-29'], m['2026-11-27'], r.json.workedOff]));
      r = await fix(L.tlB, { agentEmail: B(1).official, day: '2026-11-28', mark: null, reason: 'Back to the sheet' });
      m = await marksOf(B(1).login);
      check('corrections: clearing goes back to the worked-out mark', r.status === 200 && m['2026-11-28']?.mark === 'UPL' && !m['2026-11-28']?.corrected, JSON.stringify(m['2026-11-28']));
      r = await fix(L.tlB, { agentEmail: B(2).official, day: '2026-12-03', mark: 'UPL', reason: 'Did not come in today' });
      const t2 = await call('GET', '/api/roster/team?from=2026-11-25&to=2026-12-24', { token: tok(L.tlB) });
      check('corrections: a TL can mark today (closed to them for bookings) and it shows in the grid',
        r.status === 200 && t2.json.attendance.some((x: any) => x.agentEmail === B(2).official && x.day === '2026-12-03' && x.mark === 'UPL' && x.corrected), msg(r));
      r = await call('GET', '/api/roster/export-grid?from=2026-11-25&to=2026-11-30', { token: tok(L.tlB) });
      check('corrections: the grid export follows', r.text.trim().split(/\r?\n/)[1] === 'Store 1,P,HD,WO,UPL,P,HD', r.text);
      r = await call('GET', '/api/roster/audit', { token: tok(L.tlB) });
      check('corrections: they are in the history', (r.json?.items || []).some((x: any) => x.action === 'attendance_set'), r.text.slice(0, 200));
    }

    // ------------------------------------------------------------------
    section('rostering: an agent asks the TL to check a past day');
    {
      now = ist('2026-12-03', 10, 0);
      r = await call('POST', '/api/roster/attendance/query', { token: tok(B(1).login), body: { day: '2026-11-26', note: 'I was at a store visit after 2 PM' } });
      check('query: the agent asks about a past day', r.status === 200 && r.json.ok === true, msg(r));
      r = await call('GET', '/api/notifications', { token: tok(L.tlB) });
      check('query: the TL gets it in the inbox, with the mark and the note', (r.json?.items || []).some((x: any) => x.kind === 'attendance_query' && /Thu 26 Nov/.test(x.title) && /HD, staffed 5h 00m/.test(x.body || '') && /store visit/.test(x.body || '')), JSON.stringify((r.json?.items || []).slice(0, 2)));
      r = await call('POST', '/api/roster/attendance/query', { token: tok(B(1).login), body: { day: '2026-11-26', note: 'again' } });
      check('query: once per day', r.status === 409 && r.json.code === 'ALREADY_ASKED', msg(r));
      r = await call('POST', '/api/roster/attendance/query', { token: tok(B(1).login), body: { day: '2026-12-05', note: 'x' } });
      check('query: not for a day still ahead', r.status === 409 && r.json.code === 'WINDOW', msg(r));
      r = await call('POST', '/api/roster/attendance/query', { token: tok(B(1).login), body: { day: '2026-11-27' } });
      check('query: a note is needed', r.status === 400 && r.json.code === 'NOTE_REQUIRED', msg(r));
      r = await call('POST', '/api/roster/attendance/query', { token: tok(L.tlB), body: { day: '2026-11-27', note: 'x' } });
      check('query: only agents ask', r.status === 403, msg(r));
    }

    // ------------------------------------------------------------------
    section('rostering: allowances (13 WOs per 3 pay cycles, 4 PL days per 2, from 25 Nov)');
    {
      now = ist('2026-12-03', 10, 0);
      const seed = async (email: string, kind: 'WO' | 'PL', days: string[]) => {
        for (const d of days) {
          await rosterDb.query(
            `INSERT INTO roster_entry (agent_email, day, kind, status, needs_approval, team_key, agent_type, location, source, created_by, request_id)
             VALUES ($1, $2::date, $3, 'approved', false, $4, 'HO', 'Dighe', 'tl', 'test', $5)`,
            [email, d, kind, TEAM_A, `seed-${email}-${kind}-${d}`]
          );
        }
      };
      const jan = (from: number, n: number) => Array.from({ length: n }, (_, i) => `2027-01-${String(from + i).padStart(2, '0')}`);
      await seed(A(4).official, 'WO', jan(11, 12)); // 12 of 13 already in 25 Nov - 24 Feb
      r = await call('GET', '/api/roster/me', { token: tok(A(4).login) });
      const woNow = (r.json?.allowances || []).find((x: any) => x.kind === 'WO');
      check('allowances: the agent sees WOs used and left for 25 Nov - 24 Feb', woNow?.used === 12 && woNow?.limit === 13 && woNow?.from === '2026-11-25' && woNow?.to === '2027-02-24', JSON.stringify(r.json?.allowances));
      r = await book(A(4).login, '2026-12-27');
      check('allowances: the 13th weekly off can be booked', r.status === 200, msg(r));
      r = await book(A(4).login, '2026-12-26');
      check('allowances: the 14th is refused, naming the block', r.status === 409 && r.json.code === 'ALLOWANCE' && /all 13 weekly offs for 25 Nov 2026/.test(r.json.error), msg(r));
      r = await call('POST', '/api/roster/entries', { token: tok(L.tlA), body: { agentEmail: A(4).official, day: '2026-12-26', kind: 'WO', requestId: rid() } });
      check('allowances: the reporting TL can add one beyond the limit', r.status === 200 && r.json.entry.status === 'approved', msg(r));
      r = await call('GET', '/api/roster/team', { token: tok(L.tlA) });
      const teamWo = (r.json?.allowances?.[A(4).official] || []).find((x: any) => x.kind === 'WO');
      check('allowances: the TL sees the agent over the limit (TL-added days count)', teamWo?.used === 14, JSON.stringify(teamWo));

      // Top Agent 5 up to 3 planned leave days in 25 Nov - 24 Jan (an earlier section already asked for one)
      const plHad = (await rosterDb.query(`SELECT count(*)::int AS n FROM roster_entry WHERE agent_email = $1 AND kind = 'PL' AND status IN ('pending','approved') AND day BETWEEN '2026-11-25' AND '2027-01-24'`, [A(5).official]))[0].n;
      await seed(A(5).official, 'PL', ['2027-01-04', '2027-01-05', '2027-01-06'].slice(0, Math.max(0, 3 - plHad)));
      r = await book(A(5).login, '2026-12-30', 'PL');
      check('allowances: the 4th planned leave day can be requested', r.status === 200 && r.json.entry.status === 'pending', msg(r));
      r = await book(A(5).login, '2026-12-31', 'PL');
      check('allowances: the 5th is refused (25 Nov - 24 Jan)', r.status === 409 && r.json.code === 'ALLOWANCE' && /all 4 planned leave days for 25 Nov 2026/.test(r.json.error), msg(r));
      r = await call('POST', '/api/roster/entries', { token: tok(L.tlA), body: { agentEmail: A(5).official, day: '2026-12-31', kind: 'PL', requestId: rid() } });
      check('allowances: the TL can add planned leave beyond the limit', r.status === 200, msg(r));
      await seed(A(6).official, 'PL', ['2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28']);
      r = await call('GET', '/api/roster/me', { token: tok(A(6).login) });
      const pls = (r.json?.allowances || []).filter((x: any) => x.kind === 'PL').map((x: any) => `${x.from}:${x.used}`);
      check('allowances: days in the next block count there, not in this one', pls.join() === '2026-11-25:0,2027-01-25:4', pls.join());
      r = await call('POST', '/api/roster/entries/' + (await rosterDb.query(`SELECT id::text AS id FROM roster_entry WHERE agent_email = $1 AND day = '2026-12-27'`, [A(4).official]))[0].id + '/cancel', { token: tok(A(4).login), body: {} });
      r = await call('GET', '/api/roster/me', { token: tok(A(4).login) });
      check('allowances: a withdrawn request frees its place', ((r.json?.allowances || []).find((x: any) => x.kind === 'WO')?.used ?? -1) === 13, JSON.stringify(r.json?.allowances));
    }

    // ------------------------------------------------------------------
    section('rostering: optional holidays (OH, 4 a calendar year, on listed days)');
    {
      now = ist('2026-12-03', 10, 0);
      r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { optionalHolidays: [{ date: '2026-02-30', name: 'Bad' }] } });
      check('OH list: a date that does not exist is refused', r.status === 400 && /not a date/.test(r.json.error), r.text);
      r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { optionalHolidays: [{ date: '2026-12-25', name: 'A' }, { date: '2026-12-25', name: 'B' }] } });
      check('OH list: a day listed twice is refused', r.status === 400 && /twice/.test(r.json.error), r.text);
      r = await call('POST', '/api/admin/config', { token: tok(L.manager), body: { optionalHolidays: [] } });
      check('OH list: only the Super Admin sets it', r.status === 403, `${r.status}`);
      const list = ['2026-12-25', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'].map((date, i) => ({ date, name: `Holiday ${i + 1}` }));
      r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { optionalHolidays: list } });
      check('OH list: the Super Admin saves it, sorted by date', r.status === 200 && r.json.config.optionalHolidays.map((h: any) => h.date).join() === '2026-12-21,2026-12-22,2026-12-23,2026-12-24,2026-12-25', r.text.slice(0, 300));

      const who = B(2);
      r = await call('GET', '/api/roster/me', { token: tok(who.login) });
      const ohAllow = (r.json?.allowances || []).find((x: any) => x.kind === 'OH');
      check('OH: the agent sees the listed holidays and 0 of 4 used for 2026', r.json.holidays?.length === 5 && ohAllow?.label === '2026' && ohAllow?.used === 0 && ohAllow?.limit === 4, JSON.stringify([r.json.holidays, ohAllow]));
      r = await book(who.login, '2026-12-28', 'OH' as any);
      check('OH: only on a listed holiday', r.status === 409 && r.json.code === 'NOT_HOLIDAY', msg(r));
      await call('PUT', '/api/roster/limits', { token: tok(L.tlB), body: { team: TEAM_B, day: '2026-12-22', maxInactive: 0 } });
      const usedBefore = (await call('GET', '/api/roster/me', { token: tok(who.login) })).json.days.find((d: any) => d.day === '2026-12-22')?.used;
      r = await book(who.login, '2026-12-22', 'OH' as any);
      check('OH: asked for on a listed day, it waits for the TL, even when the team is at its daily limit', r.status === 200 && r.json.entry.status === 'pending' && r.json.entry.kind === 'OH', msg(r));
      const usedAfter = (await call('GET', '/api/roster/me', { token: tok(who.login) })).json.days.find((d: any) => d.day === '2026-12-22')?.used;
      check('OH: it does not use one of the team\u2019s daily places', usedBefore === usedAfter, `${usedBefore} -> ${usedAfter}`);
      r = await call('POST', `/api/roster/entries/${r.json.entry.id}/decision`, { token: tok(L.tlB), body: { decision: 'approve' } });
      check('OH: the TL approves it with the day at its limit, and it is not marked over the limit', r.status === 200 && r.json.entry.status === 'approved' && r.json.entry.overLimit === false, msg(r));
      for (const d of ['2026-12-21', '2026-12-23', '2026-12-24']) await book(who.login, d, 'OH' as any);
      r = await book(who.login, '2026-12-25', 'OH' as any);
      check('OH: the 5th in a calendar year is refused', r.status === 409 && r.json.code === 'ALLOWANCE' && /all 4 optional holidays for 2026/.test(r.json.error), msg(r));
      r = await call('POST', '/api/roster/entries', { token: tok(L.tlB), body: { agentEmail: who.official, day: '2026-12-25', kind: 'OH', requestId: rid() } });
      check('OH: the TL cannot add a 5th either (hard cap)', r.status === 409 && r.json.code === 'ALLOWANCE', msg(r));
      r = await call('GET', '/api/roster/export?from=2026-12-21&to=2026-12-25', { token: tok(L.tlB) });
      check('OH: the list export names it', /Optional holiday/.test(r.text), r.text.slice(0, 300));
      r = await call('GET', '/api/notifications', { token: tok(L.tlB) });
      check('OH: the TL is asked to approve, naming it', (r.json?.items || []).some((x: any) => /Optional holiday on/.test(x.body || '')), JSON.stringify((r.json?.items || []).slice(0, 3).map((x: any) => x.body)));
      await call('DELETE', `/api/roster/limits?team=${encodeURIComponent(TEAM_B)}&day=2026-12-22`, { token: tok(L.tlB) });
    }

    // ------------------------------------------------------------------
    section('trainings: PKTs');
    {
      // Every combination of ticks reaches exactly the ticked groups (HO sits in Dighe, so one store city must not cut it off)
      const where: Record<string, string> = { HO: 'Dighe', STORE_ANDHERI: 'Andheri', STORE_BANGALORE: 'Bangalore', PRE_SALES: 'Dighe (Pre Sales)' };
      const staff = PKT_GROUPS.map((g) => ({ id: g.id, officialEmail: `${g.id}@co.in`, agentType: g.type, location: where[g.id] }));
      const wrong = Array.from({ length: 16 }, (_, n) => PKT_GROUPS.filter((_g, i) => n & (1 << i)).map((g) => g.id)).filter(
        (ticks) => staff.filter((a) => inPktAudience(pktGroupAudience(ticks, staff), a)).map((a) => a.id).join() !== ticks.join()
      );
      check('trainings: each combination of ticked groups reaches exactly those groups', wrong.length === 0, JSON.stringify(wrong));
      now = ist('2026-12-03', 10, 0);
      const TRAINER = 'trainer.tanvi@gmail.com';
      await call('POST', '/api/admin/config', { token: tok(L.admin), body: { trainers: [TRAINER] } });
      r = await call('GET', '/api/auth/session', { token: tok(TRAINER) });
      check('trainings: a listed trainer signs in as a trainer', r.status === 200 && r.json.role === 'trainer' && r.json.trainer === true, r.text);
      const meta = { topic: 'SmartGRID basics', pktDate: '2026-12-03', dueDate: '2026-12-05', durationMin: 10, audience: { types: ['HO'], locations: [] } };
      const good = [
        'Question_Number,Question,Question_Type,MCQ_O1,MCQ_O2,MCQ_O3,MCQ_O4,MCQ_Ans,PG_ANS_Keywords,Passing_Marks',
        '1,"Which layer, of these, adapts?",MCQ,Memory foam,Spring,Coir,Latex,1,,2',
        '2,Trial period?,MCQ Question,30 nights,60 nights,100 nights,365 nights,100 nights,,',
        '3,Explain SmartGRID.,Paragraph Question,,,,,,"Grid, pressure ,SUPPORT",',
      ].join('\n');
      r = await call('POST', '/api/trainings/pkts', { token: tok(L.manager), body: { ...meta, csv: good } });
      check('trainings: a manager (not a trainer) cannot upload', r.status === 403, r.text);
      const bad = [
        'Question_Number,Question,Question_Type,MCQ_O1,MCQ_O2,MCQ_O3,MCQ_O4,MCQ_Ans,PG_ANS_Keywords,Passing_Marks',
        '1,Q one,MCQ,a,b,c,,E,,9',
        'x,Q two,Essay,,,,,,,',
        '3,Q three,Paragraph,,,,,,,',
      ].join('\n');
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, csv: bad } });
      const errs: string[] = r.json?.errors || [];
      check('trainings: a bad file is refused with every problem named by row',
        r.status === 400 && errs.some((e) => /Row 2 \(question 1\): an MCQ needs all 4 options/.test(e)) && errs.some((e) => /Row 2 \(question 1\): MCQ_Ans is "E"/.test(e)) &&
        errs.some((e) => /Row 3: Question_Number is "x"/.test(e)) && errs.some((e) => /Row 4 \(question 3\): a Paragraph question needs keywords/.test(e)) && errs.some((e) => /Passing_Marks is 9/.test(e)), JSON.stringify(errs));
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, dueDate: '2026-12-01', audience: { types: [], locations: [] }, csv: good } });
      check('trainings: form problems are listed too', r.status === 400 && (r.json.errors || []).some((e: string) => /due date cannot be before/.test(e)) && (r.json.errors || []).some((e: string) => /Choose who takes it/.test(e)), r.text);
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, csv: good } });
      check('trainings: a good file is saved (2 MCQ, 1 paragraph, pass mark 2)', r.status === 200 && r.json.mcq === 2 && r.json.paragraph === 1 && r.json.pkt.passingMarks === 2 && r.json.pkt.questionCount === 3, r.text);
      const pktId = r.json.pkt.id;
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, csv: good } });
      check('trainings: the same upload again (double click, lost answer) gives the same PKT, not a second one', r.status === 200 && r.json.already === true && r.json.pkt.id === pktId && r.json.mcq === 2, r.text);
      const twice = await Promise.all([1, 2].map(() => call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, topic: 'Twice', audience: { types: ['PRE_SALES'], locations: [] }, csv: good } })));
      check('trainings: two uploads at the same moment save one PKT', twice.every((x) => x.status === 200) && twice[0].json.pkt.id === twice[1].json.pkt.id && twice.filter((x) => x.json.already).length === 1, twice.map((x) => x.text).join(' '));
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, topic: 'Twice', audience: { types: ['PRE_SALES'], locations: [] }, csv: good.replace('Trial period?', 'How long is the trial?') } });
      check('trainings: the same topic with a corrected question is a new PKT', r.status === 200 && !r.json.already && r.json.pkt.id !== twice[0].json.pkt.id, r.text);
      await call('POST', `/api/trainings/pkts/${twice[0].json.pkt.id}/withdraw`, { token: tok(TRAINER) });
      await call('POST', `/api/trainings/pkts/${r.json.pkt.id}/withdraw`, { token: tok(TRAINER) });

      r = await call('GET', '/api/trainings/me', { token: tok(asAgent(1)) });
      check('trainings: an HO agent sees the PKT with its header, not started', r.status === 200 && r.json.items.some((x: any) => x.id === pktId && x.status === 'open' && x.topic === 'SmartGRID basics' && x.durationMin === 10 && x.questionCount === 3 && x.passingMarks === 2), r.text.slice(0, 300));
      r = await call('GET', '/api/trainings/me', { token: tok(B(1).login) });
      check('trainings: a Store agent outside the audience does not', r.status === 200 && !r.json.items.some((x: any) => x.id === pktId), r.text.slice(0, 200));
      r = await call('GET', '/api/trainings/status', { token: tok(asAgent(1)) });
      check('trainings: the tab badge counts it', r.json.pending === 1, r.text);

      r = await call('POST', `/api/trainings/${pktId}/start`, { token: tok(asAgent(1)) });
      check('trainings: starting gives the questions and the end time, never the answers or keywords',
        r.status === 200 && r.json.questions.length === 3 && !/"answer"|keywords|pressure/.test(r.text) && r.json.endsAt === new Date(now + 10 * 60000).toISOString(), r.text.slice(0, 300));
      const firstEnd = r.json.endsAt;
      now += 30000;
      r = await call('POST', `/api/trainings/${pktId}/start`, { token: tok(asAgent(1)) });
      check('trainings: a repeated start (its answer was lost) gives the same attempt with the same end time', r.status === 200 && r.json.endsAt === firstEnd && r.json.questions.length === 3, r.text.slice(0, 200));
      r = await call('GET', '/api/trainings/me', { token: tok(asAgent(1)) });
      check('trainings: reading the list does not end a running test', r.json.agent === A(1).official && r.json.items.find((x: any) => x.id === pktId)?.status === 'in_progress', r.text.slice(0, 300));
      r = await call('PUT', `/api/trainings/${pktId}/answers`, { token: tok(asAgent(1)), body: { answers: { 1: '1', 2: '2' } } });
      check('trainings: answers are saved as the agent goes', r.status === 200, r.text);
      r = await call('POST', `/api/trainings/${pktId}/start`, { token: tok(asAgent(1)) });
      check('trainings: it cannot be started twice once something is answered', r.status === 409 && /already taken/.test(r.json.error), r.text);
      r = await call('POST', `/api/trainings/${pktId}/submit`, { token: tok(asAgent(1)), body: { agent: A(2).official, answers: { 1: '4' }, reason: 'left_page' } });
      check('trainings: answers kept for another agent are not taken as this one\u2019s', r.status === 403, r.text);
      now += 4 * 60000;
      r = await call('POST', `/api/trainings/${pktId}/submit`, { token: tok(asAgent(1)), body: { answers: { 2: '3', 3: 'The grid spreads PRESSURE and gives support' }, reason: 'submitted' } });
      check('trainings: submitted: MCQ by option, paragraph with every keyword (case ignored): 3 of 3, passed', r.status === 200 && r.json.score === 3 && r.json.passed === true && r.json.reason === 'submitted', r.text);
      r = await call('POST', `/api/trainings/${pktId}/submit`, { token: tok(asAgent(1)), body: { answers: { 1: '4' } } });
      check('trainings: a second submit changes nothing', r.json.score === 3, r.text);
      r = await call('GET', '/api/trainings/me', { token: tok(asAgent(1)) });
      check('trainings: the agent sees it completed with the marks', r.json.items.find((x: any) => x.id === pktId)?.status === 'completed' && r.json.items.find((x: any) => x.id === pktId)?.score === 3, r.text.slice(0, 300));

      // Agent 2 leaves the page and the submit does not arrive: the browser sends it again when the list opens
      await call('POST', `/api/trainings/${pktId}/start`, { token: tok(asAgent(2)) });
      await call('PUT', `/api/trainings/${pktId}/answers`, { token: tok(asAgent(2)), body: { answers: { 1: '1', 3: 'grid only' } } });
      const again = await Promise.all([1, 2].map(() => call('POST', `/api/trainings/${pktId}/submit`, { token: tok(asAgent(2)), body: { agent: A(2).official, answers: { 1: '1', 3: 'grid only' }, reason: 'left_page' } })));
      check('trainings: two submits at the same moment both give the saved result', again.every((x) => x.status === 200 && x.json.score === 1 && x.json.reason === 'left_page'), again.map((x) => x.text).join(' '));
      r = await call('GET', '/api/trainings/me', { token: tok(asAgent(2)) });
      const a2 = r.json.items.find((x: any) => x.id === pktId);
      check('trainings: an attempt left open is finished as "left the PKT", with the saved answers marked (paragraph missing keywords = 0)', a2?.status === 'completed' && a2?.submitReason === 'left_page' && a2?.score === 1 && a2?.passed === false, JSON.stringify(a2));
      // Agent 3 runs out of time
      await call('POST', `/api/trainings/${pktId}/start`, { token: tok(asAgent(3)) });
      await call('PUT', `/api/trainings/${pktId}/answers`, { token: tok(asAgent(3)), body: { answers: { 1: '1', 2: '3' } } });
      now += 11 * 60000;
      r = await call('PUT', `/api/trainings/${pktId}/answers`, { token: tok(asAgent(3)), body: { answers: { 3: 'grid pressure support' } } });
      check('trainings: answers after the time are refused', r.status === 409, r.text);
      r = await call('POST', `/api/trainings/${pktId}/start`, { token: tok(asAgent(3)) });
      check('trainings: an old attempt is not given back', r.status === 409, r.text);
      r = await call('POST', `/api/trainings/${pktId}/submit`, { token: tok(asAgent(3)), body: { answers: { 3: 'grid pressure support' }, reason: 'submitted' } });
      check('trainings: a submit that arrives after the time counts only what was saved in time', r.status === 200 && r.json.score === 2 && r.json.reason === 'time_up', r.text);

      r = await call('GET', `/api/trainings/pkts/${pktId}/drilldown`, { token: tok(TRAINER) });
      const rowOf = (e: string) => (r.json?.rows || []).find((x: any) => x.agentEmail === e);
      check('trainings: drilldown for the trainer: marks, % and pass for each agent; time-up finished',
        r.status === 200 && rowOf(A(1).official)?.score === 3 && rowOf(A(1).official)?.pct === 100 && rowOf(A(2).official)?.pct === 33.3 && rowOf(A(3).official)?.submitReason === 'time_up' && rowOf(A(3).official)?.score === 2 && rowOf(A(4).official)?.status === 'open' && !rowOf(B(1).official), JSON.stringify((r.json?.rows || []).slice(0, 4)));
      r = await call('GET', `/api/trainings/pkts/${pktId}/drilldown`, { token: tok(L.tlB) });
      check('trainings: a TL sees only their own team (none of team B is in this PKT)', r.status === 200 && r.json.rows.length === 0, r.text.slice(0, 200));
      r = await call('GET', `/api/trainings/pkts/${pktId}/drilldown`, { token: tok(asAgent(1)) });
      check('trainings: agents cannot open the drilldown', r.status === 403);
      r = await call('GET', `/api/trainings/pkts/${pktId}/answers?agent=${encodeURIComponent(A(2).official)}`, { token: tok(TRAINER) });
      check('trainings: the trainer can read an agent\u2019s answers with marks', r.status === 200 && r.json.items[2].given === 'grid only' && r.json.items[2].mark === 0 && r.json.items[0].mark === 1, r.text.slice(0, 300));
      r = await call('GET', '/api/trainings/pkts', { token: tok(L.tlA) });
      const sumA = (r.json?.items || []).find((x: any) => x.id === pktId);
      check('trainings: the PKT list counts for the TL\u2019s team', sumA?.assigned === 6 && sumA?.completed === 3 && sumA?.passed === 2, JSON.stringify(sumA));

      // Reminders: at most every 6 hours, only while a PKT is still to do
      r = await call('GET', '/api/notifications', { token: tok(asAgent(4)) });
      const first = (r.json?.items || []).filter((x: any) => x.kind === 'pkt_reminder').length;
      check('trainings: agents with the PKT to do were reminded', first === 1, JSON.stringify((r.json?.items || []).slice(0, 2)));
      now += 60 * 60000;
      await call('GET', '/api/trainings/status', { token: tok(asAgent(4)) });
      r = await call('GET', '/api/notifications', { token: tok(asAgent(4)) });
      check('trainings: not again within 6 hours', (r.json?.items || []).filter((x: any) => x.kind === 'pkt_reminder').length === 1);
      now += 6 * 3600000;
      await call('GET', '/api/trainings/status', { token: tok(asAgent(4)) });
      r = await call('GET', '/api/notifications', { token: tok(asAgent(4)) });
      check('trainings: again after 6 hours', (r.json?.items || []).filter((x: any) => x.kind === 'pkt_reminder').length === 2);
      r = await call('GET', '/api/notifications', { token: tok(asAgent(1)) });
      check('trainings: an agent who finished is not reminded again', (r.json?.items || []).filter((x: any) => x.kind === 'pkt_reminder').length <= 1);

      // Selected agents: a PKT for a few named agents, whatever their group; more can be added later
      const oneQ = ['Question_Number,Question,Question_Type,MCQ_O1,MCQ_O2,MCQ_O3,MCQ_O4,MCQ_Ans,PG_ANS_Keywords,Passing_Marks', '1,Pick one,MCQ,a,b,c,d,1,,1'].join('\n');
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, topic: 'Refresher', audience: { types: [], locations: [], agents: ['nobody@co.in'] }, csv: oneQ } });
      check('selected agents: an unknown agent is refused', r.status === 400 && /nobody@co.in/.test(r.json.error), r.text);
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, topic: 'Refresher', audience: { types: [], locations: [] }, csv: oneQ } });
      check('selected agents: with no group and no agent it is refused', r.status === 400 && (r.json.errors || []).some((e: string) => /Choose who takes it/.test(e)), r.text);
      r = await call('POST', '/api/trainings/pkts', { token: tok(TRAINER), body: { ...meta, topic: 'Refresher', audience: { types: [], locations: [], agents: [A(5).official, B(1).official.toUpperCase()] }, csv: oneQ } });
      const refId = r.json?.pkt?.id;
      check('selected agents: a PKT for two named agents (one HO, one Store) is saved', r.status === 200 && refId, r.text);
      const sees = async (login: string) => (await call('GET', '/api/trainings/me', { token: tok(login) })).json.items.some((x: any) => x.id === refId);
      check('selected agents: only they see it', (await sees(asAgent(5))) && (await sees(B(1).login)) && !(await sees(asAgent(6))), '');
      r = await call('GET', '/api/notifications', { token: tok(B(1).login) });
      check('selected agents: they are reminded straight away', (r.json?.items || []).some((x: any) => x.kind === 'pkt_reminder' && /Refresher/.test(x.body || '')), JSON.stringify((r.json?.items || []).slice(0, 2)));
      r = await call('POST', `/api/trainings/pkts/${refId}/agents`, { token: tok(L.manager), body: { agents: [A(6).official] } });
      check('add agents: only a trainer can', r.status === 403, r.text);
      r = await call('POST', `/api/trainings/pkts/${refId}/agents`, { token: tok(TRAINER), body: { agents: [A(6).official, A(5).official] } });
      check('add agents: a new agent is added, one who already had it is counted', r.status === 200 && r.json.added === 1 && r.json.already === 1, r.text);
      check('add agents: the added agent now sees it', await sees(asAgent(6)), '');
      r = await call('GET', '/api/notifications', { token: tok(asAgent(6)) });
      check('add agents: and is reminded straight away', (r.json?.items || []).some((x: any) => x.kind === 'pkt_reminder' && /Refresher/.test(x.body || '')), JSON.stringify((r.json?.items || []).slice(0, 2)));
      r = await call('POST', `/api/trainings/pkts/${pktId}/agents`, { token: tok(TRAINER), body: { agents: [B(2).official] } });
      check('add agents: also works on a group PKT (a Store agent added to an HO PKT)', r.status === 200 && r.json.added === 1 && (await sees(B(2).login)) === false, r.text);
      const b2Sees = (await call('GET', '/api/trainings/me', { token: tok(B(2).login) })).json.items.some((x: any) => x.id === pktId);
      check('add agents: the Store agent sees the HO PKT', b2Sees, '');
      r = await call('GET', `/api/trainings/pkts/${refId}/drilldown`, { token: tok(TRAINER) });
      check('selected agents: the drilldown lists exactly the selected agents', (r.json?.rows || []).map((x: any) => x.agentEmail).sort().join() === [A(5).official, A(6).official, B(1).official].sort().join(), JSON.stringify((r.json?.rows || []).map((x: any) => x.agentEmail)));

      now = ist('2026-12-06', 10, 0);
      r = await call('POST', `/api/trainings/${pktId}/start`, { token: tok(asAgent(5)) });
      check('trainings: after the due date it cannot be started', r.status === 409 && /due date/.test(r.json.error), r.text);
      r = await call('GET', '/api/trainings/me', { token: tok(asAgent(5)) });
      check('trainings: and shows as missed', r.json.items.find((x: any) => x.id === pktId)?.status === 'missed');
      r = await call('POST', `/api/trainings/pkts/${pktId}/withdraw`, { token: tok(TRAINER) });
      r = await call('GET', '/api/trainings/me', { token: tok(asAgent(5)) });
      const r1 = await call('GET', '/api/trainings/me', { token: tok(asAgent(1)) });
      check('trainings: a withdrawn PKT disappears for those who did not take it, and stays for those who did', !r.json.items.some((x: any) => x.id === pktId) && r1.json.items.some((x: any) => x.id === pktId), r.text.slice(0, 200));
      now = ist('2026-12-03', 10, 0);
    }

    // ------------------------------------------------------------------
    section('rostering: a new incentive cycle starts (carry-over of the previous cycle for 14 days)');
    const activeId = (await ensureSeedData()).appConfig.activeCycleId;
    await adminDb.collection('cycles').doc('old-cycle').set({ name: 'Old', startDate: '2026-10-01', endDate: '2026-11-30' });
    await adminDb.collection('cycles').doc('old-cycle').collection('agents').doc('z1@co.in').set({
      name: 'Zed One', officialEmail: 'z1@co.in', personalEmail: 'z1.login@gmail.com', location: 'Dighe', agentType: 'HO Callers',
      tlOfficialEmail: TEAM_A, tlPersonalEmail: L.tlA, isTest: false, daily: [],
    });
    await adminDb.collection('access').doc('z1.login@gmail.com').set({ role: 'agent', officialEmail: 'z1@co.in', name: 'Zed One', location: 'Dighe' });
    await adminDb.collection('cycles').doc(activeId).set({ startDate: '2026-12-01', endDate: '2026-12-31' }, { merge: true });
    now = ist('2026-12-03', 10, 0);
    r = await call('GET', '/api/roster/me', { token: tok('z1.login@gmail.com') });
    check('two days into the new cycle, an agent who has no data there yet still has a roster (carry-over)', r.status === 200, msg(r));
    await adminDb.collection('cycles').doc(activeId).set({ agentsTabSyncedAt: '2026-12-02T08:00:00Z' }, { merge: true });
    r = await call('GET', '/api/roster/me', { token: tok('z1.login@gmail.com') });
    check('once the new cycle’s Agents tab has synced, the previous cycle is no longer borrowed (someone taken off the sheet is gone)', r.status === 403, msg(r));
    await adminDb.collection('cycles').doc(activeId).set({ agentsTabSyncedAt: null }, { merge: true });
    now = ist('2026-12-20', 10, 0);
    r = await call('GET', '/api/roster/me', { token: tok('z1.login@gmail.com') });
    check('after 14 days the carry-over ends (the agent record is not found)', r.status === 403, msg(r));
  } finally {
    server.close();
    setRosterClockForTests(null);
    setTrainingClockForTests(null);
    setRosterDbForTests(null);
    setRawSheetFetchForTests(null as any);
    if (savedManagerEmails !== undefined) process.env.MANAGER_EMAILS = savedManagerEmails;
    if (savedDbUrl !== undefined) process.env.DATABASE_URL = savedDbUrl;
  }
}
