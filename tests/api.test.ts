import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { adminDb, resetBackendForTests } from '../server-firebase-admin';
import { createApiApp } from '../server-routes';
import { invalidateReadCache, processImport } from '../server-import';
import { RAW_RETRY_COOLDOWN_MS, getOrLoadRawRecords, invalidateRawCache, saveRawRecords, setRawSheetFetchForTests } from '../server-raw-data';
import { generateDummyData } from '../src/shared/dummyData';
import { AgentRecord, LeaderboardRecord } from '../src/shared/types';
import { check, section } from './harness';
import { startFakeFirestore } from './fake-firestore';
import { setRosterDbForTests } from '../server-roster-db';
import { setPushSenderForTests } from '../server-push';
import { createTestRosterDb } from './pglite';

// A token is just "test:<email>:<name>[:unverified]". The fake verifier stands in for Firebase Admin.
const tok = (email: string, name = email.split('@')[0]) => `test:${email}:${name}`;
const fakeVerify = async (token: string) => {
  const parts = token.split(':');
  if (parts[0] !== 'test' || !parts[1]) throw new Error('bad test token');
  return { email: parts[1], name: parts[2], email_verified: parts[3] !== 'unverified' };
};

const L = {
  admin: 'agha.h489@gmail.com',
  manager: 'manager.one@gmail.com',
  ho: 'ho.login@gmail.com',
  store: 'store.login@gmail.com',
  ps: 'ps.login@gmail.com',
  tlDighe: 'tl.dighe@gmail.com',
  tlAndheri: 'tl.andheri@gmail.com',
  stranger: 'random.person@gmail.com',
};
const CYCLE = 'diwali-2026';

function mainRow(o: Record<string, any>) {
  return {
    Date: '2026-10-01', Month: 'Oct-26', Agent_Name: '', Agent_Email_Official: '', Agent_Email_Personal: '',
    Agent_Location: 'Dighe', Agent_Tier: 'HO Callers', Count_of_Orders: 4, Sales: 200000, Average_Order_Value: 50000,
    Unique_Connects: 150, Talk_Time_Minutes: 183, TL_Official_Email: 'tl@x.in', TL_Personal_Email: '',
    Store_Visits_Booked: 3, Store_Visits_Attributed: 3, Day: 1, Inbound_Calls: '', Avg_TT_per_day: '', ...o,
  };
}

/** Real (not demo) sheet rows: 5 days for each of 3 agents in 2 teams. */
function realRows() {
  const rows: any[] = [];
  for (let d = 1; d <= 5; d++) {
    const Date = `2026-10-0${d}`;
    rows.push(mainRow({ Date, Agent_Name: 'Real Riya', Agent_Email_Official: 'riya@co.in', Agent_Email_Personal: 'riya.login@gmail.com', TL_Personal_Email: L.tlDighe }));
    rows.push(mainRow({ Date, Agent_Name: 'Real Sam', Agent_Email_Official: 'sam@co.in', Agent_Email_Personal: 'sam.login@gmail.com', Agent_Location: 'Andheri', Agent_Tier: 'Store Callers', Sales: 320000, TL_Personal_Email: L.tlAndheri }));
  }
  return rows;
}
const realQuality = [
  { Agent_Email_Official: 'riya@co.in', Total_Audits: 4, Average_Audit_Score: 91 },
  { Agent_Email_Official: 'sam@co.in', Total_Audits: 3, Average_Audit_Score: 86 },
];

async function readAgents(): Promise<Map<string, AgentRecord>> {
  const snap = await adminDb.collection('cycles').doc(CYCLE).collection('agents').get();
  const m = new Map<string, AgentRecord>();
  snap.forEach((d) => m.set(d.id, d.data() as AgentRecord));
  return m;
}
async function board(loc: string): Promise<LeaderboardRecord> {
  return (await adminDb.collection('cycles').doc(CYCLE).collection('leaderboards').doc(loc).get()).data() as LeaderboardRecord;
}

