/**
 * Roster sandbox: the whole dashboard on this PC with a made-up team, for trying every roster screen as an
 * agent, a TL or a manager. Run: npm run sandbox, then open http://localhost:3100.
 *
 * Safe by construction: the data store and the roster database live in memory (DB_MODE=local and an in-memory
 * Postgres), the production database URL is blanked before anything loads, and sign-in is a picker of sandbox
 * people (no Google). Stopping the script throws everything away; starting it again starts fresh.
 */

// ---- 1. Isolation first, before any server module loads (.env.local is never allowed to fill these in)
process.env.DB_MODE = 'local';
process.env.DB_LOCAL_FILE = 'none';
process.env.DATABASE_URL = '';
process.env.DATABASE_URL_UNPOOLED = '';
process.env.SYNC_KEY = 'roster-sandbox-sync-key-0123456789';
process.env.TOTP_ENC_KEY = 'roster-sandbox-totp-key-0123456789abcdef';
process.env.SUPER_ADMIN_EMAILS = 'admin@sandbox.local';
const TRAINER = 'trainer@sandbox.local';
const VIEWER = 'viewer@sandbox.local';
process.env.COHORT_REPORT_VIEWERS = VIEWER;
process.env.MANAGER_EMAILS = 'manager@sandbox.local';
process.env.VAPID_PUBLIC_KEY = '';
process.env.VAPID_PRIVATE_KEY = '';
process.env.GEMINI_API_KEY = '';
process.env.DISABLE_HMR = 'true';

import path from 'path';

const PORT = Number(process.env.SANDBOX_PORT || 3100);
const DOMAIN = 'sandbox.local';

interface Person {
  name: string;
  login: string;
  official: string;
  tier: 'HO Callers' | 'Store Callers' | 'PreSales';
  location: string;
  tl: string; // TL login
  tlOfficial: string;
}

const TLS = [
  { name: 'Tara (TL, Store Andheri)', login: `tl.store@${DOMAIN}`, official: `tl.store@tsc.${DOMAIN}` },
  { name: 'Hari (TL, HO Dighe)', login: `tl.ho@${DOMAIN}`, official: `tl.ho@tsc.${DOMAIN}` },
  { name: 'Prem (TL, Pre Sales)', login: `tl.presales@${DOMAIN}`, official: `tl.presales@tsc.${DOMAIN}` },
  { name: 'Bela (TL, Store Bangalore)', login: `tl.bangalore@${DOMAIN}`, official: `tl.bangalore@tsc.${DOMAIN}` },
];

function person(first: string, tier: Person['tier'], location: string, tl: (typeof TLS)[number]): Person {
  const slug = first.toLowerCase();
  return { name: `${first} (${tier === 'PreSales' ? 'Pre Sales' : tier.split(' ')[0]})`, login: `${slug}@${DOMAIN}`, official: `${slug}@tsc.${DOMAIN}`, tier, location, tl: tl.login, tlOfficial: tl.official };
}

const AGENTS: Person[] = [
  person('Riya', 'Store Callers', 'Andheri', TLS[0]),
  person('Aman', 'Store Callers', 'Andheri', TLS[0]),
  person('Neha', 'Store Callers', 'Andheri', TLS[0]),
  person('Karan', 'Store Callers', 'Andheri', TLS[0]),
  person('Pooja', 'Store Callers', 'Andheri', TLS[0]),
  person('Ravi', 'HO Callers', 'Dighe', TLS[1]),
  person('Sara', 'HO Callers', 'Dighe', TLS[1]),
  person('Imran', 'HO Callers', 'Dighe', TLS[1]),
  person('Meera', 'HO Callers', 'Dighe', TLS[1]),
  person('Tina', 'PreSales', 'Dighe', TLS[2]),
  person('Vikram', 'PreSales', 'Dighe', TLS[2]),
  person('Kavya', 'Store Callers', 'Bangalore', TLS[3]),
];