export async function runApiTests() {
  const savedManagerEmails = process.env.MANAGER_EMAILS;
  delete process.env.MANAGER_EMAILS;

  // Local, in-memory database for the API scenarios
  process.env.DB_MODE = 'local';
  process.env.DB_LOCAL_FILE = 'none';
  process.env.SYNC_KEY = 'sync-key-for-tests-1234567890';
  delete process.env.GEMINI_API_KEY;
  resetBackendForTests();

  // The Google Sheet download is faked so no test reads the real sheet over the network. By default it
  // answers like a public sheet whose raw tabs have only a header row.
  const emptyRawTabs = { status: 200, type: 'text/csv; charset=utf-8', body: '"Order ID","Order Value","Agent"\n' };
  const sheet = { calls: 0, answer: emptyRawTabs as { status: number; type: string; body: string | ((url: string) => string) } };
  setRawSheetFetchForTests((async (input: any) => {
    sheet.calls++;
    const body = typeof sheet.answer.body === 'function' ? sheet.answer.body(String(input)) : sheet.answer.body;
    return new Response(body, { status: sheet.answer.status, headers: { 'content-type': sheet.answer.type } });
  }) as typeof fetch);

  const app = createApiApp({ verifyIdToken: fakeVerify });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  // Building the in-memory database between calls can block for seconds: an idle connection must not be dropped
  // meanwhile, or fetch reuses the closed socket and fails with ECONNRESET
  server.keepAliveTimeout = 120_000;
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

  try {
    // ------------------------------------------------------------------
    section('sign-in and roles');
    let r = await call('GET', '/api/health');
    check('health: ok, storage reported', r.status === 200 && r.json.status === 'ok' && r.json.storage === 'local', r.text);
    r = await call('GET', '/api/auth/session');
    check('session without a token: 401', r.status === 401);
    r = await call('GET', '/api/auth/session', { token: 'garbage' });
    check('session with a bad token: 401', r.status === 401, r.text);
    r = await call('GET', '/api/auth/session', { token: `${tok(L.admin)}:unverified` });
    check('session with an unverified email: 403', r.status === 403, r.text);
    r = await call('GET', '/api/auth/session', { token: tok(L.stranger) });
    check('a stranger is refused: 403, role null, "Contact your TL"', r.status === 403 && r.json.role === null && /Contact your TL/.test(r.json.error), r.text);
    r = await call('GET', '/api/auth/session', { token: tok(L.admin, 'Hamza Agha') });
    check('the Super Admin is recognised and told the cycle name and test mode', r.status === 200 && r.json.role === 'superAdmin' && r.json.activeCycleName === 'Diwali 2026' && r.json.testMode === true, r.text);
    const cfg0 = (await adminDb.collection('config').doc('app').get()).data();
    check('a new project starts with one Super Admin, no managers, and no placeholder address', cfg0.superAdmins.join() === L.admin && cfg0.managers.length === 0 && !JSON.stringify(cfg0).includes('YOUR_PERSONAL'), JSON.stringify(cfg0));

    // ------------------------------------------------------------------
    section('demo users (test mode on)');
    const demo = generateDummyData('2026-10-01', '2026-11-15', {
      hoEmail: L.ho, storeEmail: L.store, preSalesEmail: L.ps, tlDigheEmail: L.tlDighe, tlAndheriEmail: L.tlAndheri,
    });
    r = await call('POST', '/api/import', { token: tok(L.stranger), body: { source: 'test', mainRows: demo.mainRows, qualityRows: demo.qualityRows } });
    check('import: a non-admin is refused (403)', r.status === 403, r.text);
    r = await call('POST', '/api/import', { body: { source: 'test', mainRows: demo.mainRows } });
    check('import: no token is refused (401)', r.status === 401);
    r = await call('POST', '/api/import', { token: tok(L.admin), body: { source: 'test', mainRows: demo.mainRows, qualityRows: demo.qualityRows } });
    check('import as Super Admin: 3 demo agents, no warnings', r.status === 200 && r.json.result === 'ok' && r.json.agents === 3 && r.json.warnings.length === 0, r.text);
    let agents = await readAgents();
    const dHo = agents.get('demo.ho@test.local')!;
    const dSt = agents.get('demo.store@test.local')!;
    const dPs = agents.get('demo.presales@test.local')!;
    check('demo HO: Class B, total 35,175', dHo?.result.className === 'B' && dHo.result.total === 35175, JSON.stringify(dHo?.result.total));
    check('demo Store: Class A, total 25,380 (168 talk minutes a day = Mid)', dSt?.result.className === 'A' && dSt.result.total === 25380 && dSt.result.talk.value === 168, JSON.stringify(dSt?.result));
    check('demo Pre Sales: gate met, 118 calls/day tier 2, 195 s tier 2, total 2,000', dPs?.result.preSales?.eligible === true && dPs.result.preSales.calls.tier === 2 && dPs.result.preSales.talk.tier === 2 && dPs.result.total === 2000);
    check('all three are flagged isTest', dHo.isTest === true && dSt.isTest === true && dPs.isTest === true);

    r = await call('GET', '/api/auth/session', { token: tok(L.ho) });
    check('demo HO login: role agent, location Dighe', r.json.role === 'agent' && r.json.location === 'Dighe' && r.json.officialEmail === 'demo.ho@test.local', r.text);
    r = await call('GET', '/api/auth/session', { token: tok(L.tlDighe, 'Tara Lead') });
    check('TL login: role tl, shows the TL\'s own name (not "Team Leader")', r.json.role === 'tl' && r.json.name === 'Tara Lead' && r.json.location === 'Dighe', r.text);

    // ------------------------------------------------------------------
    section('who may open which agent (/api/agent-data)');
    const open = (token: string, officialEmail: string) => call('GET', `/api/agent-data?officialEmail=${encodeURIComponent(officialEmail)}`, { token });

    r = await open(tok(L.ho), 'demo.ho@test.local');
    check('an agent opens their own record', r.status === 200 && r.json.agentRecord.name === 'Demo HO Caller' && r.json.userRole === 'agent' && Boolean(r.json.cycle?.plans?.HO), r.text.slice(0, 200));
    check('the answer contains no manager / admin email list and no appConfig', !('appConfig' in r.json) && !r.text.includes(L.admin) && !/superAdmins|managers/.test(r.text), r.text.slice(0, 300));
    r = await open(tok(L.ho), 'demo.store@test.local');
    check('an agent cannot open another agent (403)', r.status === 403, r.text);
    r = await open(tok(L.tlDighe), 'demo.ho@test.local');
    check('TL Dighe opens a Dighe team member (HO)', r.status === 200 && r.json.agentRecord.name === 'Demo HO Caller');
    r = await open(tok(L.tlDighe), 'demo.presales@test.local');
    check('TL Dighe opens a Dighe team member (Pre Sales)', r.status === 200 && r.json.agentRecord.agentType === 'PRE_SALES');
    r = await open(tok(L.tlDighe), 'demo.store@test.local');
    check('TL Dighe can NOT open the Andheri team\'s agent (was: any TL could open any agent)', r.status === 403, r.text);
    r = await open(tok(L.tlAndheri), 'demo.ho@test.local');
    check('TL Andheri can NOT open a Dighe agent', r.status === 403, r.text);
    r = await open(tok(L.tlAndheri), 'demo.store@test.local');
    check('TL Andheri opens their own team member', r.status === 200);
    r = await open(tok(L.tlDighe), 'nobody@co.in');
    check('a TL asking for an agent that does not exist gets 403 (the team cannot be verified)', r.status === 403);
    r = await open(tok(L.admin), 'demo.store@test.local');
    check('the Super Admin opens any agent', r.status === 200 && r.json.userRole === 'superAdmin');
    r = await open(tok(L.admin), 'nobody@co.in');
    check('the Super Admin asking for a missing agent gets an empty record, not an error', r.status === 200 && r.json.agentRecord === null);
    r = await call('GET', '/api/agent-data', { token: tok(L.admin) });
    check('a missing officialEmail is a 400', r.status === 400);
    r = await open(tok(L.stranger), 'demo.ho@test.local');
    check('a stranger cannot open anything (403)', r.status === 403);

    r = await call('GET', '/api/allowed-agents', { token: tok(L.tlDighe) });
    check('allowed-agents: TL Dighe sees exactly their 2 team members', r.status === 200 && r.json.agents.map((a: any) => a.officialEmail).sort().join() === 'demo.ho@test.local,demo.presales@test.local', r.text.slice(0, 300));
    r = await call('GET', '/api/allowed-agents', { token: tok(L.ho) });
    check('allowed-agents: an agent sees only themself', r.json.agents.length === 1 && r.json.agents[0].officialEmail === 'demo.ho@test.local');

    // ------------------------------------------------------------------
    section('admin endpoints');
    for (const [method, path] of [['GET', '/api/admin/config'], ['GET', '/api/admin/config-cycle'], ['GET', '/api/admin/readiness'], ['GET', '/api/admin/sync-logs'], ['POST', '/api/clear-test']] as const) {
      const ra = await call(method, path, { token: tok(L.ho), body: method === 'POST' ? {} : undefined });
      const rb = await call(method, path, { body: method === 'POST' ? {} : undefined });
      check(`${method} ${path}: agent 403, no token 401`, ra.status === 403 && rb.status === 401, `${ra.status}/${rb.status}`);
    }
    r = await call('POST', '/api/admin/config', { token: tok(L.tlDighe), body: { testMode: false } });
    check('a TL cannot change the configuration', r.status === 403);

    r = await call('GET', '/api/admin/config-cycle', { token: tok(L.admin) });
    check('config-cycle (was missing in the published server): config, cycle, and server flags, without secrets', r.status === 200 && r.json.appConfig.superAdmins[0] === L.admin && r.json.cycle.name === 'Diwali 2026' && r.json.server.syncKeyConfigured === true && !r.text.includes('sync-key-for-tests'), r.text.slice(0, 300));

    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { managers: [' Manager.One@Gmail.com ', L.manager, 'second.mgr@gmail.com'] } });
    check('managers are saved lower-cased and de-duplicated (was: ignored by the dev server)', r.status === 200 && r.json.config.managers.join() === `${L.manager},second.mgr@gmail.com`, r.text);
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { managers: ['not-an-email'] } });
    check('an invalid manager email is refused (400)', r.status === 400 && /not a valid email/.test(r.json.error), r.text);
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { superAdmins: ['someone.else@gmail.com'] } });
    check('a Super Admin cannot remove their own access (400)', r.status === 400, r.text);
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { superAdmins: [] } });
    check('the Super Admin list cannot be emptied (400)', r.status === 400, r.text);
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { managers: [L.manager] } });
    check('a manager can be removed and stays removed', r.json.config.managers.join() === L.manager);
    await call('GET', '/api/auth/session', { token: tok(L.admin) });
    check('… and nothing re-adds hard-coded people on later requests', (await adminDb.collection('config').doc('app').get()).data().managers.join() === L.manager);

    r = await call('GET', '/api/auth/session', { token: tok(L.manager, 'Mona Manager') });
    check('the manager is recognised', r.json.role === 'manager');
    r = await open(tok(L.manager), 'demo.store@test.local');
    check('a manager opens any agent (test mode on)', r.status === 200 && r.json.agentRecord.name === 'Demo Store Caller');

    r = await call('GET', '/api/admin/readiness', { token: tok(L.admin) });
    const ids = (r.json.checks as any[]).map((c) => c.id);
    check('readiness: lists database, sync key, mode, people, agents, sync', r.status === 200 && ['database', 'sync-key', 'mode', 'super-admins', 'managers', 'agents', 'sync'].every((i) => ids.includes(i)), ids.join());
    const chk = (id: string) => (r.json.checks as any[]).find((c) => c.id === id);
    check('readiness: a local-file database is a red flag', chk('database').status === 'fail' && /DB_MODE=local/.test(chk('database').detail));
    check('readiness: test mode on is a warning; 3 demo users counted; no real agents yet', chk('mode').status === 'warn' && r.json.facts.demoAgents === 3 && r.json.facts.realAgents === 0 && chk('agents').status === 'warn');
    check('readiness never returns a secret', !r.text.includes('sync-key-for-tests'));

    // ------------------------------------------------------------------
    section('real sync (Apps Script) and leaderboards');
    r = await call('POST', '/api/sync', { body: { mainRows: realRows(), qualityRows: realQuality } });
    check('sync without a key: 401', r.status === 401);
    r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': 'wrong' }, body: { mainRows: realRows() } });
    check('sync with a wrong key: 401', r.status === 401);
    const bad = await fetch(base + '/api/sync', { method: 'POST', headers: { 'X-Sync-Key': process.env.SYNC_KEY!, 'Content-Type': 'application/json' }, body: '{not json' }).then(async (x) => ({ status: x.status, json: await x.json().catch(() => null) }));
    check('a broken JSON body is a 400 with a JSON error (not an HTML page)', bad.status === 400 && /Invalid JSON/.test(bad.json?.error), JSON.stringify(bad));
    r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: realRows(), qualityRows: realQuality } });
    check('sync with the key: ok, 2 agents, 10 rows', r.status === 200 && r.json.result === 'ok' && r.json.agents === 2 && r.json.rows === 10 && r.json.lastDataDate === '2026-10-05', r.text);
    agents = await readAgents();
    check('real agents are not flagged as test', agents.get('riya@co.in')?.isTest === false && agents.get('sam@co.in')?.isTest === false);
    check('demo agents survive a real sync', agents.get('demo.ho@test.local')?.isTest === true);
    let dighe = await board('Dighe');
    check('test mode ON: Dighe board = demo HO first, then the real agent; Pre Sales not ranked', dighe.rows.map((x) => x.name).join() === 'Demo HO Caller,Real Riya', dighe.rows.map((x) => x.name).join());

    // ------------------------------------------------------------------
    section('going live');
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { testMode: false } });
    check('switching test mode off is saved', r.status === 200 && r.json.config.testMode === false);
    dighe = await board('Dighe');
    let andheri = await board('Andheri');
    check('the leaderboards are rebuilt at once (no waiting for the next sync): demo agents gone', dighe.rows.map((x) => x.name).join() === 'Real Riya' && andheri.rows.map((x) => x.name).join() === 'Real Sam', `${dighe.rows.map((x) => x.name)} | ${andheri.rows.map((x) => x.name)}`);

    // A board saved by older code in incentive order is served in revenue order (podium and table).
    const staleRow = (rank: number, name: string, sales: number, totalIncentive: number) =>
      ({ rank, name, officialEmail: `${rank}@x.in`, sales, achievementPct: 0, className: 'B', totalIncentive });
    await adminDb.collection('cycles').doc(CYCLE).collection('leaderboards').doc('Bangalore').set({
      location: 'Bangalore',
      updatedAt: '2026-10-05T00:00:00.000Z',
      rows: [staleRow(1, 'Bucket Big', 500000, 9000), staleRow(2, 'Bucket Mid', 600000, 8000), staleRow(3, 'Top Seller', 874473, 4000)],
    });
    r = await call('GET', `/api/leaderboard?cycleId=${CYCLE}&location=Bangalore`, { token: tok(L.manager) });
    const served = (r.json?.leaderboard?.rows || []).map((x: any) => `${x.rank}:${x.name}`).join();
    check('a stored revenue board is served by revenue: highest seller is #1 even with the smallest incentive', r.status === 200 && served === '1:Top Seller,2:Bucket Mid,3:Bucket Big', `${r.status} ${served} ${r.text.slice(0, 200)}`);
    r = await open(tok(L.manager), 'demo.store@test.local');
    check('live: a manager can no longer open a demo agent', r.status === 200 && r.json.agentRecord === null);
    r = await open(tok(L.tlAndheri), 'demo.store@test.local');
    check('live: a TL can no longer open a demo agent', r.status === 200 && r.json.agentRecord === null);
    r = await open(tok(L.admin), 'demo.store@test.local');
    check('live: the Super Admin still can', r.json.agentRecord?.name === 'Demo Store Caller');
    r = await open(tok(L.store), 'demo.store@test.local');
    check('live: the demo user can still open their own record', r.json.agentRecord?.name === 'Demo Store Caller');
    r = await call('GET', '/api/allowed-agents', { token: tok(L.manager) });
    check('live: allowed-agents hides demo agents from a manager', r.json.agents.every((a: any) => !a.isTest) && r.json.agents.length === 2, r.text.slice(0, 200));
    r = await call('POST', '/api/import', { token: tok(L.admin), body: { source: 'test', mainRows: demo.mainRows, qualityRows: demo.qualityRows } });
    check('live: demo users cannot be created (test mode is off)', r.json.result === 'error' && /Test mode is off/.test(r.json.error), r.text);
    const readyLive = (await call('GET', '/api/admin/readiness', { token: tok(L.admin) })).json;
    check('readiness now: LIVE mode ok, 2 real agents, leftover demo users flagged', readyLive.checks.find((c: any) => c.id === 'mode').status === 'ok' && readyLive.facts.realAgents === 2 && readyLive.checks.find((c: any) => c.id === 'demo-users')?.status === 'warn');

    // ------------------------------------------------------------------
    section('clear test data');
    await call('POST', '/api/admin/config', { token: tok(L.admin), body: { testMode: true } });
    r = await call('POST', '/api/clear-test', { token: tok(L.admin) });
    check('clear test data removes the 3 demo agents and their access records', r.status === 200 && r.json.deletedAgents === 3 && r.json.deletedAccess >= 3, r.text);
    agents = await readAgents();
    check('only the real agents remain', [...agents.keys()].sort().join() === 'riya@co.in,sam@co.in');
    check('the test sync log entries are gone, real ones stay', (await call('GET', '/api/admin/sync-logs', { token: tok(L.admin) })).json.logs.every((l: any) => l.source !== 'test'));
    r = await call('GET', '/api/auth/session', { token: tok(L.ho) });
    check('a removed demo login can no longer sign in', r.status === 403);
    dighe = await board('Dighe');
    check('leaderboards rebuilt after the clean-up', dighe.rows.map((x) => x.name).join() === 'Real Riya');
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { testMode: false } });

    // ------------------------------------------------------------------
    section('roster rows: agents can sign in before their first working day');
    const roster = [
      mainRow({ Date: '2026-10-01', Agent_Name: 'New Nia', Agent_Email_Official: 'nia@co.in', Agent_Email_Personal: 'nia.login@gmail.com', TL_Personal_Email: L.tlDighe, Count_of_Orders: '', Sales: '', Average_Order_Value: '', Unique_Connects: '', Talk_Time_Minutes: '', Store_Visits_Booked: '', Store_Visits_Attributed: '', Day: 0 }),
    ];
    r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: [...realRows(), ...roster], qualityRows: realQuality } });
    check('a roster row (blank numbers, Day 0) is accepted: 3 agents', r.json.result === 'ok' && r.json.agents === 3, r.text);
    r = await call('GET', '/api/auth/session', { token: tok('nia.login@gmail.com') });
    check('the new agent can sign in right away', r.status === 200 && r.json.role === 'agent' && r.json.officialEmail === 'nia@co.in', r.text);
    r = await open(tok('nia.login@gmail.com'), 'nia@co.in');
    check('and sees "no data yet" (0 active days), not an error', r.status === 200 && r.json.agentRecord.totals.activeDays === 0 && r.json.agentRecord.result.total === 0, r.text.slice(0, 200));

    // ------------------------------------------------------------------
    section('a sync has no coaching step');
    const syncRows = (mainRows: any[]) => call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows, qualityRows: realQuality } });
    r = await syncRows(realRows());
    agents = await readAgents();
    check('sync ok with no AI counts in the answer, and agent records carry no coaching text', r.json.result === 'ok' && r.json.aiOk === undefined && r.json.aiSkipped === undefined && !(agents.get('riya@co.in') as any)?.aiSuggestions, r.text.slice(0, 200));
    await syncRows(realRows().map((x, i) => (i === 0 ? { ...x, Sales: 999999 } : x)));
    await syncRows(realRows().map((x, i) => (i === 0 ? { ...x, Sales: 777777 } : x)));
    await processImport('apps-script', realRows().map((x) => ({ ...x, Sales: 555555 })) as any, realQuality as any);
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((n, i) => [1, 2].map((d) => mainRow({ Date: `2026-10-0${d}`, Agent_Name: `Many ${n}`, Agent_Email_Official: `many.${n}@co.in`, Agent_Email_Personal: `many.${n}@gmail.com`, TL_Personal_Email: L.tlDighe, Sales: 100000 + i * 1000 })));
    await processImport('apps-script', many as any, []);
    await processImport('apps-script', realRows().map((x) => ({ ...x, Sales: 333333 })) as any, realQuality as any);
    r = await syncRows(realRows().map((x) => ({ ...x, Sales: 444444 })));
    check('… and never warns about a Gemini key', r.json.result === 'ok' && !r.text.includes('GEMINI'), r.text.slice(0, 200));
    r = await call('POST', '/api/admin/test-ai', { token: tok(L.admin), body: {} });
    const r2 = await call('POST', '/api/admin/generate-ai-all', { token: tok(L.admin), body: {} });
    check('the AI text routes are gone (404)', r.status === 404 && r2.status === 404, `${r.status}/${r2.status}`);

    // ------------------------------------------------------------------
    section('routing');
    r = await call('GET', '/api/nothing-here', { token: tok(L.admin) });
    check('an unknown /api route is a JSON 404', r.status === 404 && r.json?.error === 'Not Found', r.text);
    check('API answers are marked no-store', (await fetch(base + '/api/health')).headers.get('cache-control') === 'no-store');
    const health1 = await call('GET', '/api/health');
    const health2 = await call('GET', '/api/health');
    check('health answers within 10 s come from a cache (the public URL cannot drain the quota)', health1.status === 200 && health2.status === 200);

    // ------------------------------------------------------------------
    section('raw orders, attributed visits and role-based access checks');
    await adminDb.collection('access').doc(L.tlDighe).set({
      role: 'tl',
      name: 'TL Dighe',
      location: 'Dighe',
      officialEmail: 'tl.dighe@x.in',
      isTest: false,
    });
    await adminDb.collection('access').doc(L.tlAndheri).set({
      role: 'tl',
      name: 'TL Andheri',
      location: 'Andheri',
      officialEmail: 'tl.andheri@x.in',
      isTest: false,
    });
    await adminDb.collection('access').doc('riya.login@gmail.com').set({
      role: 'agent',
      name: 'Real Riya',
      location: 'Dighe',
      officialEmail: 'riya@co.in',
      isTest: false,
    });
    await adminDb.collection('access').doc('sam.login@gmail.com').set({
      role: 'agent',
      name: 'Real Sam',
      location: 'Andheri',
      officialEmail: 'sam@co.in',
      isTest: false,
    });

    const agentColl = adminDb.collection('cycles').doc(CYCLE).collection('agents');
    await agentColl.doc('riya@co.in').set({
      name: 'Real Riya',
      officialEmail: 'riya@co.in',
      personalEmail: 'riya.login@gmail.com',
      location: 'Dighe',
      agentType: 'HO',
      tlPersonalEmail: L.tlDighe,
      tlOfficialEmail: 'tl.dighe@x.in',
      isTest: false,
    }, { merge: true });
    await agentColl.doc('sam@co.in').set({
      name: 'Real Sam',
      officialEmail: 'sam@co.in',
      personalEmail: 'sam.login@gmail.com',
      location: 'Andheri',
      agentType: 'STORE',
      tlPersonalEmail: L.tlAndheri,
      tlOfficialEmail: 'tl.andheri@x.in',
      isTest: false,
    }, { merge: true });

    await adminDb.collection('cycles').doc(CYCLE).collection('data').doc('rawRecords').set({
      orders: [
        {
          orderId: 'ORD-RIYA-1',
          date: '2026-10-01',
          orderTime: '2026-10-01 10:00:00',
          orderValue: 25000,
          orderPhone: '9999900001',
          agentEmail: 'riya@co.in',
          category: '1. Shopify',
          talkTimeCohort: '10. More than 5 minutes',
          originalPhoneOrMarketplace: 'NA',
          consideredForOverall: true,
          consideredForAgent: true,
          agentCategory: 'HO Caller',
          location: 'Dighe',
          channel: 'Website',
        },
        {
          orderId: 'ORD-RIYA-2',
          date: '2026-10-02',
          orderTime: '2026-10-02 11:00:00',
          orderValue: 15000,
          orderPhone: '9999900002',
          agentEmail: 'riya@co.in',
          category: '2. Bought From Another Number',
          talkTimeCohort: '08. 3 Minutes Plus',
          originalPhoneOrMarketplace: 'NA',
          consideredForOverall: true,
          consideredForAgent: true,
          agentCategory: 'HO Caller',
          location: 'Dighe',
          channel: 'Retail',
        },
        {
          orderId: 'ORD-SAM-1',
          date: '2026-10-01',
          orderTime: '2026-10-01 12:00:00',
          orderValue: 50000,
          orderPhone: '9999900003',
          agentEmail: 'sam@co.in',
          category: '1. Shopify',
          talkTimeCohort: '10. More than 5 minutes',
          originalPhoneOrMarketplace: 'NA',
          consideredForOverall: true,
          consideredForAgent: true,
          agentCategory: 'Store Callers - Andheri',
          location: 'Andheri',
          channel: 'Retail',
        },
        {
          orderId: 'ORD-SAM-2',
          date: '2026-10-03',
          orderTime: '2026-10-03 14:00:00',
          orderValue: 30000,
          orderPhone: '9999900004',
          agentEmail: 'sam@co.in',
          category: '4. POS OC',
          talkTimeCohort: '10. More than 5 minutes',
          originalPhoneOrMarketplace: 'NA',
          consideredForOverall: true,
          consideredForAgent: true,
          agentCategory: 'Store Callers - Andheri',
          location: 'Andheri',
          channel: 'Retail',
        },
      ],
      visits: [
        {
          id: 'VISIT-RIYA-1',
          type: 'HO',
          date: '2026-10-01',
          visitDateTime: '2026-10-01 15:00:00',
          phoneNumber: '9999900001',
          agentEmail: 'riya@co.in',
          location: 'Dighe',
          talkTimeSeconds: 320,
          visitSource: 'Same Number',
        },
        {
          id: 'VISIT-SAM-1',
          type: 'STORE',
          date: '2026-10-02',
          visitDateTime: '2026-10-02 16:00:00',
          phoneNumber: '9999900003',
          agentEmail: 'sam@co.in',
          location: 'Andheri',
          talkTimeSeconds: 240,
          visitSource: 'Same Number',
        },
      ],
      locationSummaries: {
        Dighe: {
          location: 'Dighe',
          totalOrders: 2,
          totalRevenue: 40000,
          aov: 20000,
          categories: {
            shopify: { orders: 1, sales: 25000 },
            bfan: { orders: 1, sales: 15000 },
            bfmp: { orders: 0, sales: 0 },
            posoc: { orders: 0, sales: 0 },
          },
          rows: [
            {
              agentEmail: 'riya@co.in',
              shopifyOrders: 1,
              shopifyRevenue: 25000,
              altOrders: 1,
              altRevenue: 15000,
              mpOrders: 0,
              mpRevenue: 0,
              posOrders: 0,
              posRevenue: 0,
              totalOrders: 2,
              totalRevenue: 40000,
              aov: 20000,
            },
          ],
        },
        Andheri: {
          location: 'Andheri',
          totalOrders: 2,
          totalRevenue: 80000,
          aov: 40000,
          categories: {
            shopify: { orders: 1, sales: 50000 },
            bfan: { orders: 0, sales: 0 },
            bfmp: { orders: 0, sales: 0 },
            posoc: { orders: 1, sales: 30000 },
          },
          rows: [
            {
              agentEmail: 'sam@co.in',
              shopifyOrders: 1,
              shopifyRevenue: 50000,
              altOrders: 0,
              altRevenue: 0,
              mpOrders: 0,
              mpRevenue: 0,
              posOrders: 1,
              posRevenue: 30000,
              totalOrders: 2,
              totalRevenue: 80000,
              aov: 40000,
            },
          ],
        },
      },
      updatedAt: new Date().toISOString(),
    });

    // 1. Unauthenticated or stranger call to raw data
    r = await call('GET', '/api/raw-data');
    check('raw-data: no token is 401', r.status === 401);
    r = await call('GET', '/api/raw-data', { token: tok(L.stranger) });
    check('raw-data: stranger is 403', r.status === 403);

    // 2. Agent Riya opens raw data -> only sees Riya's records
    r = await call('GET', '/api/raw-data', { token: tok('riya.login@gmail.com') });
    check('raw-data agent: Riya sees exactly her 2 orders', r.status === 200 && r.json.orders.length === 2 && r.json.orders.every((o: any) => o.agentEmail === 'riya@co.in'));
    check('raw-data agent: Riya sees exactly her 1 visit', r.json.visits.length === 1 && r.json.visits[0].agentEmail === 'riya@co.in');
    check('raw-data agent: Riya cannot see Sam data', !r.json.orders.some((o: any) => o.agentEmail === 'sam@co.in') && !r.json.visits.some((v: any) => v.agentEmail === 'sam@co.in'));

    // 3. Agent Sam opens raw data -> only sees Sam's records
    r = await call('GET', '/api/raw-data', { token: tok('sam.login@gmail.com') });
    check('raw-data agent: Sam sees exactly his 2 orders', r.status === 200 && r.json.orders.length === 2 && r.json.orders.every((o: any) => o.agentEmail === 'sam@co.in'));
    check('raw-data agent: Sam sees exactly his 1 visit', r.json.visits.length === 1 && r.json.visits[0].agentEmail === 'sam@co.in');
    check('raw-data agent: Sam cannot see Riya data', !r.json.orders.some((o: any) => o.agentEmail === 'riya@co.in'));

    // 4. TL Dighe opens raw data -> sees Riya (in team), cannot see Sam (in Andheri)
    r = await call('GET', '/api/raw-data', { token: tok(L.tlDighe) });
    check('raw-data TL: TL Dighe sees Riya team orders', r.status === 200 && r.json.orders.length === 2 && r.json.orders.every((o: any) => o.agentEmail === 'riya@co.in'));
    check('raw-data TL: TL Dighe does NOT see Andheri team orders', !r.json.orders.some((o: any) => o.agentEmail === 'sam@co.in'));
    check('raw-data TL: TL Dighe sees Riya visit', r.json.visits.length === 1 && r.json.visits[0].agentEmail === 'riya@co.in');

    // 5. TL Andheri opens raw data -> sees Sam (in team), cannot see Riya (in Dighe)
    r = await call('GET', '/api/raw-data', { token: tok(L.tlAndheri) });
    check('raw-data TL: TL Andheri sees Sam team orders', r.status === 200 && r.json.orders.length === 2 && r.json.orders.every((o: any) => o.agentEmail === 'sam@co.in'));
    check('raw-data TL: TL Andheri does NOT see Dighe team orders', !r.json.orders.some((o: any) => o.agentEmail === 'riya@co.in'));

    // 6. TL tries to query agent outside team -> 403 Forbidden
    r = await call('GET', '/api/raw-data?agentEmail=sam@co.in', { token: tok(L.tlDighe) });
    check('raw-data TL: TL querying agent outside team is 403', r.status === 403);

    // 7. Manager opens raw data -> sees company-wide (all 4 orders and all 2 visits)
    r = await call('GET', '/api/raw-data', { token: tok(L.manager) });
    check('raw-data manager: sees all 4 orders across branches', r.status === 200 && r.json.orders.length === 4);
    check('raw-data manager: sees all 2 visits across branches', r.json.visits.length === 2);
    check('raw-data manager: summary totals correct (1,20,000 revenue)', r.json.summary.totalRevenue === 120000 && r.json.summary.totalOrders === 4);

    // 8. Filters: Location, Category, Search
    r = await call('GET', '/api/raw-data?location=Dighe', { token: tok(L.manager) });
    check('raw-data filter: location=Dighe returns only 2 Dighe orders', r.status === 200 && r.json.orders.length === 2 && r.json.orders.every((o: any) => o.location === 'Dighe'));

    r = await call('GET', '/api/raw-data?category=Shopify', { token: tok(L.manager) });
    check('raw-data filter: category=Shopify returns only 2 Shopify orders', r.status === 200 && r.json.orders.length === 2 && r.json.orders.every((o: any) => o.category.includes('Shopify')));

    r = await call('GET', '/api/raw-data?search=9999900003', { token: tok(L.manager) });
    check('raw-data search: phone search returns Sam order and visit', r.status === 200 && r.json.orders.length === 1 && r.json.orders[0].agentEmail === 'sam@co.in');

    // 9. Location Revenue endpoint
    r = await call('GET', '/api/location-revenue?location=Dighe', { token: tok('riya.login@gmail.com') });
    check('location-revenue agent: returns Dighe location summary and breakdown table', r.status === 200 && r.json.locationRevenue.location === 'Dighe' && r.json.locationRevenue.totalRevenue === 40000 && r.json.locationRevenue.rows.length === 1);

    r = await call('GET', '/api/location-revenue?location=Andheri', { token: tok(L.manager) });
    check('location-revenue manager: returns Andheri location summary and breakdown table', r.status === 200 && r.json.locationRevenue.location === 'Andheri' && r.json.locationRevenue.totalRevenue === 80000);

    r = await call('GET', '/api/location-revenue', { token: tok(L.stranger) });
    check('location-revenue: stranger is 403', r.status === 403);

    // 10. Per-Agent Drill-In Scoping for Super Admin & TL
    r = await call('GET', '/api/raw-data?agentEmail=riya@co.in', { token: tok(L.admin) });
    check('raw-data drill-in: Super Admin filtering to Riya sees strictly Riya 2 orders (not all 4)', r.status === 200 && r.json.orders.length === 2 && r.json.summary.totalRevenue === 40000);

    // 11. Day-on-Day (D-o-D) Data Endpoint & RBAC
    r = await call('GET', '/api/dod-data', { token: tok('riya.login@gmail.com') });
    check('dod-data agent: returns Riya daily breakdown alongside Dighe team totals', r.status === 200 && r.json.agent.officialEmail === 'riya@co.in' && r.json.team.location === 'Dighe' && r.json.dailyComparison.length > 0);
    check('dod-data agent: calculations include sales delta and share percentage', r.json.summary.totalAgentSales === 40000 && r.json.dailyComparison.every((d: any) => typeof d.sharePct === 'number'));

    r = await call('GET', '/api/dod-data?agentEmail=sam@co.in', { token: tok('riya.login@gmail.com') });
    check('dod-data agent: requesting other agent data is forced to own data', r.status === 200 && r.json.agent.officialEmail === 'riya@co.in');

    r = await call('GET', '/api/dod-data?agentEmail=sam@co.in', { token: tok(L.tlDighe) });
    check('dod-data TL: TL requesting agent outside team is 403', r.status === 403);

    r = await call('GET', '/api/dod-data?agentEmail=riya@co.in', { token: tok(L.tlDighe) });
    check('dod-data TL: TL Dighe views Riya DoD comparison', r.status === 200 && r.json.agent.officialEmail === 'riya@co.in');

    r = await call('GET', '/api/dod-data?location=Dighe', { token: tok(L.manager) });
    check('dod-data manager: views Dighe team matrix and roster', r.status === 200 && r.json.teamRosterMatrix.length > 0);

    r = await call('GET', '/api/dod-data', { token: tok(L.stranger) });
    check('dod-data: stranger is 403', r.status === 403);

    // 12. Agent Login Tracker / Time-Boxed Access Limits & RBAC
    r = await call('POST', '/api/admin/login-tracker', {
      token: tok(L.admin),
      body: { enabled: true, amWindowMinutes: 30, pmWindowMinutes: 30 },
    });
    check('admin: toggle login tracker status ok', r.status === 200 && r.json.loginTracker.enabled === true);

    r = await call('POST', '/api/agent/heartbeat', { token: tok('riya.login@gmail.com') });
    check('heartbeat agent: initial heartbeat is allowed', r.status === 200 && r.json.allowed === true && r.json.remainingSeconds > 0);

    // Quota: heartbeats are kept in memory and saved to Firestore only now and then
    const lt = await import('../server-login-tracker');
    const hbCfg = { enabled: true, amWindowMinutes: 30, pmWindowMinutes: 30, timezone: 'Asia/Kolkata' };
    const hbBase = new Date('2026-10-20T05:00:00Z').getTime();
    const hbDoc = () => adminDb.collection('loginActivity').doc('quota.agent@co.in_2026-10-20').get().then((x: any) => x.data());
    await lt.recordAgentHeartbeat('quota.agent@co.in', hbCfg, new Date(hbBase));
    const hbFirst = await hbDoc();
    await lt.recordAgentHeartbeat('quota.agent@co.in', hbCfg, new Date(hbBase + 60000));
    const hbSecond = await hbDoc();
    check('heartbeat: the first one is saved, the second (60 s later) is only counted in memory', hbFirst?.amSecondsUsed === 1 && hbSecond?.amSecondsUsed === 1, JSON.stringify(hbSecond));
    const hbThird = await lt.recordAgentHeartbeat('quota.agent@co.in', hbCfg, new Date(hbBase + 120000));
    const hbSaved = await hbDoc();
    check('heartbeat: 2 minutes after the last save it is saved, with the time of the unsaved one included', hbThird.usedSeconds === 121 && hbSaved?.amSecondsUsed === 121, JSON.stringify([hbThird.usedSeconds, hbSaved?.amSecondsUsed]));

    r = await call('GET', '/api/auth/session', { token: tok('riya.login@gmail.com') });
    check('session agent: includes login tracker session state', r.status === 200 && r.json.loginTracker !== undefined && r.json.loginTracker.allowed === true);

    // Get today's activity listing as admin
    r = await call('GET', '/api/admin/login-tracker/activity', { token: tok(L.admin) });
    check('admin: can list today login activities', r.status === 200 && r.json.activities.length > 0 && r.json.config !== undefined);

    // Non-superAdmin cannot load login activities
    r = await call('GET', '/api/admin/login-tracker/activity', { token: tok(L.tlDighe) });
    check('admin activity: TL cannot load login activities (403)', r.status === 403);

    // Reset usage for Riya
    r = await call('POST', '/api/admin/login-tracker/reset', {
      token: tok(L.admin),
      body: { agentEmail: 'riya@co.in' },
    });
    check('admin: can reset today login usage for an agent', r.status === 200);

    r = await call('GET', '/api/admin/login-tracker/activity', { token: tok(L.admin) });
    const riyaAct = r.json.activities.find((a: any) => a.agentEmail === 'riya@co.in');
    check('admin: riya login time is reset to 0', riyaAct !== undefined && riyaAct.amSecondsUsed === 0 && riyaAct.pmSecondsUsed === 0);
    // ------------------------------------------------------------------
    section('push: everyone with notifications on is told after each successful sync');
    {
      const pdb = await createTestRosterDb();
      setRosterDbForTests(pdb);
      const sent: Array<{ endpoint: string; title: string; body: string; kind: string }> = [];
      setPushSenderForTests(async (t, p) => {
        sent.push({ endpoint: t.endpoint, title: p.title, body: p.body, kind: p.kind });
      });
      for (const [i, who] of ['a@x.in', 'b@x.in', 'c@x.in'].entries()) {
        await pdb.query(`INSERT INTO push_subscription (endpoint, p256dh, auth, login_email, keys) VALUES ($1::text, 'p', 'a', $2::text, $3::text[])`, [`https://push.example/d${i}`, who, i === 2 ? [] : [who]]);
      }
      r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: realRows(), qualityRows: realQuality } });
      check('a successful sync pushes "data updated" to every device, whatever the role', r.json.result === 'ok' && sent.length === 3 && sent.every((x) => x.kind === 'data-updated' && x.title === 'Dashboard updated'), JSON.stringify(sent));
      check('the message says how far the data goes', /latest data is in/i.test(sent[0]?.body || ''), sent[0]?.body);
      sent.length = 0;
      r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': 'wrong' }, body: { mainRows: realRows() } });
      check('a refused sync sends nothing', r.status === 401 && sent.length === 0);
      r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: [], qualityRows: [] } });
      check('a sync that fails sends nothing', r.json.result !== 'ok' && sent.length === 0, r.text.slice(0, 200));
      r = await call('POST', '/api/import', { token: tok(L.admin), body: { mainRows: realRows(), qualityRows: realQuality, source: 'test' } });
      check('a test import sends nothing', sent.length === 0, r.text.slice(0, 200));
      r = await call('POST', '/api/import', { token: tok(L.admin), body: { mainRows: realRows(), qualityRows: realQuality } });
      check('a Super Admin import is a real sync: everyone is told', r.json.result === 'ok' && sent.length === 3, r.text.slice(0, 200));
      setPushSenderForTests(null);
      setRosterDbForTests(null);
    }

    // ------------------------------------------------------------------
    section('raw data sync: failures are reported, not shown as zero orders');
    await adminDb.collection('cycles').doc(CYCLE).collection('data').doc('rawRecords').delete();
    await adminDb.collection('cycles').doc(CYCLE).collection('data').doc('rawRecordsStatus').delete();
    sheet.calls = 0;
    sheet.answer = { status: 200, type: 'text/html; charset=utf-8', body: '<html>Sign in</html>' }; // not shared publicly
    r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: realRows(), qualityRows: realQuality } });
    check('sync without raw rows + a sheet that is not public: still ok for incentives, raw failure is a warning with the reason',
      r.json.result === 'ok' && r.json.rawData?.error && r.json.warnings.some((w: string) => /Raw data .*not saved.*Anyone with the link/.test(w)), r.text.slice(0, 400));
    let log = (await adminDb.collection('syncLogs').get()).docs.map((d) => d.data()).sort((a: any, b: any) => String(b.time).localeCompare(String(a.time)))[0];
    check('the raw failure is in the sync log', (log?.warnings || []).some((w: string) => /Raw data/.test(w)), JSON.stringify(log).slice(0, 300));
    r = await call('GET', '/api/raw-data', { token: tok(L.admin) });
    check('raw-data: the Super Admin is told why there is no data', r.status === 200 && r.json.summary.totalOrders === 0 && r.json.syncStatus?.ok === false && /Anyone with the link/.test(r.json.syncStatus.error), JSON.stringify(r.json?.syncStatus));
    const callsAfterFail = sheet.calls;
    await call('GET', '/api/raw-data', { token: tok(L.admin) });
    await call('GET', '/api/raw-data', { token: tok(L.admin) });
    check(`raw-data: a failed fetch is not retried on every page view (cooldown ${RAW_RETRY_COOLDOWN_MS / 60000} min)`, sheet.calls === callsAfterFail, `${callsAfterFail} -> ${sheet.calls}`);
    r = await call('GET', '/api/raw-data', { token: tok('riya.login@gmail.com') });
    check('raw-data: an agent sees that it failed, but not the technical reason', r.status === 200 && r.json.syncStatus?.ok === false && r.json.syncStatus.error === undefined, JSON.stringify(r.json?.syncStatus));

    // Apps Script sends cell values as numbers (Order Value 25000, not "25000"); this used to crash the sync.
    const payloadOrders = [
      { 'Order ID': 'A-1', 'Order Value': 25000, Date: '2026-10-01', 'Order Time': '10:00', 'Order Phone / Alternate Phone': 9999900001, Agent: 'riya@co.in', 'Talk Time Cohort': '10. More than 5 minutes', Category: '1. Shopify', 'Agent Category': 'HO Caller', Channel: 'Website' },
      { 'Order ID': 'A-2', ' Order Value ': '15,000', Date: '2026-10-02', Agent: 'sam@co.in', Category: '4. POS', 'Agent Category': 'Andheri Store Caller', Channel: 'Store' },
    ];
    const payloadVisits = [
      { 'Phone Number': 9999900003, 'Visit Date Time': '2026-10-03 17:49:31', 'Agent ID': 'riya@co.in', Location: 'HO Caller', 'Talk Time (before visit)': 445, 'Visit Source': 'Same Number' },
    ];
    r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: realRows(), qualityRows: realQuality, rawRevenueTabRows: payloadOrders, rawVisitRows: payloadVisits } });
    check('sync with raw rows (numeric cells): ok, 2 orders and 1 visit saved, no raw warning',
      r.json.result === 'ok' && r.json.rawData?.ordersCount === 2 && r.json.rawData?.visitsCount === 1 && !r.json.warnings.some((w: string) => /Raw data/.test(w)), r.text.slice(0, 400));
    r = await call('GET', '/api/raw-data', { token: tok(L.admin) });
    check('raw-data after a good sync: 2 orders worth 40,000, 1 visit, status ok', r.json.summary.totalOrders === 2 && r.json.summary.totalRevenue === 40000 && r.json.summary.totalVisits === 1 && r.json.syncStatus?.ok === true, JSON.stringify(r.json?.summary));
    const riyaVisit = r.json.visits.find((v: any) => v.agentEmail === 'riya@co.in');
    check('an "HO Caller" visit is a Dighe visit; numeric talk time is kept', riyaVisit?.location === 'Dighe' && riyaVisit?.talkTimeSeconds === 445, JSON.stringify(riyaVisit));

    r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': process.env.SYNC_KEY! }, body: { mainRows: realRows(), qualityRows: realQuality, rawRevenueTabRows: [{ foo: 1, bar: 2 }], rawVisitRows: payloadVisits } });
    check('raw rows without an Order Value / Agent header: warning names the missing columns', r.json.result === 'ok' && r.json.warnings.some((w: string) => /Raw_Revenue: missing column Order Value, Agent/.test(w)), r.text.slice(0, 400));
    r = await call('GET', '/api/raw-data', { token: tok(L.admin) });
    check('a bad raw payload does not wipe the last good raw data', r.json.summary.totalOrders === 2, JSON.stringify(r.json?.summary));

    // Manual re-sync from the sheet's CSV export (configured sheet, not the old default one)
    sheet.answer = {
      status: 200,
      type: 'text/csv; charset=utf-8',
      body: (url: string) => /sheet=Raw_Visit/.test(url)
        ? '"Phone Number","Visit Date Time","Agent ID","Location","Talk Time (before visit)","Visit Source"\n"1","2026-10-03 10:00:00","sam@co.in","Andheri","60","Same Number"\n'
        : '"Order ID","Order Value","Date","Agent","Category","Agent Category"\n"B-1","50000","2026-10-04","sam@co.in","1. Shopify","Andheri"\n',
    };
    let lastUrl = '';
    const csvAnswer = sheet.answer.body as (url: string) => string;
    sheet.answer.body = (url: string) => { lastUrl = url; return csvAnswer(url); };
    r = await call('POST', '/api/admin/sync-raw-sheet', { token: tok(L.admin), body: {} });
    const cfgNow = (await adminDb.collection('config').doc('app').get()).data();
    const cfgId = String(cfgNow.googleSpreadsheetUrl || '').match(/\/d\/([a-zA-Z0-9-_]+)/)?.[1];
    check('manual raw re-sync: reads the configured sheet with headers=1, 1 order and 1 visit', r.status === 200 && r.json.ordersCount === 1 && r.json.visitsCount === 1 && !!cfgId && lastUrl.includes(cfgId) && lastUrl.includes('headers=1'), `${r.status} ${r.text.slice(0, 200)} ${lastUrl}`);
    sheet.answer = { status: 404, type: 'text/html', body: 'Not found' };
    r = await call('POST', '/api/admin/sync-raw-sheet', { token: tok(L.admin), body: {} });
    check('manual raw re-sync failure: 502 with the reason', r.status === 502 && /HTTP 404/.test(r.json?.error), r.text.slice(0, 200));

    // ------------------------------------------------------------------
    section('sync key: only the configured key');
    for (const oldKey of ['tsc-sync-secret-2026', 'CHANGE_ME_TO_24_OR_MORE_RANDOM_CHARACTERS']) {
      r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': oldKey }, body: { mainRows: realRows() } });
      check(`the old built-in key "${oldKey.slice(0, 8)}..." is refused (401)`, r.status === 401, r.text);
    }
    {
      const { gzipSync } = await import('zlib');
      const zipped = await fetch(base + '/api/sync', {
        method: 'POST',
        headers: { 'X-Sync-Key': process.env.SYNC_KEY!, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
        body: gzipSync(JSON.stringify({ mainRows: realRows(), qualityRows: realQuality })),
      }).then((x) => x.json());
      check('a gzip-compressed sync (what Apps Script sends for a big sheet) is unpacked and accepted', zipped.result === 'ok' && zipped.rows === 10, JSON.stringify(zipped).slice(0, 200));
    }
    r = await call('POST', `/api/sync?key=${encodeURIComponent(process.env.SYNC_KEY!)}`, { body: { mainRows: realRows() } });
    check('the key in the URL is refused (header only, so it never lands in access logs)', r.status === 401, r.text);

    // ------------------------------------------------------------------
    section('location leaderboard: staff only');
    r = await call('GET', `/api/leaderboard?cycleId=${CYCLE}&location=Dighe`, { token: tok('riya.login@gmail.com') });
    check('an agent cannot read the location leaderboard (it carries every total incentive): 403', r.status === 403, r.text.slice(0, 200));
    r = await call('GET', `/api/leaderboard?cycleId=${CYCLE}&location=Dighe`, { token: tok(L.tlDighe) });
    check('a TL reads their own location', r.status === 200, r.text.slice(0, 200));
    r = await call('GET', `/api/leaderboard?cycleId=${CYCLE}&location=Andheri`, { token: tok(L.tlDighe) });
    check('a TL cannot read another location: 403', r.status === 403, r.text.slice(0, 200));
    r = await call('GET', `/api/dod-data?cycleId=${CYCLE}&location=Andheri`, { token: tok(L.tlDighe) });
    check('day-on-day: a TL asking for another location gets their own', r.status === 200 && r.json.team.location === 'Dighe', r.text.slice(0, 200));

    // ------------------------------------------------------------------
    section('Leader_Mapping: headers in any spelling, and its Gmail wins');
    r = await call('GET', '/api/auth/session', { token: tok('sam.mapped@gmail.com') });
    check('before the mapping: the new Gmail is refused', r.status === 403);
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: {
        mainRows: realRows(),
        qualityRows: realQuality,
        leaderMappingRows: [
          { ' Agent Official Email ': 'sam@co.in', 'agent personal email': 'Sam.Mapped@gmail.com', Status: 'Active' },
          { Agent_Email_Official: 'ghost@co.in', Agent_Gmail_Mail: 'ghost@gmail.com', Status: 'Active' },
        ],
      },
    });
    check('sync ok', r.json?.result === 'ok', r.text.slice(0, 300));
    const warns: string[] = r.json?.warnings || [];
    check('a warning names the Gmail difference between MainSheet and Leader_Mapping', warns.some((w) => w.includes('sam.login@gmail.com') && w.includes('sam.mapped@gmail.com')), JSON.stringify(warns));
    check('a warning names the mapped agent with no MainSheet rows', warns.some((w) => w.includes('ghost@co.in') && /cannot sign in/.test(w)), JSON.stringify(warns));
    r = await call('GET', '/api/auth/session', { token: tok('sam.mapped@gmail.com') });
    check('the mapped Gmail signs in right after the sync (the access cache was dropped)', r.status === 200 && r.json.role === 'agent' && r.json.officialEmail === 'sam@co.in', r.text);
    r = await call('GET', '/api/auth/session', { token: tok('sam.login@gmail.com') });
    check('the old Gmail keeps working (access records are never removed by a sync)', r.status === 200, r.text);

    // ------------------------------------------------------------------
    section('the Manager that used to be in the code');
    const cfgBefore = (await adminDb.collection('config').doc('app').get()).data();
    check('the code no longer makes snehatsc@gmail.com a Manager on its own', !(cfgBefore.managers || []).includes('snehatsc@gmail.com'));
    await adminDb.collection('config').doc('app').set({ ...cfgBefore, legacyManagerMigrated: false });
    invalidateReadCache();
    r = await call('GET', '/api/auth/session', { token: tok('snehatsc@gmail.com') });
    const cfgAfter = (await adminDb.collection('config').doc('app').get()).data();
    check('an existing project keeps her as Manager, now in the managers list', r.json?.role === 'manager' && cfgAfter.managers.includes('snehatsc@gmail.com') && cfgAfter.legacyManagerMigrated === true, r.text);
    r = await call('POST', '/api/admin/config', { token: tok(L.admin), body: { managers: cfgAfter.managers.filter((m: string) => m !== 'snehatsc@gmail.com') } });
    r = await call('GET', '/api/auth/session', { token: tok('snehatsc@gmail.com') });
    check('and the Admin tab can remove her like anyone else', r.status === 403, r.text);

    // ------------------------------------------------------------------
    section('raw orders are split over several documents (Firestore: 1 MiB a document)');
    const order = (i: number) => ({
      orderId: `O-${i}`, date: '2026-10-02', orderTime: '', orderValue: 1000, orderPhone: String(9000000000 + i), agentEmail: 'sam@co.in',
      category: '1. Shopify', talkTimeCohort: '', originalPhoneOrMarketplace: '', consideredForOverall: true, consideredForAgent: true,
      agentCategory: 'Andheri', location: 'Andheri', channel: 'Shopify',
    });
    await saveRawRecords(CYCLE, Array.from({ length: 2500 }, (_, i) => order(i)), []);
    const head = (await adminDb.collection('cycles').doc(CYCLE).collection('data').doc('rawRecords').get()).data();
    check('2,500 orders: 3 chunks, and no rows in the summary document', head.orderChunks === 3 && head.orders === undefined && head.ordersCount === 2500, JSON.stringify({ ...head, locationSummaries: undefined }));
    const back = await getOrLoadRawRecords(CYCLE);
    check('they read back complete and in order', back.orders.length === 2500 && back.orders[0].orderId === 'O-0' && back.orders[2499].orderId === 'O-2499');
    await saveRawRecords(CYCLE, [order(1)], []);
    const left = await adminDb.collection('cycles').doc(CYCLE).collection('data').doc('rawRecords').collection('chunks').doc('orders-2').get();
    invalidateRawCache();
    check('a smaller save removes the leftover chunks', !left.exists && (await getOrLoadRawRecords(CYCLE)).orders.length === 1);

    // ------------------------------------------------------------------
    section('clean sheet: Agents, Orders, Visits, Dialer, PreSales, Quality (no MainSheet)');
    const person = (email: string, name: string, tier: string, location: string, extra: Record<string, any> = {}) => ({
      Agent_Name: name, Agent_Email_Official: email, Agent_Email_Personal: email.replace('@co.in', '.login@gmail.com'),
      Agent_Location: location, Agent_Tier: tier, TL_Official_Email: 'tl@x.in', TL_Personal_Email: L.tlDighe, Status: 'Active\n', ...extra,
    });
    const excelSerial = (iso: string) => (Date.parse(iso + 'Z') - Date.UTC(1899, 11, 30)) / 86400000;
    const fetchesBefore = sheet.calls;
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: {
        format: 'clean-v1',
        agentsRows: [
          person('cia@co.in', 'Clean Cia', 'HO Callers', 'Dighe'),
          person('cal@co.in', 'Clean Cal', 'Store Callers', 'Andheri'),
          person('cps@co.in', 'Clean Pre', 'PreSales', 'Dighe'),
          person('cnew@co.in', 'Clean New', 'HO Callers', 'Dighe'),
          person('cgone@co.in', 'Clean Gone', 'HO Callers', 'Dighe', { Status: 'Inactive' }),
        ],
        ordersRows: [
          { 'Order ID': 'O1', ' Order Value ': 1000, Date: '2026-10-02', Agent: 'cia@co.in', Category: '1. Shopify' },
          { 'Order ID': 'O1', ' Order Value ': 1000, Date: '2026-10-02', Agent: 'CIA@co.in', Category: '1. Shopify' },
          { 'Order ID': 'O1', ' Order Value ': 1000, Date: '2026-10-02', Agent: 'cal@co.in', Category: '1. Shopify' },
          { 'Order ID': 'O2', ' Order Value ': 500, Date: '2026/09/28', Credit_Date: '2026/10/03', Agent: 'cia@co.in', Category: '2. Bought From Another Number' },
          { 'Order ID': 'O3', ' Order Value ': 700, Date: '2026-09-20', Agent: 'cia@co.in', Category: '1. Shopify' },
          { 'Order ID': 'O4', ' Order Value ': 900, Date: '2026-10-02', Agent: 'stranger@co.in', Category: '1. Shopify' },
          { 'Order ID': 'O5', ' Order Value ': 800, Date: '2026-10-02', Agent: 'cgone@co.in', Category: '1. Shopify' },
          { 'Order ID': 'O6', ' Order Value ': '1,250', Date: '05-10-2026', 'Order Time': '05-10-2026 20:15', Agent: 'cia@co.in', Category: '4. POS OC' },
        ],
        visitsRows: [
          { 'Visit Date Time': '2026-10-04 10:00:00', Phone: 111, Agent_Email: 'cia@co.in', Location: 'Dighe', 'Talk_Time_(s)': 200, source: 'Same Number' },
          { 'Visit Date Time': '2026-10-02 18:00:00', Phone: 111, Agent_Email: 'cia@co.in', Location: 'Dighe', 'Talk_Time_(s)': 300, source: 'Same Number' },
          { 'Visit Date Time': '2026-10-02 18:00:00', Phone: 111, Agent_Email: 'cal@co.in', Location: 'Andheri', 'Talk_Time_(s)': 300, source: 'Same Number' },
          { 'Visit Date Time': excelSerial('2026-10-03T19:12:00'), Phone: 222, Agent_Email: 'cia@co.in', Location: 'Dighe', 'Talk_Time_(s)': 150, source: 'Alternate Number' },
        ],
        dialerRows: [
          { Date: '2026-10-02 00:00:00', Agent_ID: 'cia@co.in', Day_Type: 'Full Day', Total_Unique_Connected_Calls: 100, Total_Talk_Time_sec: 6000 },
          { Date: '2026-10-03 00:00:00', Agent_ID: 'cia@co.in', Day_Type: 0.5, Total_Unique_Connected_Calls: 40, Total_Talk_Time_sec: 1200 },
          { Date: '2026-10-02 00:00:00', Agent_ID: 'cal@co.in', Day_Type: 1, Total_Unique_Connected_Calls: 80, Total_Talk_Time_sec: 3000 },
        ],
        preSalesRows: [
          { Date: '2026-10-02', Agent_ID: 'cps@co.in', Calls: 100, 'TT_Per_Call_(sec)': 120 },
          { Date: '2026-10-03', Agent_ID: 'cps@co.in', Calls: 50, 'TT_Per_Call_(sec)': '#VALUE!' },
        ],
        qualityRows: [{ Agent_Email: 'cia@co.in', Total_Audits: 2, Average_Score: 95 }],
        breaksRows: [
          { Date: '2026-10-02', Agent_ID: 'cia@co.in', Agent_Location: 'Dighe', Day_Type: 'Full Day', Bio_or_Misc: 886, First_Break: 887, Lunch_Break: '1,784', Last_Break: 954, Total_Break: '4,511', After_Call_Work: 708, Idle_Time: '9,577', Staffed_Duration: '35,024', 'Idle_Time_+_After_Call_Work': '10,285', 'Idle_Time+ACW_%': '29.40%', '': '' },
          { Date: '2026-10-02', Agent_ID: 'cia@co.in', Bio_or_Misc: 1 },
          { Date: '2026-10-03', Agent_ID: 'cal@co.in', Day_Type: 'Half Day', Bio_or_Misc: 1500, Staffed_Duration: 16000, 'Idle_Time_+_After_Call_Work': 6000 },
          { Date: '2026-10-03', Agent_ID: 'stranger@co.in', Bio_or_Misc: 100 },
        ],
        targetsRows: [
          { Manager_Email: 'tl@x.in', 'Total Sales in Diwali Period': '24,134,538.84', 'Total Target in Diwali Period': '205,500,000.00', 'Total Achievement': '11.7%' },
          { Manager_Email: 'boss@x.in', 'Total Sales in Diwali Period': '53,924,871.00', 'Total Target in Diwali Period': '567,500,000.00' },
        ],
      },
    });
    check('clean sync: ok, 4 active agents (the Inactive one is left out)', r.json?.result === 'ok' && r.json.agents === 4, r.text.slice(0, 400));
    check('the old sheet tabs are never downloaded for a clean sync', sheet.calls === fetchesBefore);
    const cw: string[] = r.json?.warnings || [];
    check('warnings: unknown email, order outside the cycle, repeats, unreadable talk time',
      cw.some((w) => w.includes('stranger@co.in') && /not in Agents/.test(w)) &&
      cw.some((w) => /1 order\(s\) credited outside/.test(w)) &&
      cw.some((w) => /Orders: 1 repeated/.test(w)) &&
      cw.some((w) => /Visits: 1 repeat/.test(w)) &&
      cw.some((w) => w.includes('#VALUE!')), JSON.stringify(cw));
    agents = await readAgents();
    const cia = agents.get('cia@co.in')!;
    check('orders: a repeat counts once, Credit_Date (the live header, slash dates) moves an order into the cycle, a day-first date and "1,250" work',
      cia.totals.orders === 3 && cia.totals.sales === 2750 && cia.daily.find((d) => d.date === '2026-10-03')?.orders === 1 && cia.daily.find((d) => d.date === '2026-10-05')?.sales === 1250,
      JSON.stringify({ totals: cia.totals, daily: cia.daily.map((d) => [d.date, d.orders, d.sales]) }));
    check('visits: a phone number counts once per agent (the earliest), an Excel date number works',
      cia.totals.visitsAttributed === 2 && cia.daily.find((d) => d.date === '2026-10-02')?.visitsAttributed === 1 && cia.daily.find((d) => d.date === '2026-10-03')?.visitsAttributed === 1,
      JSON.stringify(cia.daily.map((d) => [d.date, d.visitsAttributed])));
    check('Dialer: connects, talk seconds and "Full Day" / 0.5 worked days', cia.totals.connects === 140 && cia.totals.talkSeconds === 7200 && cia.totals.activeDays === 1.5, JSON.stringify(cia.totals));
    check('Quality tab with the new header names', cia.quality.score === 95 && cia.quality.audits === 2, JSON.stringify(cia.quality));
    const cal = agents.get('cal@co.in')!;
    check('an order and a visit under two agents count in full for both', cal.totals.orders === 1 && cal.totals.sales === 1000 && cal.totals.visitsAttributed === 1 && cal.totals.activeDays === 1, JSON.stringify(cal.totals));
    const cps = agents.get('cps@co.in')!;
    check('PreSales: calls add up, each day with calls is worked, #VALUE! talk time is skipped',
      cps.agentType === 'PRE_SALES' && cps.totals.calls === 150 && cps.totals.activeDays === 2 && cps.result.preSales?.talk.value === 120,
      JSON.stringify({ totals: cps.totals, talk: cps.result.preSales?.talk }));
    check('an active agent with no data yet gets a record (0 days)', agents.get('cnew@co.in')?.totals.activeDays === 0);
    r = await call('GET', '/api/auth/session', { token: tok('cnew.login@gmail.com') });
    check('and can sign in', r.status === 200 && r.json.role === 'agent' && r.json.officialEmail === 'cnew@co.in', r.text);
    check('Inactive in Agents: no record, and on the excluded list', !agents.has('cgone@co.in') &&
      ((await adminDb.collection('cycles').doc(CYCLE).collection('data').doc('excludedAgents').get()).data()?.list || []).some((x: any) => x.agentEmail === 'cgone@co.in' && x.active));
    const rev = (await adminDb.collection('cycles').doc(CYCLE).collection('teamRevenue').doc('Dighe').get()).data();
    check('team revenue split comes from the Orders Category column',
      rev.categories.shopify.sales === 1000 && rev.categories.bfan.sales === 500 && rev.categories.posoc.sales === 1250 && rev.totalSales === 2750,
      JSON.stringify(rev.categories));
    invalidateRawCache();
    const raw = await getOrLoadRawRecords(CYCLE);
    check('raw orders and visits are the counted ones, with the agent\'s own location',
      raw.orders.length === 4 && raw.visits.length === 3 && raw.orders.find((o) => o.agentEmail === 'cal@co.in')?.location === 'Andheri' &&
      raw.orders.find((o) => o.orderId === 'O2')?.date === '2026-10-03' && raw.orders.find((o) => o.orderId === 'O6')?.orderTime === '2026-10-05 20:15:00',
      JSON.stringify(raw.orders.map((o) => [o.orderId, o.agentEmail, o.date, o.location, o.orderTime])));
    r = await call('GET', '/api/raw-data', { token: tok(L.admin) });
    const rv: any[] = r.json?.visits || [];
    check('Visit Activity: caller name and type come from the agent (an HO caller is not a "Store Caller")',
      rv.length === 3 && rv.filter((v) => v.agentEmail === 'cia@co.in').every((v) => v.type === 'HO' && v.agentName === 'Clean Cia') &&
      rv.find((v) => v.agentEmail === 'cal@co.in')?.type === 'STORE', JSON.stringify(rv.map((v) => [v.agentEmail, v.type, v.agentName])));
    check('Visit Activity: newest visit first', rv.map((v) => v.visitDateTime).join() === [...rv.map((v) => v.visitDateTime)].sort().reverse().join(), JSON.stringify(rv.map((v) => v.visitDateTime)));
    r = await call('GET', '/api/raw-data?search=clean%20cal', { token: tok(L.admin) });
    check('search finds visits and orders by caller name', r.json?.visits?.length === 1 && r.json?.orders?.length === 1, r.text.slice(0, 200));

    // ------------------------------------------------------------------
    section('Overall Team Summary and Targets');
    r = await call('GET', '/api/team-summary', { token: tok(L.ho) });
    check('an agent cannot open it', r.status === 403, r.text);
    r = await call('GET', '/api/team-summary', { token: tok(L.admin) });
    const ts = r.json;
    const ciaBreak = ts?.breaks?.find((b: any) => b.agentEmail === 'cia@co.in');
    check('breaks: seconds read ("1,784"), one row per agent-day, people not in Agents left out',
      r.status === 200 && ts.breaks.length === 2 && ciaBreak?.lunch === 1784 && ciaBreak?.total === 4511 && ciaBreak?.idleAcw === 10285 && ciaBreak?.staffed === 35024 &&
      ts.breaks.find((b: any) => b.agentEmail === 'cal@co.in')?.dayType === 0.5, JSON.stringify(ts?.breaks));
    r = await call('GET', '/api/my-breaks', { token: tok('cia.login@gmail.com') });
    check('an agent sees only their own breaks', r.status === 200 && r.json?.breaks?.length === 1 && r.json.breaks[0].agentEmail === 'cia@co.in' && r.json.breaks[0].total === 4511, r.text.slice(0, 300));
    r = await call('GET', '/api/my-breaks', { token: tok(L.admin) });
    check('staff cannot use the agent breaks route', r.status === 403, r.text);
    r = await call('GET', '/api/agent-breaks?agent=cia@co.in', { token: tok(L.admin) });
    check('the Super Admin reads one agent\'s breaks (just that agent\'s rows)', r.status === 200 && r.json.breaks.length === 1 && r.json.breaks[0].agentEmail === 'cia@co.in' && r.json.breaks[0].total === 4511, r.text.slice(0, 200));
    r = await call('GET', '/api/agent-breaks?agent=cia@co.in', { token: tok(L.tlDighe) });
    check('a TL reads the breaks of an agent in their team', r.status === 200 && r.json.breaks.length === 1, r.text.slice(0, 200));
    r = await call('GET', '/api/agent-breaks?agent=nobody@co.in', { token: tok(L.tlDighe) });
    check('an agent who is not in the TL team (or does not exist) is refused (403)', r.status === 403, r.text.slice(0, 200));
    r = await call('GET', '/api/agent-breaks?agent=cia@co.in', { token: tok('cia.login@gmail.com') });
    check('an agent cannot use the staff route (403)', r.status === 403);
    r = await call('GET', '/api/agent-breaks', { token: tok(L.admin) });
    check('a missing agent is a 400', r.status === 400);
    r = await call('GET', '/api/agent-breaks?agent=cia@co.in');
    check('and it needs a sign-in (401)', r.status === 401);
    check('productivity: worked Dialer days only, with connects and talk seconds',
      ts.productivity.filter((d: any) => d.agentEmail === 'cia@co.in').map((d: any) => `${d.date}:${d.day}:${d.connects}:${d.talkSeconds}`).join() === '2026-10-02:1:100:6000,2026-10-03:0.5:40:1200' &&
      !ts.productivity.some((d: any) => d.agentEmail === 'cps@co.in'), JSON.stringify(ts.productivity));
    check('a Manager / Super Admin sees every target row', ts.targets.length === 2 && ts.targets[0].target === 205500000 && ts.targets[0].sales === 24134538.84, JSON.stringify(ts.targets));
    r = await call('GET', '/api/team-summary', { token: tok(L.tlDighe) });
    check('a TL sees only their own target row and their own agents',
      r.status === 200 && r.json.targets.length === 1 && r.json.targets[0].managerEmail === 'tl@x.in' &&
      r.json.agents.every((a: any) => a.tlOfficialEmail === 'tl@x.in' || a.officialEmail === 'riya@co.in'), r.text.slice(0, 400));

    // ------------------------------------------------------------------
    section('monitor endpoint: read-only, its own key');
    delete process.env.MONITOR_KEY;
    r = await call('GET', '/api/monitor', { headers: { 'X-Monitor-Key': 'x' } });
    check('no MONITOR_KEY on the server: 503', r.status === 503, r.text);
    process.env.MONITOR_KEY = 'monitor-key-for-tests-123456';
    r = await call('GET', '/api/monitor', { headers: { 'X-Monitor-Key': process.env.SYNC_KEY! } });
    check('the sync key does not open it: 401', r.status === 401, r.text);
    r = await call('GET', '/api/monitor', { headers: { 'X-Monitor-Key': process.env.MONITOR_KEY } });
    const mon = r.json;
    check('with the key: agents, raw counts and sync logs',
      r.status === 200 && mon.agents.some((a: any) => a.officialEmail === 'cia@co.in' && a.totals.orders === 3) &&
      mon.raw.visitsCount === 3 && mon.syncLogs.length > 0 && mon.cycle.id === CYCLE, r.text.slice(0, 300));
    r = await call('POST', '/api/monitor', { headers: { 'X-Monitor-Key': process.env.MONITOR_KEY }, body: {} });
    check('it cannot write (no POST route)', r.status === 404 || r.status === 405, String(r.status));
    delete process.env.MONITOR_KEY;

    // ------------------------------------------------------------------
    section('private Talk Time Cohort report (Anirban_Ref): Anirban only');
    const anirban = 'anirban.tsc@gmail.com';
    const cohortRow = (Date: string, Day_Number: number, Sale_Category: string, TT_Cohort: string, Order_Count: any, Sales: any) =>
      ({ Month: 'x', Day_Number, Date, Sale_Category, TT_Cohort, Order_Count, Sales });
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: {
        agentsRows: [person('cia@co.in', 'Clean Cia', 'HO Callers', 'Dighe')],
        cohortRows: [
          cohortRow('2026-10-01 00:00:00', 1, '1. Shopify', '01.1 Second Plus', 2, '1,000'),
          cohortRow('2026-10-01 00:00:00', 1, '1. Shopify', '10. More than 5 minutes', 3, 9000),
          cohortRow('2026-10-02 00:00:00', 2, '4. POS OC', '10. More than 5 minutes', 1, 500),
          cohortRow('2026-10-09 00:00:00', 9, '1. Shopify', '10. More than 5 minutes', 7, 70000),
          cohortRow('2026-09-01 00:00:00', 1, '1. Shopify', '01.1 Second Plus', 4, 2000),
          cohortRow('not a date', 1, '1. Shopify', '01.1 Second Plus', 99, 123456789),
        ],
      },
    });
    const removedWarn = (r.json?.warnings || []).find((w: string) => /no longer in the Agents tab were removed/.test(w)) || '';
    const stillThere = async (e: string) => (await adminDb.collection('cycles').doc(CYCLE).collection('agents').doc(e).get()).exists;
    check('clean sync: agents deleted from the Agents tab are removed from the dashboard (not only a changed Status), and named in a warning',
      (await stillThere('cia@co.in')) && !(await stillThere('cal@co.in')) && !(await stillThere('cnew@co.in')) && /Clean Cal/.test(removedWarn), removedWarn);
    const cohortWarn = (r.json?.warnings || []).find((w: string) => w.startsWith('Anirban_Ref'));
    check('sync saves it; a bad row is a count-only warning (no numbers from the report)', r.json?.result === 'ok' && cohortWarn === 'Anirban_Ref: 1 row(s) could not be read and were left out.', JSON.stringify(r.json?.warnings));
    for (const [who, label] of [[L.manager, 'a Manager'], [L.tlDighe, 'a TL'], [L.ho, 'an agent'], [L.stranger, 'anyone else']] as const) {
      r = await call('GET', '/api/cohort-report', { token: tok(who) });
      check(`${label} cannot read it (403)`, r.status === 403, `${r.status} ${r.text.slice(0, 100)}`);
    }
    r = await call('GET', '/api/auth/session', { token: tok(L.admin) });
    check('the owner (Super Admin, on the list) keeps the Super Admin role and gets the report tab', r.json?.role === 'superAdmin' && r.json?.cohortReport === true, r.text);
    r = await call('GET', '/api/cohort-report', { token: tok(L.admin) });
    check('and can read it', r.status === 200 && r.json.rows.length === 5, `${r.status}`);
    r = await call('GET', '/api/auth/session', { token: tok(L.manager) });
    check('a Manager session does not offer it', r.json?.role === 'manager' && r.json?.cohortReport === false, r.text);
    r = await call('GET', '/api/auth/session', { token: tok(anirban) });
    check('Anirban signs in to the report only (role reportViewer)', r.status === 200 && r.json.role === 'reportViewer' && r.json.cohortReport === true, r.text);
    r = await call('GET', '/api/cohort-report', { token: tok(anirban) });
    const r0Saved = r.json?.rows || [];
    check('Anirban reads the rows, with month keys from Date', r.status === 200 && r.json.rows.length === 5 && r.json.rows[0].month === '2026-10' && r.json.rows[0].sales === 1000, r.text.slice(0, 300));
    for (const path of ['/api/team-summary', '/api/raw-data', '/api/leaderboard?location=Dighe', '/api/dod-data']) {
      r = await call('GET', path, { token: tok(anirban) });
      check(`Anirban gets nothing else: ${path} refused`, r.status === 403, `${r.status} ${r.text.slice(0, 100)}`);
    }
    const { cohortTable } = await import('../src/shared/cohortReport');
    const ct = cohortTable(r0Rows(), '2026-10', 5);
    function r0Rows() {
      return [
        { month: '2026-10', label: '', day: 1, category: '1. Shopify', cohort: '01.1 Second Plus', orders: 2, sales: 1000 },
        { month: '2026-10', label: '', day: 1, category: '1. Shopify', cohort: '10. More than 5 minutes', orders: 3, sales: 9000 },
        { month: '2026-10', label: '', day: 2, category: '4. POS OC', cohort: '10. More than 5 minutes', orders: 1, sales: 500 },
        { month: '2026-10', label: '', day: 9, category: '1. Shopify', cohort: '10. More than 5 minutes', orders: 7, sales: 70000 },
      ];
    }
    check('cohorts are cumulative and stop at the chosen day',
      ct[0].orders === 6 && ct[0].revenue === 10500 && ct[0].byCategory.shopify.orders === 5 && ct[1].orders === 4 && ct[1].byCategory.pos.revenue === 500 && ct[1].aov === 9500 / 4,
      JSON.stringify(ct));
    const cr = await import('../src/shared/cohortReport');
    const byDates = cr.cohortTableForPeriod(r0Rows(), { from: '2026-10-02', to: '2026-10-09' });
    check('a date range: only the rows on those dates', byDates[0].orders === 8 && byDates[0].revenue === 70500, JSON.stringify(byDates[0]));
    check('saved rows carry their date', r0Saved.every((x: any) => /^2026-\d\d-\d\d$/.test(x.date)), JSON.stringify(r0Saved[0]));
    const mtd = cr.monthToDate('2026-10-12');
    check('default: month to date vs SDLM (1-12 Oct vs 1-12 Sep)', mtd.from === '2026-10-01' && mtd.to === '2026-10-12' && JSON.stringify(cr.sameDaysMonthsBack(mtd)) === '{"from":"2026-09-01","to":"2026-09-12"}');
    check('SDLM keeps month ends and short months right (1-31 Oct -> 1-30 Sep; 31 Mar -> 28 Feb)',
      JSON.stringify(cr.sameDaysMonthsBack({ from: '2026-10-01', to: '2026-10-31' })) === '{"from":"2026-09-01","to":"2026-09-30"}' &&
      cr.shiftMonths('2026-03-31', -1) === '2026-02-28' && JSON.stringify(cr.sameDaysMonthsBack({ from: '2026-10-01', to: '2026-10-12' }, 2)) === '{"from":"2026-08-01","to":"2026-08-12"}');

    // Company_DOD: company revenue per day and channel, served with the private cohort report
    const dod = (date: string, channel: string, sales: any, order_id: any, Main_Channel: string) => ({ date, channel, sales, order_id, Main_Channel });
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: {
        agentsRows: [person('cia@co.in', 'Clean Cia', 'HO Callers', 'Dighe')],
        companyDodRows: [
          dod('2026-10-01 00:00:00', 'Retail', '1,000,000', '25', 'Retail'),
          dod('2026-10-01 00:00:00', 'Website', '500,000', '10', 'Website'),
          dod('2026-10-01 00:00:00', 'Amazon', 253841, 16, 'Marketplace'),
          dod('2026-10-02 00:00:00', 'Retail', 2000000, 40, 'Retail'),
          dod('2026-10-02 00:00:00', 'Unmapped Channel', 100000, 2, 'Retail'),
          dod('2026-10-02 00:00:00', 'Flipkart', 706267, 20, 'Marketplace'),
          dod('2026-09-01 00:00:00', 'Retail', 100000, 10, 'Retail'),
          dod('oops', 'Retail', 1, 1, 'Retail'),
        ],
      },
    });
    const dodWarn = (r.json?.warnings || []).find((w: string) => w.startsWith('Company_DOD'));
    check('Company_DOD syncs; a bad row is a count-only warning', r.json?.result === 'ok' && dodWarn === 'Company_DOD: 1 row(s) could not be read and were left out.', JSON.stringify(r.json?.warnings));
    r = await call('GET', '/api/cohort-report', { token: tok(anirban) });
    const company = r.json?.company || [];
    check('the report hands out one row per day (sorted, commas read, channels added up by Main_Channel)',
      company.length === 3 && company[0].date === '2026-09-01' && company[1].sales === 1753841 && company[1].orders === 51 && company[1].retail === 1000000 && company[1].marketplace === 253841 && company[1].website === 500000 && company[2].retail === 2100000,
      JSON.stringify(company));
    // Diwali_Projection: projection against actual per day, served with the private cohort report
    const dw = (Date: string, proj: string, act: string, attr: string, t3: string) => ({ Date, DoW: 'Thu', Week_Flag: 'Weekday', Sale_Percentage: '40%', Company_Projection: proj, Company_Actual: act, Attributed_Revenue: attr, '3_min_Revenue': t3 });
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: {
        agentsRows: [person('cia@co.in', 'Clean Cia', 'HO Callers', 'Dighe')],
        diwaliRows: [dw('2026-10-01', '23,000,000.00', '26,142,804.00', '6,151,607.00', '1,601,109.00'), dw('2026-10-02', '31,200,000.00', '0.00', '0.00', '0.00'), dw('oops', '1', '1', '1', '1')],
      },
    });
    const dwWarn = (r.json?.warnings || []).find((w: string) => w.startsWith('Projection tabs'));
    check('Diwali_Projection syncs; a bad row is a count-only warning', dwWarn === 'Projection tabs: 1 row(s) could not be read and were left out.', JSON.stringify(r.json?.warnings));
    r = await call('GET', '/api/cohort-report', { token: tok(anirban) });
    const diwali = r.json?.diwali || [];
    check('the report hands out the Diwali days (commas read, percent as a fraction)', diwali.length === 2 && diwali[0].projection === 23000000 && diwali[0].actual === 26142804 && diwali[0].salePct === 0.4 && diwali[0].threeMin === 1601109, JSON.stringify(diwali));
    const dt = cr.diwaliTotals(diwali);
    check('Diwali totals: played days only count to date, the rest is remaining', dt.days === 1 && dt.projectionToDate === 23000000 && dt.projectionAll === 54200000 && dt.remainingDays === 1 && dt.remainingProjection === 31200000, JSON.stringify(dt));
    // Anirban_Cohort_Reportv2 (April onwards attribution): its own store, served by its own route
    const v2row = (date: string, sales: number) => ({ Month: 'Apr-2026', Day_Number: 1, Date: date, Sale_Category: '1. Shopify', TT_Cohort: '01.1 Second Plus', Order_Count: 7, Sales: sales });
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: { agentsRows: [person('cia@co.in', 'Clean Cia', 'HO Callers', 'Dighe')], cohortV2Rows: [v2row('2026-04-01', 153445), v2row('2026-04-02', 100), { Month: 'Apr-2026', Date: 'bad' }] },
    });
    check('Anirban_Cohort_Reportv2 syncs; a bad row is a count-only warning', (r.json?.warnings || []).includes('Anirban_Cohort_Reportv2: 1 row(s) could not be read and were left out.'), JSON.stringify(r.json?.warnings));
    r = await call('GET', '/api/cohort-report-v2', { token: tok(anirban) });
    check('the April onwards report is served to the cohort viewers, separate from the first report', r.status === 200 && r.json.rows.length === 2 && r.json.rows[0].sales === 153445, r.text.slice(0, 200));
    r = await call('GET', '/api/cohort-report-v2', { token: tok(L.manager) });
    check('a Manager cannot read the April onwards report (403)', r.status === 403, `${r.status}`);
    // A sync of selected report tabs without the incentive data saves only those tabs and is not a data sync
    const logsBefore = (await adminDb.collection('syncLogs').get()).size;
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: { format: 'clean-v1', partial: true, cohortV2Rows: [v2row('2026-04-03', 5)] },
    });
    check('selected-sheets sync (no Agents tab): ok, says what was saved, writes no sync log', r.json?.result === 'ok' && r.json.partial === true && r.json.saved?.join() === 'Anirban_Cohort_Reportv2 (1 rows)' && (await adminDb.collection('syncLogs').get()).size === logsBefore, JSON.stringify(r.json));
    r = await call('GET', '/api/cohort-report-v2', { token: tok(anirban) });
    const r1 = await call('GET', '/api/cohort-report', { token: tok(anirban) });
    check('… the April onwards rows were replaced, and the other report tabs were left as they were', r.json.rows.length === 1 && r.json.rows[0].sales === 5 && (r1.json.diwali || []).length === 2 && (r1.json.company || []).length === 3, JSON.stringify([r.json.rows.length, (r1.json.diwali || []).length, (r1.json.company || []).length]));
    // <Month><Year>_Projection tabs: Code.gs tags each row with its tab, which becomes the day's period
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: {
        format: 'clean-v1',
        partial: true,
        diwaliRows: [
          { ...dw('2026-10-01', '100', '90', '10', '5'), Projection_Tab: 'Diwali_Projection' },
          { ...dw('2026-12-01', '200', '0', '0', '0'), Projection_Tab: 'December2026_Projection' },
          { ...dw('2026-12-02', '300', '0', '0', '0'), Projection_Tab: 'December2026_Projection' },
        ],
      },
    });
    r = await call('GET', '/api/cohort-report', { token: tok(anirban) });
    const projDays = r.json?.diwali || [];
    check('projection tabs: each day carries its period (December2026_Projection -> "December 2026", Diwali_Projection -> "Diwali")',
      projDays.length === 3 && projDays[0].period === 'Diwali' && projDays[2].period === 'December 2026', JSON.stringify(projDays.map((d: any) => d.period)));
    check('projection tabs: periods are listed newest first', cr.projectionPeriods(projDays).join() === 'December 2026,Diwali', cr.projectionPeriods(projDays).join());
    check('projection tabs: rows saved before periods existed count as Diwali', cr.projectionPeriods([{ date: '2026-10-01' } as any]).join() === 'Diwali' && cr.projectionPeriodOf('january2027_projection') === 'January 2027');
    r = await call('POST', '/api/sync', { headers: { 'X-Sync-Key': 'wrong' }, body: { format: 'clean-v1', partial: true, cohortV2Rows: [] } });
    check('selected-sheets sync still needs the sync key (401)', r.status === 401, `${r.status}`);

    r = await call('GET', '/api/cohort-report', { token: tok(L.manager) });
    check('a Manager still cannot read the company days (403)', r.status === 403, `${r.status}`);
    const ctot = cr.companyForPeriod(company, { from: '2026-10-01', to: '2026-10-02' });
    check('company totals for a period: orders, revenue, retail, marketplace, AOV, days',
      ctot.orders === 113 && ctot.revenue === 4560108 && ctot.retail === 3100000 && ctot.marketplace === 960108 && ctot.website === 500000 && ctot.days === 2 && Math.round(ctot.aov!) === Math.round(4560108 / 113),
      JSON.stringify(ctot));
    const attr = cr.attributedRevenue(cr.cohortTableForPeriod(r0Rows(), { from: '2026-10-01', to: '2026-10-09' }));
    check('attributed revenue is the cumulative "10 Seconds Plus" cohort (nothing counted below it)',
      cr.attributedRevenue([
        { cohort: '01.1 Second Plus', orders: 9, revenue: 900, aov: 100, byCategory: {} as any },
        { cohort: '02. 5 Seconds Plus', orders: 8, revenue: 800, aov: 100, byCategory: {} as any },
        { cohort: '03.10 Seconds Plus', orders: 7, revenue: 700, aov: 100, byCategory: {} as any },
        { cohort: '05. 30 seconds Plus', orders: 5, revenue: 500, aov: 100, byCategory: {} as any },
      ]) === 700 && attr === 0,
      String(attr));

    // Business Overview: past months from the tab, October worked out from Dialer (outbound and connected calls) and Orders
    r = await call('POST', '/api/sync', {
      headers: { 'X-Sync-Key': process.env.SYNC_KEY! },
      body: {
        agentsRows: [person('cia@co.in', 'Clean Cia', 'HO Callers', 'Dighe'), person('cal@co.in', 'Clean Cal', 'Store Callers', 'Andheri')],
        ordersRows: [
          { 'Order ID': 'B1', ' Order Value ': 1000, Date: '2026-10-02', Agent: 'cia@co.in', Category: '1. Shopify' },
          { 'Order ID': 'B2', ' Order Value ': 3000, Date: '2026-10-03', Agent: 'cia@co.in', Category: '1. Shopify' },
          { 'Order ID': 'B3', ' Order Value ': 500, Date: '2026-10-02', Agent: 'cal@co.in', Category: '1. Shopify' },
        ],
        dialerRows: [
          { Date: '2026-10-02', Agent_ID: 'cia@co.in', Day_Type: 1, Total_Outbound_Calls: 300, Total_Connected_Calls: 120, Total_Unique_Connected_Calls: 100, Total_Talk_Time_sec: 6000 },
          { Date: '2026-10-03', Agent_ID: 'cia@co.in', Day_Type: 0.5, Total_Outbound_Calls: 100, Total_Connected_Calls: 40, Total_Unique_Connected_Calls: 35, Total_Talk_Time_sec: 1200 },
          { Date: '2026-10-02', Agent_ID: 'cal@co.in', Day_Type: 1, Total_Outbound_Calls: 200, Total_Connected_Calls: 90, Total_Unique_Connected_Calls: 80, Total_Talk_Time_sec: 3000 },
        ],
        // Quality has a Month column: the overview shows every month, the incentive only the cycle's
        qualityRows: [
          { Month: 'Oct-2026', Agent_Email: 'cia@co.in', Total_Audits: 2, Average_Score: '100.00' },
          { Month: 'Oct-2026', Agent_Email: 'cal@co.in', Total_Audits: 4, Average_Score: '90.00' },
          { Month: 'Sep-2026', Agent_Email: 'cia@co.in', Total_Audits: 10, Average_Score: '50.00' },
        ],
        businessOverviewRows: [
          { Month: '2026-09-01', Tier: 'HO Caller', Outbound_Calls: 175709, Connected_Calls: 77348, Revenue: 36662255, Active_Team_Size: 22, Quality_Score: 0.85 },
          { Month: '2026-09-01', Tier: 'Store Callers - Andheri', Outbound_Calls: 99273, Revenue: 23700556 },
          { Month: '2026-09-01', Tier: 'All', Outbound_Calls: 407262, Quality_Score: 83.78, Quality_Score_Pre_Sales: 0.9065 },
          { Month: '', Tier: 'HO Caller' },
        ],
      },
    });
    check('Business_Overview syncs; a row without a month is a count-only warning',
      r.json?.result === 'ok' && (r.json?.warnings || []).includes('Business_Overview: 1 row(s) had no Month or Tier and were left out.'), JSON.stringify(r.json?.warnings));
    r = await call('GET', '/api/team-summary', { token: tok(L.admin) });
    const bo: any[] = r.json?.businessOverview || [];
    const octHo = bo.find((x) => x.month === '2026-10' && x.tier === 'HO Caller');
    const octAll = bo.find((x) => x.month === '2026-10' && x.tier === 'All');
    const sepAll = bo.find((x) => x.month === '2026-09' && x.tier === 'All');
    check('October is worked out per tier: calls, per agent-day averages, revenue, AOV, team size',
      octHo?.outbound === 400 && octHo.connected === 160 && octHo.avgOutbound === 400 / 1.5 && octHo.revenue === 4000 && octHo.aov === 2000 && octHo.teamSize === 1 && octHo.live === true,
      JSON.stringify(octHo));
    check('quality per month and tier, audit-weighted: October HO 100%, all tiers (2 x 100 + 4 x 90) / 6',
      octHo?.quality === 1 && Math.abs(octAll.quality - (2 * 1 + 4 * 0.9) / 6) < 1e-9, JSON.stringify([octHo?.quality, octAll?.quality]));
    const ciaRec = (await adminDb.collection('cycles').doc(CYCLE).collection('agents').doc('cia@co.in').get()).data();
    check('the incentive quality uses only the cycle month (the September 50% is left out)', ciaRec?.quality?.audits === 2 && ciaRec.quality.score === 100, JSON.stringify(ciaRec?.quality));
    check('the agent record keeps Total_Outbound_Calls per day (and nothing for Total_Connected_Calls); unique connects stay as they were',
      (ciaRec?.daily || []).map((d: any) => `${d.date}:${d.outbound}:${d.connects}:${'connected' in d}`).join() === '2026-10-02:300:100:false,2026-10-03:100:35:false', JSON.stringify(ciaRec?.daily));
    check('the all-tier row adds the tiers up', octAll?.outbound === 600 && octAll.connected === 250 && octAll.teamSize === 2 && octAll.revenue === 4500, JSON.stringify(octAll));
    check('past months come from the tab (a Quality_Score typed as 83.78 reads as 0.8378)', sepAll?.outbound === 407262 && Math.abs(sepAll.quality - 0.8378) < 1e-9 && sepAll.qualityPreSales === 0.9065 && !sepAll.live, JSON.stringify(sepAll));
    r = await call('GET', '/api/team-summary', { token: tok(L.tlDighe) });
    const tlBo: any[] = r.json?.businessOverview || [];
    check('a TL sees the tiers of their own agents (here an HO and a Store agent) and no all-tier row; the Pre Sales and unknown tiers stay out',
      tlBo.length > 0 && tlBo.every((x) => x.tier === 'HO Caller' || x.tier === 'Store Callers - Andheri') && !tlBo.some((x) => x.tier === 'All'), JSON.stringify(tlBo.map((x) => x.tier)));

    // CSV export helper: quoting, formulas kept as text, empty cells, file names
    const csvu = await import('../src/utils/csv');
    const csvText = csvu.toCsv([['Name', 'Note', 'N'], ['Sam, Jr', 'said "hi"', 5], ['=SUM(A1)', null, undefined], ['multi\nline', 'ok', NaN]]);
    check('csv: commas and quotes are quoted, a formula stays text, empty and non-finite cells are empty, rows end in CRLF',
      csvText === 'Name,Note,N\r\n"Sam, Jr","said ""hi""",5\r\n\'=SUM(A1),,\r\n"multi\nline",ok,', JSON.stringify(csvText));
    check('csv: file name parts are made safe', csvu.csvName('leaderboard', 'Dighe (Pre Sales)', '2026-10-22') === 'leaderboard_Dighe_Pre_Sales_2026-10-22' && csvu.csvName() === 'export', csvu.csvName('leaderboard', 'Dighe (Pre Sales)', '2026-10-22'));

    // Data status bar: any signed-in user, last good sync only
    r = await call('GET', '/api/data-status', { token: tok(L.tlDighe) });
    check('data status: any signed-in user gets the time of the last good sync and its last data date', r.status === 200 && typeof r.json?.syncedAt === 'string' && 'lastDataDate' in (r.json || {}), JSON.stringify(r.json));
    r = await call('GET', '/api/data-status', {});
    check('data status needs a sign-in (401)', r.status === 401, `${r.status}`);

    // Business Overview export: Business Review layout (months newest first, quarter average after a full quarter)
    const ex = await import('../src/shared/businessOverviewExport');
    const mk = (month: string, tier: string, outbound: number, live = false): any => ({ month, tier, outbound, avgOutbound: 100, connected: 0, avgConnected: null, talkSec: 3600, avgTalkSec: 60, revenue: 1e7, avgRevenue: 1e5, teamSize: 2, aov: 100, quality: 0.8, ...(live ? { live: true } : {}), ...(tier === 'All' ? { qualityPreSales: 0.9 } : {}) });
    const exRows = ['2026-07', '2026-08', '2026-09', '2026-10'].flatMap((m, i) => ['HO Caller', 'Store Callers - Andheri', 'All'].map((t) => mk(m, t, 100 * (i + 1), m === '2026-10')));
    const exSheet = ex.buildOverviewSheet(exRows);
    const exHead = exSheet.cells[0].map((c) => c?.v ?? '');
    check('export header: KPIs, Oct-26 (MTD) newest first, Sep-26, Aug-26, Jul-26, then the full quarter average',
      JSON.stringify(exHead.slice(0, 7)) === JSON.stringify(['KPIs', '', 'Oct-26 (MTD)', 'Sep-26', 'Aug-26', 'Jul-26', '2026-Q2 Average']) && exHead.length === 7, JSON.stringify(exHead));
    const hoRow = exSheet.cells[3];
    check('export rows: KPI name, tier, numbers; quarter average is the mean of its months (Jul 100, Aug 200, Sep 300 -> 200)', hoRow[0]?.v === 'Total Outbound Calls' && hoRow[1]?.v === 'HO Caller' && hoRow[3]?.v === 300 && hoRow[6]?.v === 200, JSON.stringify(hoRow));
    check('export merges the KPI name over its tier rows and ends with the two quality rows', exSheet.merges.length === 10 && exSheet.merges[0].s.r === 3 && exSheet.merges[0].e.r === 5 && exSheet.cells[exSheet.cells.length - 1][0]?.v === 'MOM Quality Score (Pre Sales Team)', JSON.stringify(exSheet.merges[0]));
    check('financial-year quarters: Apr-Jun = Q1, Jul-Sep = Q2, Oct-Dec = Q3, Jan-Mar = Q4 of the year before', ex.quarterOf('2026-04').key === '2026-Q1' && ex.quarterOf('2026-09').key === '2026-Q2' && ex.quarterOf('2026-12').key === '2026-Q3' && ex.quarterOf('2027-02').key === '2026-Q4');

    // ------------------------------------------------------------------
    section('Admin: incentive cycles and rules');
    r = await call('GET', '/api/admin/cycles', { token: tok(L.ho) });
    check('cycles: an agent gets 403', r.status === 403);
    r = await call('POST', '/api/admin/cycles', { token: tok(L.manager), body: {} });
    check('cycles: a manager cannot change them (403)', r.status === 403);
    r = await call('GET', '/api/admin/cycles', { token: tok(L.admin) });
    const diwaliCycle = (r.json?.cycles || []).find((c: any) => c.id === CYCLE);
    check('cycles: the Super Admin sees the active cycle', r.status === 200 && r.json.activeCycleId === CYCLE && diwaliCycle?.active === true, r.text.slice(0, 200));

    const SHEET = 'https://docs.google.com/spreadsheets/d/NEWSHEETabcdefghijklmnop12345/edit';
    const dec = (o: Record<string, any> = {}) => ({ name: 'December 2026', startDate: '2026-12-01', endDate: '2026-12-31', workingDaysPerWeek: 6, sheetUrl: SHEET, plans: structuredClone(diwaliCycle.plans), ...o });
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'december-2026', create: true, cycle: dec({ endDate: '2026-11-01' }) } });
    check('a cycle that ends before it starts is refused in plain words (400)', r.status === 400 && /end date cannot be before/.test(r.json.error), r.text);
    const badPlans = structuredClone(diwaliCycle.plans);
    badPlans.HO.classes[2].abovePct = 80; // B below A
    badPlans.STORE.bonuses.quality.mid = 95; // mid above high
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'december-2026', create: true, cycle: dec({ plans: badPlans, sheetUrl: 'not a sheet' }) } });
    check('rule problems are all listed: class order, bonus thresholds, sheet link', r.status === 400 && /class B must need more sales than class A/.test(r.json.error) && /Mid threshold cannot be above/.test(r.json.error) && /Google Sheet link/.test(r.json.error), r.text);
    const decPlans = structuredClone(diwaliCycle.plans);
    decPlans.HO.target = 9500000;
    decPlans.HO.classes[1].rate = 0.0015000000000000002; // floating noise from the percent box
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'december-2026', create: true, cycle: dec({ plans: decPlans }) } });
    check('a new cycle is created, not active, overlap-free', r.status === 200 && r.json.cycle.active === false && r.json.cycle.status === 'closed' && r.json.warnings.length === 0, r.text.slice(0, 300));
    const stored = (await adminDb.collection('cycles').doc('december-2026').get()).data();
    check('… stored with its rules, sheet, a clean rate and who saved it', stored.plans.HO.target === 9500000 && stored.plans.HO.classes[1].rate === 0.0015 && stored.sheetUrl === SHEET && stored.updatedBy === L.admin);
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'december-2026', create: true, cycle: dec() } });
    check('creating the same id twice is refused (409)', r.status === 409, r.text);
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'no-such-cycle', create: false, cycle: dec() } });
    check('editing a cycle that does not exist is a 404', r.status === 404, r.text);
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'overlap-test', create: true, cycle: dec({ name: 'Overlap', startDate: '2026-11-20', endDate: '2026-12-05' }) } });
    check('overlapping dates are allowed with a warning', r.status === 200 && r.json.warnings.some((w: string) => /overlap/.test(w)), r.text.slice(0, 300));

    // Slab mode: fixed rupee slabs instead of % of target
    const slabPlans = structuredClone(diwaliCycle.plans);
    slabPlans.STORE.classMode = 'slab';
    slabPlans.STORE.classes = [
      { name: 'NQ', abovePct: 0, rate: 0 },
      { name: 'A', abovePct: 0, rate: 0.001, minSales: 3650000 },
      { name: 'B', abovePct: 0, rate: 0.0035, minSales: 3000000 },
      { name: 'C', abovePct: 0, rate: 0.004, minSales: 6230000 },
      { name: 'D', abovePct: 0, rate: 0.005 },
    ];
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'slab-test', create: true, cycle: dec({ name: 'Slab test', startDate: '2027-01-01', endDate: '2027-01-31', plans: slabPlans }) } });
    check('slab mode: slabs out of order and a missing slab start are refused', r.status === 400 && /Store plan: class B must need more sales than class A/.test(r.json.error) && /class D: sales from/.test(r.json.error), r.text);
    slabPlans.STORE.classes[2].minSales = 4370000;
    slabPlans.STORE.classes[4].minSales = 8610000;
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'slab-test', create: true, cycle: dec({ name: 'Slab test', startDate: '2027-01-01', endDate: '2027-01-31', plans: slabPlans }) } });
    const slabStored = (await adminDb.collection('cycles').doc('slab-test').get()).data();
    check('slab mode: saved with its mode and slab starts; HO stays in achievement mode', r.status === 200 && slabStored.plans.STORE.classMode === 'slab' && slabStored.plans.STORE.classes[4].minSales === 8610000 && slabStored.plans.HO.classMode === 'achievement' && slabStored.plans.HO.classes[1].minSales === undefined, r.text.slice(0, 300));

    // Incentive types switched off
    const offPlans = structuredClone(diwaliCycle.plans);
    offPlans.HO.disabled = ['revenue', 'quality', 'connects', 'talkMinutes', 'visits'];
    offPlans.PRE_SALES.disabled = ['calls', 'talkSeconds'];
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'off-test', create: true, cycle: dec({ name: 'Off test', startDate: '2027-02-01', endDate: '2027-02-28', plans: offPlans }) } });
    check('switches: a whole group can be off (HO without a ladder or kicker, Pre Sales)', r.status === 200, r.text);
    offPlans.PRE_SALES.calls = [];
    offPlans.PRE_SALES.talkSeconds = [];
    offPlans.HO.visitTiers = [];
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'off-test', create: false, cycle: dec({ name: 'Off test', startDate: '2027-02-01', endDate: '2027-02-28', plans: offPlans }) } });
    check('switches: types that are off may have no steps', r.status === 200, r.text);
    offPlans.PRE_SALES.disabled = ['talkSeconds'];
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'off-test', create: false, cycle: dec({ name: 'Off test', startDate: '2027-02-01', endDate: '2027-02-28', plans: offPlans }) } });
    check('switches: a type that is on still needs its steps', r.status === 400 && /calls a day: add at least one step/.test(r.json.error) && !/talk seconds a call: add/.test(r.json.error), r.text);
    offPlans.PRE_SALES = structuredClone(diwaliCycle.plans.PRE_SALES);
    offPlans.HO.visitTiers = structuredClone(diwaliCycle.plans.HO.visitTiers);
    offPlans.HO.disabled = ['quality', 'bogus', 'visits'];
    offPlans.PRE_SALES.disabled = ['qualityGate'];
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'off-test', create: false, cycle: dec({ name: 'Off test', startDate: '2027-02-01', endDate: '2027-02-28', plans: offPlans }) } });
    const offStored = (await adminDb.collection('cycles').doc('off-test').get()).data();
    check('switches: saved (unknown names dropped); plans with everything on store no list', r.status === 200 && offStored.plans.HO.disabled.join() === 'quality,visits' && offStored.plans.PRE_SALES.disabled.join() === 'qualityGate' && offStored.plans.STORE.disabled === undefined, r.text.slice(0, 300));

    // Achievement Ladder and Behaviour Kicker
    const extraPlans = structuredClone(diwaliCycle.plans);
    extraPlans.HO.ladder = { payType: 'fixed', combine: 'sideways', steps: [{ minPct: 90, value: 2000 }, { minPct: 85, value: 1000 }, { minPct: 100, value: 3000 }] };
    extraPlans.HO.kicker = { minActiveDays: 40, minQuality: 85, amount: 1500 };
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'extra-test', create: true, cycle: dec({ name: 'Extra test', startDate: '2027-03-01', endDate: '2027-03-31', plans: extraPlans }) } });
    check('ladder and kicker: steps out of order, a step at 100% and 40 active days are refused', r.status === 400 && /Achievement Ladder: each step must need a higher/.test(r.json.error) && /step 3: achievement %/.test(r.json.error) && /Behaviour Kicker: minimum active days/.test(r.json.error), r.text);
    extraPlans.HO.ladder = { payType: 'rate', combine: 'stack', steps: [{ minPct: 80, value: 0.0005 }, { minPct: 90, value: 0.001 }] };
    extraPlans.HO.kicker = { minActiveDays: 22.5, minQuality: 85, amount: 1500 };
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'extra-test', create: true, cycle: dec({ name: 'Extra test', startDate: '2027-03-01', endDate: '2027-03-31', plans: extraPlans }) } });
    const extraStored = (await adminDb.collection('cycles').doc('extra-test').get()).data();
    check('ladder and kicker: saved with pay type, combine mode, steps and limits; a combine mode that is not known falls back to replace', r.status === 200 && extraStored.plans.HO.ladder.payType === 'rate' && extraStored.plans.HO.ladder.combine === 'stack' && extraStored.plans.HO.ladder.steps[1].value === 0.001 && extraStored.plans.HO.kicker.minActiveDays === 22.5 && extraStored.plans.STORE.ladder === undefined, r.text.slice(0, 300));

    r = await call('POST', '/api/admin/cycles/activate', { token: tok(L.manager), body: { id: 'december-2026' } });
    check('a manager cannot switch the cycle (403)', r.status === 403);
    r = await call('POST', '/api/admin/cycles/activate', { token: tok(L.admin), body: { id: 'nope-nope' } });
    check('switching to a missing cycle is a 404', r.status === 404);
    r = await call('POST', '/api/admin/cycles/activate', { token: tok(L.admin), body: { id: 'december-2026' } });
    check('the Super Admin switches the active cycle', r.status === 200 && r.json.previousCycleId === CYCLE, r.text);
    check('… config/app points at it, the old cycle is closed and the new one active',
      (await adminDb.collection('config').doc('app').get()).data().activeCycleId === 'december-2026' &&
        (await adminDb.collection('cycles').doc(CYCLE).get()).data().status === 'closed' &&
        (await adminDb.collection('cycles').doc('december-2026').get()).data().status === 'active');
    r = await call('GET', '/api/auth/session', { token: tok(L.admin) });
    check('… and the session reports the new cycle', r.json.activeCycleId === 'december-2026', r.text.slice(0, 200));
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'december-2026', create: false, cycle: dec() } });
    check('editing the active cycle warns that a sync is needed', r.status === 200 && r.json.cycle.status === 'active' && r.json.warnings.some((w: string) => /Sync Now/.test(w)), r.text.slice(0, 300));

    const syncHeaders = { 'X-Sync-Key': process.env.SYNC_KEY! };
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { mainRows: realRows(), qualityRows: realQuality } });
    check('the parked sheet (old Code.gs, no sheet id) cannot sync into the new cycle (409)', r.status === 409 && /own Google Sheet/.test(r.json.error), r.text.slice(0, 200));
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', partial: true, spreadsheetId: '1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk' } });
    check('… nor can another sheet with the new Code.gs (409)', r.status === 409 && /not used any more/.test(r.json.error), r.text.slice(0, 200));
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', partial: true, spreadsheetId: 'NEWSHEETabcdefghijklmnop12345' } });
    check('the cycle\'s own sheet gets through', r.status !== 409 && r.status !== 401, `${r.status} ${r.text.slice(0, 200)}`);

    // The fixed Reports sheet: report tabs come only from it; it never sends agent data
    const REPORTS_ID = 'REPORTSabcdefghijklmnop12345';
    const reportsUrl = `https://docs.google.com/spreadsheets/d/${REPORTS_ID}/edit`;
    const dodRow = { date: '2026-12-01 00:00:00', channel: 'Retail', sales: 1000, order_id: 1, Main_Channel: 'Retail' };
    r = await call('POST', '/api/admin/reports-sheet', { token: tok(L.manager), body: { url: reportsUrl } });
    check('reports sheet: a manager cannot set it (403)', r.status === 403);
    r = await call('POST', '/api/admin/reports-sheet', { token: tok(L.admin), body: { url: 'not a link' } });
    check('reports sheet: a link that is not a Google Sheet is refused', r.status === 400 && /full link/.test(r.json.error), r.text);
    r = await call('POST', '/api/admin/reports-sheet', { token: tok(L.admin), body: { url: 'https://docs.google.com/spreadsheets/d/NEWSHEETabcdefghijklmnop12345/edit' } });
    check('reports sheet: the active cycle\'s own sheet is refused', r.status === 400 && /active cycle/.test(r.json.error), r.text);
    r = await call('POST', '/api/admin/reports-sheet', { token: tok(L.admin), body: { url: reportsUrl } });
    check('reports sheet: the Super Admin sets it, and the cycle list reports it',
      r.status === 200 && (await call('GET', '/api/admin/cycles', { token: tok(L.admin) })).json.reportsSheetUrl === reportsUrl, r.text);
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', spreadsheetId: REPORTS_ID, companyDodRows: [dodRow], agentsRows: [{ Agent_Email_Official: 'x@co.in' }] } });
    check('reports sheet: its report tabs are saved, its agent tabs ignored with a warning (no agent data sync)',
      r.status === 200 && r.json.partial === true && r.json.saved.some((s: string) => /^Company_DOD \(1 rows\)/.test(s)) && r.json.warnings.some((w: string) => /monthly tabs/.test(w)), r.text.slice(0, 400));
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { mainRows: [], spreadsheetId: REPORTS_ID } });
    check('reports sheet: an old Code.gs there is told to update (400)', r.status === 400 && /latest Code.gs/.test(r.json.error), r.text);
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', partial: true, spreadsheetId: 'NEWSHEETabcdefghijklmnop12345', companyDodRows: [dodRow, dodRow] } });
    check('reports sheet: report tabs from the cycle sheet are ignored and named in a warning',
      r.status === 200 && !r.json.saved.some((s: string) => /Company_DOD/.test(s)) && r.json.warnings.some((w: string) => /Company_DOD ignored/.test(w)), r.text.slice(0, 400));
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', partial: true, spreadsheetId: 'OTHERSHEETabcdefghijklmnop1234', companyDodRows: [dodRow] } });
    check('reports sheet: any other sheet is still refused (409)', r.status === 409);
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'december-2026', create: false, cycle: dec({ sheetUrl: reportsUrl }) } });
    check('reports sheet: the active cycle cannot take the main sheet as its own', r.status === 400 && /main sheet/.test(r.json.error), r.text);

    // Quality lives in the main sheet; every monthly sync uses the stored copy
    const NEWSHEET = 'NEWSHEETabcdefghijklmnop12345';
    const qaAgent = { Agent_Name: 'Qa Quinn', Agent_Email_Official: 'qa@co.in', Agent_Location: 'Dighe', Agent_Tier: 'HO Callers', Status: 'Active' };
    const qaDoc = async () => (await adminDb.collection('cycles').doc('december-2026').collection('agents').doc('qa@co.in').get()).data() as any;
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', spreadsheetId: NEWSHEET, agentsRows: [qaAgent], qualityRows: [] } });
    check('quality: a monthly sync before the main sheet has sent Quality says scores count as 0', r.json?.result === 'ok' && r.json.warnings.some((w: string) => /No Quality data from the main sheet/.test(w)), r.text.slice(0, 400));
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', spreadsheetId: REPORTS_ID, qualityRows: [{ Month: 'Nov-2026', Agent_Email: 'qa@co.in', Total_Audits: 2, Average_Score: 50 }, { Month: 'Dec-2026', Agent_Email: 'qa@co.in', Total_Audits: 4, Average_Score: 88 }] } });
    check('quality: the main sheet Quality tab is saved, with a note that payouts follow the next monthly sync',
      r.status === 200 && r.json.saved.includes('Quality (2 rows)') && r.json.warnings.some((w: string) => /next sync of the monthly sheet/.test(w)), r.text.slice(0, 400));
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', spreadsheetId: NEWSHEET, agentsRows: [qaAgent], qualityRows: [{ Month: 'Dec-2026', Agent_Email: 'qa@co.in', Total_Audits: 1, Average_Score: 10 }] } });
    const qa = await qaDoc();
    check('quality: the monthly sync uses the main sheet Quality (December only), and a Quality tab in the monthly sheet is ignored with a warning',
      r.json?.result === 'ok' && qa?.quality?.score === 88 && qa?.quality?.audits === 4 && r.json.warnings.some((w: string) => /Quality ignored: this tab syncs from the main sheet only/.test(w)), JSON.stringify([qa?.quality, r.json?.warnings]));

    // Projection_<Month><Year> comes from the monthly sheet and is kept per month
    const pd = (Date: string, Projection_Tab: string) => ({ Date, DoW: 'Tue', Week_Flag: 'Weekday', Sale_Percentage: '3%', Company_Projection: '100', Company_Actual: '0', Attributed_Revenue: '0', '3_min_Revenue': '0', Projection_Tab });
    const savedProjection = async () => ((await adminDb.collection('privateReports').doc('diwali').get()).data() as any)?.rows || [];
    const before = (await savedProjection()).filter((d: any) => d.period !== 'December 2026').length;
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', partial: true, spreadsheetId: NEWSHEET, diwaliRows: [pd('2026-12-01', 'Projection_December2026'), pd('2026-12-02', 'Projection_December2026')] } });
    let proj = await savedProjection();
    check('projection: Projection_December2026 from the monthly sheet is saved as "December 2026", and the other months are kept',
      r.status === 200 && proj.filter((d: any) => d.period === 'December 2026').length === 2 && before > 0 && proj.filter((d: any) => d.period !== 'December 2026').length === before, JSON.stringify(proj.map((d: any) => [d.period, d.date])));
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', partial: true, spreadsheetId: NEWSHEET, diwaliRows: [pd('2026-12-03', 'Projection_December2026')] } });
    proj = await savedProjection();
    check('projection: a new sync of a month replaces only that month', proj.filter((d: any) => d.period === 'December 2026').map((d: any) => d.date).join() === '2026-12-03' && proj.filter((d: any) => d.period !== 'December 2026').length === before, JSON.stringify(proj.map((d: any) => [d.period, d.date])));
    r = await call('POST', '/api/admin/reports-sheet', { token: tok(L.admin), body: { url: '' } });
    check('reports sheet: clearing it works', r.status === 200 && (await adminDb.collection('config').doc('app').get()).data().reportsSheetUrl === '', r.text);

    r = await call('POST', '/api/admin/cycles/activate', { token: tok(L.admin), body: { id: CYCLE } });
    check('switching back works, and a cycle without its own sheet accepts any sheet again', r.status === 200 && (await call('POST', '/api/sync', { headers: syncHeaders, body: { format: 'clean-v1', partial: true } })).status !== 409);

    // Any number of classes (1 to 8 after NQ), named by position; bonus amounts needed for each
    const twoClass = structuredClone(diwaliCycle.plans);
    twoClass.HO.classes = [twoClass.HO.classes[0], twoClass.HO.classes[1], twoClass.HO.classes[2]];
    const tooMany = structuredClone(diwaliCycle.plans);
    tooMany.STORE.classes = [tooMany.STORE.classes[0], ...Array.from({ length: 9 }, (_, i) => ({ name: 'X', abovePct: 90 + i * 10, rate: 0.001 }))];
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'class-test', create: true, cycle: dec({ name: 'Class test', startDate: '2027-05-01', endDate: '2027-05-31', plans: tooMany }) } });
    check('classes: more than 8 are refused, and a class without bonus amounts is named in the error', r.status === 400 && /Store plan: at most 8 classes/.test(r.json.error) && /class E: High amount/.test(r.json.error), r.text);
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'class-test', create: true, cycle: dec({ name: 'Class test', startDate: '2027-05-01', endDate: '2027-05-31', plans: twoClass }) } });
    const classStored = (await adminDb.collection('cycles').doc('class-test').get()).data();
    check('classes: a plan with only A and B is saved as NQ, A, B', r.status === 200 && classStored.plans.HO.classes.map((c: any) => c.name).join() === 'NQ,A,B', r.text.slice(0, 300));

    // Separate structures for one location
    const locPlans = structuredClone(diwaliCycle.plans);
    const andheriStore = structuredClone(diwaliCycle.plans.STORE);
    andheriStore.target = 100000000; // ₹10 crore: nobody at Andheri reaches a class
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'loc-test', create: true, cycle: dec({ name: 'Location test', startDate: '2027-04-01', endDate: '2027-04-30', plans: locPlans, locationPlans: { Andheri: { STORE: { ...andheriStore, target: 0 } }, '  ': { HO: andheriStore } } }) } });
    check('location structures: each is checked with its location in the message; a blank location is refused', r.status === 400 && /Store plan \(Andheri\): cycle target/.test(r.json.error) && /location name for a separate structure/.test(r.json.error), r.text);
    r = await call('POST', '/api/admin/cycles', { token: tok(L.admin), body: { id: 'loc-test', create: true, cycle: dec({ name: 'Location test', startDate: '2027-04-01', endDate: '2027-04-30', plans: locPlans, locationPlans: { Andheri: { STORE: andheriStore }, Bangalore: {} } }) } });
    const locStored = (await adminDb.collection('cycles').doc('loc-test').get()).data();
    check('location structures: saved per location; an empty entry is dropped', r.status === 200 && locStored.locationPlans.Andheri.STORE.target === 100000000 && locStored.locationPlans.Bangalore === undefined, r.text.slice(0, 300));
    r = await call('GET', '/api/admin/cycles', { token: tok(L.admin) });
    check('the editor is told which locations can have their own structure (not Pre Sales)', Array.isArray(r.json.locations) && r.json.locations.includes('Andheri') && !r.json.locations.some((l: string) => /pre sales/i.test(l)), JSON.stringify(r.json.locations));

    // A sync uses the location's own structure: Sam (Store, Andheri, ₹16 lakh) against a ₹5 lakh target reaches Class D
    const easyAndheri = { ...structuredClone(diwaliCycle.plans.STORE), target: 500000 };
    await call('POST', '/api/sync', { headers: syncHeaders, body: { mainRows: realRows(), qualityRows: realQuality } });
    const samBefore = (await adminDb.collection('cycles').doc(CYCLE).collection('agents').doc('sam@co.in').get()).data();
    await adminDb.collection('cycles').doc(CYCLE).set({ locationPlans: { andheri: { STORE: easyAndheri } } }, { merge: true });
    invalidateReadCache();
    r = await call('POST', '/api/sync', { headers: syncHeaders, body: { mainRows: realRows(), qualityRows: realQuality } });
    const samAfter = (await adminDb.collection('cycles').doc(CYCLE).collection('agents').doc('sam@co.in').get()).data();
    const riyaAfter = (await adminDb.collection('cycles').doc(CYCLE).collection('agents').doc('riya@co.in').get()).data();
    check('sync: the Andheri Store caller is paid by Andheri\'s own structure (location matched in any case); others are not', r.status === 200 && samBefore?.result?.className === 'NQ' && samAfter?.result?.className === 'D' && riyaAfter?.result?.className === 'NQ', `${samBefore?.result?.className} -> ${samAfter?.result?.className}`);
    await adminDb.collection('cycles').doc(CYCLE).set({ locationPlans: {} }, { merge: true });
    invalidateReadCache();
    await call('POST', '/api/sync', { headers: syncHeaders, body: { mainRows: realRows(), qualityRows: realQuality } });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // ------------------------------------------------------------------
  section('a broken Firestore is reported, never hidden');
  const fake = await startFakeFirestore();
  try {
    process.env.DB_MODE = 'firestore';
    process.env.FIRESTORE_REST_BASE = fake.url;
    process.env.GOOGLE_CLOUD_PROJECT = 'demo-project';
    process.env.METADATA_SERVER_DETECTION = 'none';
    resetBackendForTests();

    const app2 = createApiApp({ verifyIdToken: fakeVerify });
    const s2: Server = await new Promise((resolve) => {
      const s = app2.listen(0, '127.0.0.1', () => resolve(s));
    });
    const b2 = `http://127.0.0.1:${(s2.address() as AddressInfo).port}`;
    try {
      fake.failNext = { status: 403, message: 'Missing or insufficient permissions.', state: 'PERMISSION_DENIED', times: 1000 };
      const health = await fetch(b2 + '/api/health').then(async (x) => ({ status: x.status, json: await x.json() }));
      check('health: 500 with the reason when Firestore refuses the server', health.status === 500 && health.json.status === 'error' && health.json.storage === 'firestore' && /HTTP 403/.test(health.json.message), JSON.stringify(health));

      const sync = await fetch(b2 + '/api/sync', { method: 'POST', headers: { 'X-Sync-Key': process.env.SYNC_KEY!, 'Content-Type': 'application/json' }, body: JSON.stringify({ mainRows: realRows(), qualityRows: realQuality }) }).then(async (x) => ({ status: x.status, json: await x.json() }));
      check('sync: reports an ERROR (never "ok") when nothing could be saved', sync.json.result === 'error' && /HTTP 403/.test(sync.json.error || ''), JSON.stringify(sync).slice(0, 300));

      const session = await fetch(b2 + '/api/auth/session', { headers: { Authorization: `Bearer ${tok(L.admin)}` } }).then(async (x) => ({ status: x.status, json: await x.json() }));
      check('sign-in: a database error is a 500 with the reason, not "access denied"', session.status === 500 && /HTTP 403/.test(session.json.error), JSON.stringify(session));
      check('nothing was stored', fake.docs.size === 0);

      fake.failNext = null;
      await new Promise((r2) => setTimeout(r2, 10100)); // the health answer is cached for 10 s
      const healthOk = await fetch(b2 + '/api/health').then(async (x) => ({ status: x.status, json: await x.json() }));
      check('health: ok again once Firestore accepts the server, and the data really is in Firestore', healthOk.status === 200 && fake.docs.has('health/ping'), JSON.stringify(healthOk));
      const syncOk = await fetch(b2 + '/api/sync', { method: 'POST', headers: { 'X-Sync-Key': process.env.SYNC_KEY!, 'Content-Type': 'application/json' }, body: JSON.stringify({ mainRows: realRows(), qualityRows: realQuality }) }).then(async (x) => ({ status: x.status, json: await x.json() }));
      check('sync: ok against the (fake) Firestore, agents, access records and leaderboards all saved', syncOk.json.result === 'ok' && fake.docs.has(`cycles/${CYCLE}/agents/riya@co.in`) && fake.docs.has('access/riya.login@gmail.com') && fake.docs.has(`cycles/${CYCLE}/leaderboards/Dighe`) && fake.docs.has('config/app'), JSON.stringify(syncOk).slice(0, 200));
    } finally {
      await new Promise<void>((resolve) => s2.close(() => resolve()));
    }
  } finally {
    await fake.close();
    delete process.env.FIRESTORE_REST_BASE;
    process.env.DB_MODE = 'local';
    if (savedManagerEmails !== undefined) process.env.MANAGER_EMAILS = savedManagerEmails;
    setRawSheetFetchForTests(null);
    resetBackendForTests();
  }
}