async function main() {
  const { default: express } = await import('express');
  const { createServer } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  const { createApiApp } = await import('../server-routes');
  const { ensureSeedData } = await import('../server-import');
  const { adminDb } = await import('../server-firebase-admin');
  const { setRosterDbForTests } = await import('../server-roster-db');
  const { setRawSheetFetchForTests } = await import('../server-raw-data');
  const { decryptSecret, totpCode, totpStep, TOTP_STEP_SECONDS } = await import('../server-totp');
  const { createTestRosterDb } = await import('../tests/pglite');
  const { addDays, istDay, weekStart, dayOfWeek, ATTENDANCE_FROM } = await import('../src/shared/roster');
  const { defaultHOPlan, defaultSTOREPlan } = await import('../src/shared/plans');

  if (process.env.DATABASE_URL || process.env.DB_MODE !== 'local') throw new Error('Sandbox isolation failed: refusing to start.');

  const rosterDb = await createTestRosterDb();
  setRosterDbForTests(rosterDb);
  setRawSheetFetchForTests((async () => new Response('"Order ID","Order Value","Agent"\n', { status: 200, headers: { 'content-type': 'text/csv' } })) as typeof fetch);

  // Tokens from the sandbox sign-in: "sandbox:<email>:<name>"
  const api = createApiApp({
    verifyIdToken: async (token: string) => {
      const [kind, email, ...name] = token.split(':');
      if (kind !== 'sandbox' || !email) throw new Error('Not a sandbox token');
      return { email, name: name.join(':'), email_verified: true };
    },
  });

  const app = express();
  const everyone = [
    ...AGENTS.map((a) => ({ email: a.login, name: a.name, role: 'Agent', team: `Agents · ${a.location} · TL ${TLS.find((t) => t.login === a.tl)!.name.split(' ')[0]}` })),
    ...TLS.map((t) => ({ email: t.login, name: t.name, role: 'TL', team: 'Team leaders' })),
    { email: `manager@${DOMAIN}`, name: 'Maya (Manager)', role: 'Manager', team: 'Managers and admin' },
    { email: `admin@${DOMAIN}`, name: 'Ash (Super Admin)', role: 'Super Admin', team: 'Managers and admin' },
    { email: TRAINER, name: 'Tanvi (Trainer)', role: 'Trainer', team: 'Trainers' },
    { email: VIEWER, name: 'Vani (Report viewer)', role: 'Report viewer', team: 'Private Cohort report' },
  ];
  app.get('/sandbox/people', (_req, res) => res.json(everyone));
  // Every set-up agent's current 6-digit swap code (stands in for their phone)
  app.get('/sandbox/codes', async (_req, res) => {
    const rows = await rosterDb.query(`SELECT agent_email, secret_enc, confirmed_at IS NOT NULL AS confirmed FROM roster_totp ORDER BY agent_email`);
    const now = Date.now();
    const left = TOTP_STEP_SECONDS - (Math.floor(now / 1000) % TOTP_STEP_SECONDS);
    res.json(
      rows
        .map((r: any) => {
          const secret = decryptSecret(r.secret_enc, r.agent_email);
          const a = AGENTS.find((x) => x.official === r.agent_email);
          return secret ? { name: `${a?.name || r.agent_email}${r.confirmed ? '' : ' (setting up)'}`, code: totpCode(secret, totpStep(now)), secondsLeft: left } : null;
        })
        .filter(Boolean)
    );
  });
  app.use((req, res, next) => (req.url.startsWith('/api/') ? api(req, res, next) : next()));

  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    plugins: [react()],
    resolve: {
      alias: [
        { find: /^firebase\/auth$/, replacement: path.resolve('src/sandbox/fakeFirebaseAuth.ts') },
        { find: '@', replacement: path.resolve('.') },
      ],
    },
    server: { middlewareMode: true, hmr: false },
    appType: 'spa',
  });
  app.use(vite.middlewares);
  await new Promise<void>((resolve) => app.listen(PORT, '127.0.0.1', () => resolve()));

  // ---- 2. Seed: config, a pay cycle covering today, the team, staffed time, roster history
  const base = `http://127.0.0.1:${PORT}`;
  // Seeded actions carry the person's name, as a Google sign-in would
  const nameOf = (email: string) => everyone.find((p) => p.email === email)?.name || email;
  const tok = (email: string) => `sandbox:${email}:${nameOf(email)}`;
  const call = async (method: string, url: string, login: string | null, body?: any, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers };
    if (login) h.Authorization = `Bearer ${tok(login)}`;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await fetch(base + url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    if (!r.ok) console.warn(`[sandbox seed] ${method} ${url} -> ${r.status} ${text.slice(0, 160)}`);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  };

  const { appConfig } = await ensureSeedData();
  const seedCycle = (await adminDb.collection('cycles').doc(appConfig.activeCycleId).get()).data() || {};
  const today = istDay(Date.now());
  const cycleId = 'sandbox-pay-cycle';
  const cycleStart = ATTENDANCE_FROM; // 25 Nov
  const cycleEnd = addDays(today, 40);
  await adminDb.collection('cycles').doc(cycleId).set({ ...seedCycle, id: cycleId, name: 'Sandbox pay cycle', startDate: cycleStart, endDate: cycleEnd, status: 'active', sheetUrl: '' });
  await adminDb.collection('config').doc('app').set({ trainers: [TRAINER] }, { merge: true });

  // The private Cohort report: 70 made-up days up to yesterday, and this month's projection
  const report = await import('../server-cohort-report');
  const cohortRows: Parameters<typeof report.saveCohortRows>[0] = [];
  const companyRows: Parameters<typeof report.saveCompanyDod>[0] = [];
  for (let i = 70; i >= 1; i--) {
    const date = addDays(istDay(Date.now()), -i);
    const base = { month: date.slice(0, 7), date, label: date.slice(0, 7), day: Number(date.slice(8)) };
    ['01.1 Second Plus', '02. 10 Seconds Plus', '03. 3 Minute Plus', '04. 5 Minute Plus'].forEach((cohort, c) =>
      ['1. Shopify', '2. Another Number', '3. Marketplace', '4. POS'].forEach((category, k) => {
        const orders = 1 + ((i * 3 + c * 5 + k * 7) % 6);
        cohortRows.push({ ...base, category, cohort, orders, sales: orders * (18000 + c * 4000 - k * 1500) });
      })
    );
    companyRows.push({ date, orders: 200 + ((i * 17) % 60), sales: 5400000 + ((i * 31) % 40) * 50000, retail: 2400000, marketplace: 900000, website: 2100000 });
  }
  await report.saveCohortRows(cohortRows);
  await report.saveCohortV2Rows(cohortRows);
  await report.saveCompanyDod(companyRows);
  const month = istDay(Date.now()).slice(0, 7);
  await report.saveDiwali(
    Array.from({ length: 28 }, (_, i) => {
      const date = `${month}-${String(i + 1).padStart(2, '0')}`;
      const actual = date < istDay(Date.now()) ? 5000000 + ((i * 7) % 10) * 300000 : 0;
      const weekend = [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay());
      return { period: 'This month', date, dow: new Date(date + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }), weekFlag: weekend ? 'Weekend' : 'Weekday', salePct: weekend ? 0.25 : null, projection: 6200000, actual, attributed: Math.round(actual * (0.2 + (i % 5) / 50)), threeMin: Math.round(actual * (0.1 + (i % 4) / 50)) };
    })
  );
  // Optional holidays listed by the Super Admin (agents may ask for 4 a year, on these days only)
  await adminDb.collection('config').doc('app').set({
    optionalHolidays: [
      { date: addDays(today, 6), name: 'Sandbox Festival' },
      { date: addDays(today, 14), name: 'Christmas Eve (sandbox)' },
      { date: addDays(today, 22), name: 'Year End (sandbox)' },
      { date: '2027-01-14', name: 'Makar Sankranti' },
      { date: '2027-03-04', name: 'Holi' },
    ].sort((a, b) => a.date.localeCompare(b.date)),
  }, { merge: true });
  // The login time limit would sign testers out after 30 minutes: off in the sandbox
  await adminDb.collection('config').doc('app').set({ activeCycleId: cycleId, roster: { enabled: true, pilotTeams: [] }, testMode: false, loginTracker: { enabled: false, amWindowMinutes: 30, pmWindowMinutes: 30, timezone: 'Asia/Kolkata' } }, { merge: true });

  // Staffed time from 25 Nov to yesterday; a past weekly off each week; a few half days, absences and no-logins
  const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const pastWo = new Map<string, string[]>();
  const breaksRows: any[] = [];
  const dialerRows: any[] = [];
  const ordersRows: any[] = [];
  const visitsRows: any[] = [];
  // Share of the monthly target each agent has sold so far, so the class meter shows every stage:
  // none, below the first class, in each class, and past the top one
  const SALES_TARGET: Record<string, number> = { 'HO Callers': defaultHOPlan.target, 'Store Callers': defaultSTOREPlan.target };
  const TARGET_SHARE = [0.45, 0.93, 1.02, 0, 1.12, 0.97, 1.3, 0.6, 0.2];
  AGENTS.forEach((a, i) => {
    const wos: string[] = [];
    for (let d = cycleStart; d < today; d = addDays(d, 1)) {
      if (dayOfWeek(d) === i % 5 && d >= cycleStart) {
        wos.push(d);
        continue;
      }
      const roll = hash(a.official + d) % 20;
      if (roll === 0) continue; // no login at all: UPL
      const staffed = roll === 1 ? 7200 : roll <= 3 ? 19800 : 30600 + (roll % 5) * 600;
      breaksRows.push({ Date: d, Agent_ID: a.official, Agent_Location: a.location, Day_Type: staffed >= 30600 ? 'Full Day' : 'Half Day', Bio_or_Misc: 600, First_Break: 900, Lunch_Break: 1800, Last_Break: 900, Total_Break: 4200, After_Call_Work: 600, Idle_Time: 1200, Staffed_Duration: staffed, 'Idle_Time_+_After_Call_Work': 1800 });
      if (a.tier !== 'PreSales') dialerRows.push({ Date: `${d} 00:00:00`, Agent_ID: a.official, Agent_Location: a.location, Day_Type: 1, Total_Outbound_Calls: 120, Total_Connected_Calls: 70, Total_Unique_Connected_Calls: 60 + (roll % 10), Total_Talk_Time_sec: 9000 + roll * 100 });
      if (a.tier !== 'PreSales' && TARGET_SHARE[i]) {
        const value = Math.round((SALES_TARGET[a.tier] * TARGET_SHARE[i] * (0.6 + (roll % 9) / 10)) / 25 / 2);
        for (const k of [1, 2]) ordersRows.push({ 'Order ID': `SBX-${i}-${d}-${k}`, 'Order Value': value, Date: d, Credit_Date: d, 'Order Time': `${d} 1${k}:30:00`, Agent: a.official, Category: ['Shopify', 'Alternate Number', 'Marketplace', 'POS OC'][(roll + k) % 4] });
        if (roll % 4 === 0) visitsRows.push({ 'Visit Date Time': `${d} 16:00:00`, Phone: `90000${i}${d.slice(5, 7)}${d.slice(8)}`, Agent_Email: a.official, 'Talk_Time_(s)': 240, source: 'Sandbox' });
      }
    }
    pastWo.set(a.official, wos);
  });
  const sync = await call('POST', '/api/sync', null, {
    format: 'clean-v1',
    agentsRows: AGENTS.map((a) => ({ Agent_Name: a.name, Agent_Email_Official: a.official, Agent_Email_Personal: a.login, Agent_Location: a.location, Agent_Tier: a.tier, TL_Official_Email: a.tlOfficial, TL_Personal_Email: a.tl, Status: 'Active' })),
    ordersRows,
    visitsRows,
    dialerRows,
    preSalesRows: AGENTS.filter((a) => a.tier === 'PreSales').map((a) => ({ Date: addDays(today, -1), Agent_ID: a.official, Calls: 80, 'TT_Per_Call_(sec)': 110 })),
    qualityRows: AGENTS.flatMap((a) => ['Nov-2026', 'Dec-2026'].map((Month) => ({ Month, Agent_Email: a.official, Total_Audits: 4, Average_Score: 88 }))),
    breaksRows,
    // One TL ahead of the pace, one behind
    targetsRows: TLS.slice(0, 2).map((t, i) => ({ Manager_Email: t.official, Total_Target: 60000000, Total_Sales: i ? 18000000 : 39700000 })),
  }, { 'X-Sync-Key': process.env.SYNC_KEY! });
  console.log(`[sandbox] sync: ${sync?.result} (${sync?.agents} agents)`);

  // Past weekly offs (as TL corrections), so the calendars show history
  let n = 0;
  const rid = () => `sandbox-${String(++n).padStart(6, '0')}`;
  for (const a of AGENTS) {
    for (const d of pastWo.get(a.official) || []) {
      await call('POST', '/api/roster/entries', a.tl, { agentEmail: a.official, day: d, kind: 'WO', requestId: rid(), reason: 'Sandbox history' });
    }
  }

  // Next week: colleagues of Riya take Mon, Tue and Wed (the Store team's limit is 1 a day), Pooja asks for leave
  const nextMon = addDays(weekStart(today), 7);
  const store = AGENTS.filter((a) => a.tier === 'Store Callers');
  await call('POST', '/api/roster/entries', store[1].login, { day: nextMon, kind: 'WO', requestId: rid() });
  await call('POST', '/api/roster/entries', store[2].login, { day: addDays(nextMon, 1), kind: 'WO', requestId: rid() });
  await call('POST', '/api/roster/entries', store[3].login, { day: addDays(nextMon, 2), kind: 'WO', requestId: rid() });
  await call('POST', '/api/roster/entries', store[4].login, { day: addDays(nextMon, 8), kind: 'PL', requestId: rid(), reason: 'Family function' });
  // HO: Ravi and Sara book next week too
  const ho = AGENTS.filter((a) => a.tier === 'HO Callers');
  await call('POST', '/api/roster/entries', ho[0].login, { day: addDays(nextMon, 3), kind: 'WO', requestId: rid() });
  await call('POST', '/api/roster/entries', ho[1].login, { day: addDays(nextMon, 4), kind: 'WO', requestId: rid() });

  // Allowances: Karan has used all 13 weekly offs of 25 Nov - 24 Feb, Pooja all 4 planned leave days of 25 Nov -
  // 24 Jan (their TL added the extra days, which the TL may do beyond the limit)
  const karan = store[3];
  const pooja = store[4];
  const counted = async (email: string, kind: string, from: string, to: string) =>
    ((await rosterDb.query(`SELECT count(*)::int AS n FROM roster_entry WHERE agent_email = $1 AND kind = $2 AND status IN ('pending','approved') AND day BETWEEN $3::date AND $4::date`, [email, kind, from, to])) as any[])[0].n as number;
  for (let d = addDays(today, 3); (await counted(karan.official, 'WO', '2026-11-25', '2027-02-24')) < 13 && d <= addDays(today, 29); d = addDays(d, 1)) {
    // weekends first (no team limit on them), then any day with room
    if (dayOfWeek(d) >= 5 || (await counted(karan.official, 'WO', '2026-11-25', '2027-02-24')) >= 9) await call('POST', '/api/roster/entries', karan.tl, { agentEmail: karan.official, day: d, kind: 'WO', requestId: rid(), override: true, reason: 'Sandbox: allowance used up' });
  }
  for (let d = addDays(today, 20); (await counted(pooja.official, 'PL', '2026-11-25', '2027-01-24')) < 4 && d <= '2027-01-24'; d = addDays(d, 1)) {
    await call('POST', '/api/roster/entries', pooja.tl, { agentEmail: pooja.official, day: d, kind: 'PL', requestId: rid() });
  }

  // Shift times for Store and Pre Sales, tomorrow for two weeks (the TLs set them)
  const times = ['09:30', '10:00', '10:30', '11:00', '11:30', '12:00'];
  for (const tl of [TLS[0], TLS[2]]) {
    const team = AGENTS.filter((a) => a.tl === tl.login);
    const items: any[] = [];
    team.forEach((a, i) => {
      for (let k = 1; k <= 14; k++) items.push({ agentEmail: a.official, day: addDays(today, k), start: times[(i + k) % times.length] });
    });
    await call('PUT', '/api/roster/shifts', tl.login, { items });
  }

  // Swap codes: everyone but Riya and Ravi has set up Google Authenticator (they can try the setup themselves)
  for (const a of AGENTS.filter((x) => x.login !== store[0].login && x.login !== ho[0].login)) {
    const setup = await call('POST', '/api/roster/totp/setup', a.login, {});
    if (setup?.secret) await call('POST', '/api/roster/totp/confirm', a.login, { code: totpCode(setup.secret, totpStep(Date.now())) });
  }

  // Trainings: three PKTs from Tanvi (trainer). "Mattress basics" is open for HO and Store, with a few results in;
  // "Pillow range" is for Pre Sales only; "Recliners" opens in 3 days. Riya has not taken any yet.
  const header = 'Question_Number,Question,Question_Type,MCQ_O1,MCQ_O2,MCQ_O3,MCQ_O4,MCQ_Ans,PG_ANS_Keywords,Passing_Marks';
  const mattress = [
    header,
    '1,Which layer of a SmartGRID mattress adapts to the body?,MCQ,SmartGRID layer,Coir,Spring coil,Foam sheet,1,,4',
    '2,How many nights is the trial period?,MCQ,30,60,100,365,3,,',
    '3,Which mattress is best for a customer with back pain?,MCQ,Smart Ortho,Smart Lite,Smart Luxe,Kids mattress,Smart Ortho,,',
    '4,What is the warranty on the Smart Ortho mattress?,MCQ,1 year,5 years,10 years,Lifetime,3,,',
    '5,"Explain SmartGRID to a customer, in two or three lines.",Paragraph,,,,,,"grid, pressure, support",',
    '6,"A customer says their mattress is too soft. What do you offer, and why?",Paragraph,,,,,,"trial, exchange",',
  ].join('\n');
  const pillow = [header, '1,Which pillow suits side sleepers?,MCQ,Smart Pillow,Cloud Pillow,Kids Pillow,Neck Pillow,1,,1', '2,Can the pillow height be adjusted?,MCQ,Yes,No,Only in size L,Only for kids,1,,'].join('\n');
  const recliner = [header, '1,How many reclining positions does the Smart Recliner have?,MCQ,2,3,Unlimited,1,3,,1', '2,Name two features of the Smart Recliner.,Paragraph,,,,,,"recline, motor",'].join('\n');
  const up = async (topic: string, csv: string, types: string[], from: string, to: string, durationMin: number) =>
    (await call('POST', '/api/trainings/pkts', TRAINER, { topic, pktDate: from, dueDate: to, durationMin, audience: { types, locations: [] }, csv }))?.pkt?.id;
  const mattressId = await up('Mattress basics', mattress, ['HO', 'STORE'], today, addDays(today, 5), 10);
  await up('Pillow range', pillow, ['PRE_SALES'], today, addDays(today, 3), 5);
  await up('Recliners', recliner, ['HO', 'STORE'], addDays(today, 3), addDays(today, 10), 5);
  if (mattressId) {
    const take = async (who: Person, answers: Record<string, string>, reason: string) => {
      await call('POST', `/api/trainings/${mattressId}/start`, who.login, {});
      await call('POST', `/api/trainings/${mattressId}/submit`, who.login, { answers, reason });
    };
    await take(store[1], { 1: '1', 2: '3', 3: '1', 4: '3', 5: 'The grid spreads pressure and gives support', 6: 'Offer the 100 night trial or an exchange' }, 'submitted'); // Aman 6/6
    await take(store[2], { 1: '2', 2: '3', 3: '1', 4: '1', 5: 'It is soft' }, 'submitted'); // Neha 2/6
    await take(ho[0], { 1: '1', 2: '3' }, 'left_page'); // Ravi left the page
  }

  console.log(`\n  Roster sandbox ready: http://localhost:${PORT}\n  Sign in with the picker (start with "Riya (Store)"). Ctrl+C stops it and forgets everything.\n`);
}

main().catch((err) => {
  console.error('[sandbox] failed to start:', err);
  process.exit(1);
});
