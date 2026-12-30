import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { adminDb, requestContext, verifyFirebaseIdToken } from './server-firebase-admin';
import { loadEnv } from './server-env';
import {
  clearTestData,
  ensureSeedData,
  invalidateReadCache,
  loadAgents,
  processImport,
  processCleanSheetImport,
  processReportTabs,
  rebuildLeaderboards,
} from './server-import';
import { isCleanSheetPayload } from './server-clean-sheet';
import { loadTeamOps } from './server-team-ops';
import { canSeeCohortReport, cohortReportStatus, loadCohortRows, loadCohortV2Rows, loadCompanyDod, loadDiwali, loadMainQuality } from './server-cohort-report';
import { TeamSummaryResponse } from './src/shared/teamOps';
import { buildReadiness } from './server-readiness';
import { normalizeEmail } from './src/shared/incentive';
import { AGENT_TAB_KEYS, REPORT_TAB_KEYS, checkCycle, overlappingCycles, sheetIdOf } from './src/shared/cycleRules';
import { isAgentOfTl } from './server-scope';
import { registerRosterRoutes } from './server-roster';
import { pktReminderTick, registerTrainingRoutes } from './server-trainings';
import { getRosterDb } from './server-roster-db';
import { broadcastPush } from './server-push';
import { buildTeamRevenue } from './src/shared/revenue';
import { overviewTier } from './src/shared/businessOverview';
import { loadBusinessOverview } from './server-business-overview';
import { getPreSalesPlan, paysIncentive } from './src/shared/plans';
import { compareByRevenue, isTestAgentIdentifier, rankRevenueRows } from './src/shared/leaderboard';
import { AgentLeaderboardRow, AgentRecord, AppConfig, Cycle, LeaderboardRecord } from './src/shared/types';
import {
  syncRawSheetData,
  getOrLoadRawRecords,
  invalidateRawCache,
  DEFAULT_RAW_SHEET_URL,
} from './server-raw-data';
import {
  checkAgentAllowance,
  recordAgentHeartbeat,
  resetAgentLoginUsage,
  getTodayLoginActivities,
  getWindowInfo,
  DEFAULT_LOGIN_TRACKER_CONFIG,
} from './server-login-tracker';

/**
 * The whole HTTP API, in one place. server.ts (published app) and vite-api-plugin.ts (development
 * server) both mount this same app, so the two can never drift apart again.
 */

export type Role = 'superAdmin' | 'manager' | 'tl' | 'agent';

export type TokenVerifier = (
  token: string
) => Promise<{ email?: string; email_verified?: boolean; name?: string }>;

export interface ApiOptions {
  /** Checks a Firebase ID token. Defaults to Firebase Admin. Automated tests pass a fake one. */
  verifyIdToken?: TokenVerifier;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Identity {
  role: Role;
  /** access/{email}: only for TL and agent accounts */
  access?: { role: 'tl' | 'agent'; officialEmail?: string; name?: string; location?: string; isTest?: boolean };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function includesEmail(list: string[] | undefined, email: string): boolean {
  return (list || []).map(normalizeEmail).includes(email);
}

function sameSecret(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Same short read cache as ensureSeedData/loadAgents (server-import.ts), dropped by clearRouteCache()
const ROUTE_CACHE_TTL_MS = 120000;
const excludedCache = new Map<string, { at: number; value: Set<string> }>();
const accessCache = new Map<string, { at: number; value: any }>();

function clearRouteCache(): void {
  excludedCache.clear();
  accessCache.clear();
}

/**
 * Agents of the cycle that ended just before the active one, for the first 14 days of a new cycle: the roster
 * does not depend on the incentive cycle, so people whose data has not reached the new cycle yet keep their roster.
 */
async function loadCarryOverAgents(appConfig: AppConfig, todayIst: string): Promise<AgentRecord[]> {
  try {
    const cycles = await adminDb.collection('cycles').get();
    let active: any = null;
    const others: { id: string; endDate: string }[] = [];
    cycles.forEach((d: any) => {
      const c = d.data() || {};
      if (d.id === appConfig.activeCycleId) active = c;
      else if (c.endDate) others.push({ id: d.id, endDate: String(c.endDate).slice(0, 10) });
    });
    const start = active?.startDate ? String(active.startDate).slice(0, 10) : '';
    if (!start || todayIst < start) return [];
    // Once this cycle's own Agents tab has synced, everyone in it has a record: borrowing would bring back people
    // who were taken off the sheet
    if (active?.agentsTabSyncedAt) return [];
    const days = (Date.parse(todayIst) - Date.parse(start)) / 86400000;
    if (days > 14) return [];
    const prev = others.filter((o) => o.endDate < start).sort((a, b) => (a.endDate < b.endDate ? 1 : -1))[0];
    if (!prev) return [];
    const excluded = await getExcludedEmails(prev.id);
    return (await loadAgents(prev.id)).filter((a) => !excluded.has(normalizeEmail(a.officialEmail)));
  } catch {
    return [];
  }
}

async function getExcludedEmails(cycleId: string): Promise<Set<string>> {
  const hit = excludedCache.get(cycleId);
  if (hit && Date.now() - hit.at < ROUTE_CACHE_TTL_MS) return new Set(hit.value);
  const value = await loadExcludedEmails(cycleId);
  excludedCache.set(cycleId, { at: Date.now(), value: new Set(value) });
  return value;
}

async function loadExcludedEmails(cycleId: string): Promise<Set<string>> {
  const excludesSet = new Set<string>();
  try {
    const snap = await adminDb.collection('cycles').doc(cycleId).collection('data').doc('excludedAgents').get();
    if (snap.exists) {
      const list = snap.data()?.list || [];
      for (const item of list) {
        if (item.active && item.agentEmail) {
          excludesSet.add(normalizeEmail(item.agentEmail));
        }
      }
    }
  } catch (e) {
    console.warn('Failed to load excluded agents:', e);
  }
  return excludesSet;
}

function cleanEmailList(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new HttpError(400, `${field} must be a list of email addresses`);
  const out: string[] = [];
  for (const item of value) {
    const email = normalizeEmail(item);
    if (!email) continue;
    if (!EMAIL_RE.test(email)) throw new HttpError(400, `"${item}" is not a valid email address`);
    if (!out.includes(email)) out.push(email);
  }
  return out;
}

/** The parts of config/app that any signed-in user may know. The email lists are never included. */
function publicConfig(appConfig: AppConfig) {
  return {
    activeCycleId: appConfig.activeCycleId,
    testMode: Boolean(appConfig.testMode),
  };
}

export function createApiApp(options: ApiOptions = {}): express.Express {
  loadEnv();
  const api = express();
  api.disable('x-powered-by');

  const verify: TokenVerifier = options.verifyIdToken ?? ((t) => verifyFirebaseIdToken(t));

  // Timing: every API answer says how long the server took (a Server-Timing header, visible in the browser's
  // Network tab), and a slow one is logged (without its query string, which can hold an email) so it shows up in
  // the host's logs. SLOW_API_MS changes the threshold (default 1500 ms).
  const slowMs = Number(process.env.SLOW_API_MS) > 0 ? Number(process.env.SLOW_API_MS) : 1500;
  api.use('/api', (req, res, next) => {
    const started = process.hrtime.bigint();
    const elapsedMs = () => Number(process.hrtime.bigint() - started) / 1e6;
    const writeHead = res.writeHead.bind(res) as (...args: any[]) => Response;
    (res as any).writeHead = (...args: any[]) => {
      if (!res.headersSent) res.setHeader('Server-Timing', `app;dur=${Math.round(elapsedMs())}`);
      return writeHead(...args);
    };
    res.on('finish', () => {
      const ms = elapsedMs();
      if (ms >= slowMs) console.warn(`[slow] ${req.method} ${req.originalUrl.split('?')[0]} took ${Math.round(ms)} ms (status ${res.statusCode})`);
    });
    next();
  });

  // JSON bodies (a sync sends the whole sheet), and never cache API answers
  api.use('/api', express.json({ limit: '50mb' }));
  // Requests that write config, agents or access: drop the read cache once they are done (and before,
  // so they work on fresh data). Heartbeats only write login activity, which is not cached.
  api.use(['/api/sync', '/api/import', '/api/clear-test', '/api/admin'], (req, res, next) => {
    if (req.method === 'GET') return next();
    const clear = () => {
      invalidateReadCache();
      invalidateRawCache();
      clearRouteCache();
    };
    clear();
    res.on('finish', clear);
    next();
  });

  api.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    if (token) {
      requestContext.run({ idToken: token }, () => next());
    } else {
      next();
    }
  });

  const route =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      fn(req, res).catch(next);
    };

  // ------------------------------------------------------------------ helpers

  /** Checks the Firebase ID token and returns the verified login email. */
  async function authenticate(req: Request): Promise<{ email: string; name: string }> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new HttpError(401, 'Unauthorized: Missing or invalid Authorization header');
    }
    let decoded;
    try {
      decoded = await verify(header.slice('Bearer '.length).trim());
    } catch (err: any) {
      throw new HttpError(401, `Invalid ID token: ${err?.message || 'could not be verified'}`);
    }
    const email = normalizeEmail(decoded.email);
    if (!email) throw new HttpError(403, 'Forbidden: No email associated with token');
    // Same condition as the Firestore security rules
    if (decoded.email_verified !== true) throw new HttpError(403, 'Forbidden: The email address is not verified');
    return { email, name: decoded.name || email };
  }

  async function identify(email: string, appConfig: AppConfig): Promise<Identity | null> {
    const normalized = normalizeEmail(email);
    if (includesEmail(appConfig.superAdmins, email)) return { role: 'superAdmin' };
    if (includesEmail(appConfig.managers, email)) return { role: 'manager' };
    try {
      const hit = accessCache.get(normalized);
      let data: any;
      if (hit && Date.now() - hit.at < ROUTE_CACHE_TTL_MS) {
        data = hit.value;
      } else {
        const snap = await adminDb.collection('access').doc(normalized).get();
        data = snap.exists ? snap.data() : null;
        accessCache.set(normalized, { at: Date.now(), value: data });
      }
      if (data?.role === 'tl' || data?.role === 'agent') return { role: data.role, access: { ...data } };
    } catch (_err) {
      // Access document lookup failed (e.g. unseeded, network or quota); fall through to the agent list
    }
    // No access record (never written, or the read failed): the agent list carries the same login email
    try {
      const agent = (await loadAgents(appConfig.activeCycleId)).find((x) => normalizeEmail(x.personalEmail) === normalized);
      if (agent && agent.officialEmail) {
        return { role: 'agent', access: { role: 'agent', officialEmail: agent.officialEmail, name: agent.name, location: agent.location } };
      }
    } catch (_err) {
      // agent list unavailable too
    }
    return null;
  }

  async function requireSuperAdmin(req: Request) {
    const user = await authenticate(req);
    const { appConfig, cycle } = await ensureSeedData();
    if (!includesEmail(appConfig.superAdmins, user.email)) {
      throw new HttpError(403, 'Forbidden: User is not a Super Admin');
    }
    return { user, appConfig, cycle };
  }

  // ------------------------------------------------------------------ health

  // A real write + read of health/ping through the same path the sync uses. The answer is kept for
  // 10 seconds so this public URL cannot be used to burn the daily Firestore quota.
  let healthCache: { at: number; status: number; body: any } | null = null;

  api.get(
    '/api/health',
    route(async (_req, res) => {
      const now = Date.now();
      if (healthCache && now - healthCache.at < 10000) {
        return res.status(healthCache.status).json(healthCache.body);
      }
      let status = 200;
      let body: any;
      try {
        await adminDb.healthCheck();
        body = { status: 'ok', storage: adminDb.kind };
      } catch (err: any) {
        console.error('Health check error:', err);
        status = 500;
        body = { status: 'error', storage: adminDb.kind, message: err?.message || String(err) };
      }
      healthCache = { at: now, status, body };
      return res.status(status).json(body);
    })
  );

  // ------------------------------------------------------------------ sync (Apps Script)

  /**
   * After a successful data sync, tell everyone who has notifications on that the latest data is in.
   * Not sent for failed syncs, test imports or report-tab-only syncs. The same tag replaces an older
   * "data updated" notice on the device, so a phone never piles them up. Never fails the sync.
   */
  const announceDataUpdated = async (result: { result?: string; lastDataDate?: string } | null | undefined, source: string): Promise<void> => {
    if (source === 'test' || result?.result !== 'ok') return;
    try {
      const db = getRosterDb();
      if (!db) return;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(result?.lastDataDate || ''));
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const upTo = m ? `${Number(m[3])} ${months[Number(m[2]) - 1]}` : String(result?.lastDataDate || '');
      await broadcastPush(db, { title: 'Dashboard updated', body: upTo ? `The latest data is in, up to ${upTo}.` : 'The latest data is in.', kind: 'data-updated', url: '/' });
    } catch (err: any) {
      console.error('[push] data-updated notice failed:', err?.message || err);
    }
  };

  api.post(
    ['/api/sync', '/api/sync/apps-script'],
    route(async (req, res) => {
      try {
        const { appConfig, cycle: activeCycle } = await ensureSeedData();
        // Only the configured keys. No built-in fallbacks: a key that is written in the code is no secret.
        const validKeys = [process.env.SYNC_KEY, (appConfig as any)?.syncKey].filter(
          (k): k is string => typeof k === 'string' && k.length > 0
        );
        if (validKeys.length === 0) {
          throw new HttpError(503, 'Sync is not configured: set SYNC_KEY on the server.');
        }

        // Header only: a key in the URL ends up in access logs
        const given = req.headers['x-sync-key'];
        const isAuthorized = typeof given === 'string' && given.length > 0 && validKeys.some((k) => sameSecret(given, k));
        if (!isAuthorized) {
          throw new HttpError(401, 'Unauthorized: Invalid or missing X-Sync-Key header.');
        }
        const sent = typeof req.body?.spreadsheetId === 'string' ? req.body.spreadsheetId : '';
        const reportKeys = Object.keys(REPORT_TAB_KEYS) as Array<keyof typeof REPORT_TAB_KEYS>;

        // The fixed main sheet (same every cycle; reportsSheetUrl): its report tabs, Quality and any projection
        // tab are saved. Monthly tabs in it are ignored, so it can never overwrite a cycle's incentive data.
        // Quality is stored and used by the next monthly sync.
        const reportsSheet = sheetIdOf(appConfig.reportsSheetUrl);
        if (reportsSheet && sent === reportsSheet) {
          if (req.body?.format !== 'clean-v1') {
            throw new HttpError(400, 'The main sheet needs the latest Code.gs: paste it into that sheet\'s script editor.');
          }
          const only: Record<string, any> = { format: 'clean-v1', partial: true };
          for (const k of [...reportKeys, 'diwaliRows', 'qualityRows']) if (Array.isArray(req.body[k])) only[k] = req.body[k];
          const out = await processReportTabs(only);
          if (AGENT_TAB_KEYS.some((k) => k !== 'qualityRows' && Array.isArray(req.body[k]) && req.body[k].length > 0)) {
            out.warnings.push('This is the main sheet: its monthly tabs (Agents, Orders and the rest) were ignored. Agent data syncs from the active cycle\'s own monthly sheet.');
          }
          if (only.qualityRows) out.warnings.push('Quality saved: payouts use it from the next sync of the monthly sheet.');
          if (out.saved.length === 0) out.warnings.push('No main-sheet tab was found.');
          return res.json(out);
        }

        // A cycle with its own Google Sheet takes syncs from that sheet only, so a parked sheet's daily
        // trigger cannot overwrite the new cycle.
        const expectedSheet = sheetIdOf(activeCycle.sheetUrl);
        if (expectedSheet) {
          if (sent !== expectedSheet) {
            throw new HttpError(
              409,
              sent
                ? `Sync refused: this sheet is not used any more. The active cycle "${activeCycle.name}" syncs from its own Google Sheet.`
                : `Sync refused: the active cycle "${activeCycle.name}" syncs from its own Google Sheet. Paste the latest Code.gs into that sheet's script editor and sync from there.`
            );
          }
        }
        // With a main sheet set, its tabs in a monthly sheet are left out: a monthly sheet holds one period, and
        // saving them would replace the whole history kept from the main sheet. Quality comes from the main sheet's
        // stored copy (every month; the cycle's months are picked out when the data is built). The projection
        // is kept per month, so a monthly sheet may send its own.
        const ignoredReports: string[] = [];
        const qualityNotes: string[] = [];
        if (reportsSheet && req.body?.format === 'clean-v1') {
          for (const k of reportKeys) {
            if (req.body[k] !== undefined) {
              ignoredReports.push(REPORT_TAB_KEYS[k]);
              delete req.body[k];
            }
          }
          if (Array.isArray(req.body.qualityRows) && req.body.qualityRows.length > 0) ignoredReports.push('Quality');
          if (req.body.partial === true) {
            delete req.body.qualityRows;
          } else {
            const mainQuality = await loadMainQuality();
            req.body.qualityRows = mainQuality.rows;
            if (mainQuality.rows.length === 0) qualityNotes.push('No Quality data from the main sheet yet: quality scores count as 0 until the main sheet syncs.');
          }
        }
        const ignoredNote = ignoredReports.length
          ? `${ignoredReports.join(', ')} ignored: ${ignoredReports.length > 1 ? 'these tabs sync' : 'this tab syncs'} from the main sheet only.`
          : '';
        if (isCleanSheetPayload(req.body)) {
          const done = await processCleanSheetImport('apps-script', req.body);
          if (ignoredNote) done.warnings.push(ignoredNote);
          done.warnings.push(...qualityNotes);
          await announceDataUpdated(done, 'apps-script');
          return res.json(done);
        }
        // "Sync selected sheets" without the incentive data: only the report tabs that were sent are saved
        if (req.body?.format === 'clean-v1' && req.body?.partial === true) {
          const out = await processReportTabs(req.body);
          if (ignoredNote) out.warnings.push(ignoredNote);
          return res.json(out);
        }
        const { mainRows, qualityRows, revenueRows, leaderMappingRows, excludedAgentsRows, rawVisitRows, rawRevenueTabRows } = req.body || {};
        const result = await processImport('apps-script', mainRows || [], qualityRows || [], {
          revenueRows: revenueRows || [],
          leaderMappingRows: leaderMappingRows || [],
          excludedAgentsRows: excludedAgentsRows || [],
          rawVisitRows: rawVisitRows || [],
          rawRevenueTabRows: rawRevenueTabRows || [],
        });
        await announceDataUpdated(result, 'apps-script');
        return res.json(result);
      } catch (err: any) {
        if (err instanceof HttpError) throw err;
        return res.json({ result: 'error', error: err?.message || String(err) });
      }
    })
  );

  // ------------------------------------------------------------------ private: Talk Time Cohort report

  /** Only for COHORT_REPORT_VIEWERS (anirban@thesleepcompany.in): not Managers, not the Super Admin. */
  api.get(
    '/api/cohort-report',
    route(async (req, res) => {
      const user = await authenticate(req);
      if (!canSeeCohortReport(user.email)) throw new HttpError(403, 'This report is private.');
      res.set('Cache-Control', 'private, no-store');
      const [cohort, company, diwali] = await Promise.all([loadCohortRows(), loadCompanyDod(), loadDiwali()]);
      return res.json({ ...cohort, company, diwali });
    })
  );

  /** The April onwards attribution version of the cohort report (Anirban_Cohort_Reportv2). Loaded when its button is pressed. */
  api.get(
    '/api/cohort-report-v2',
    route(async (req, res) => {
      const user = await authenticate(req);
      if (!canSeeCohortReport(user.email)) throw new HttpError(403, 'This report is private.');
      res.set('Cache-Control', 'private, no-store');
      return res.json(await loadCohortV2Rows());
    })
  );

  // ------------------------------------------------------------------ Overall Team Summary and Targets

  /**
   * Productivity (Dialer days from the agent records), Breaks and Targets for the staff page.
   * A TL gets only their own team's agents and their own Targets row; Managers and the Super Admin get all.
   */
  api.get(
    '/api/team-summary',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig, cycle } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role === 'agent') throw new HttpError(403, 'Staff only.');
      const cycleId = appConfig.activeCycleId;

      const excluded = await getExcludedEmails(cycleId);
      let agents = (await loadAgents(cycleId)).filter((a) => !excluded.has(normalizeEmail(a.officialEmail)));
      if (!appConfig.testMode && identity.role !== 'superAdmin') {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }
      if (identity.role === 'tl') agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      const inScope = new Set(agents.map((a) => normalizeEmail(a.officialEmail)));

      const ops = await loadTeamOps(cycleId);
      const myTiers = new Set(agents.map((a) => overviewTier(a.agentType === 'HO' ? 'HO Callers' : a.agentType === 'STORE' ? 'Store Callers' : 'PreSales', a.location)).filter((t): t is string => Boolean(t)));
      const myEmails = new Set([normalizeEmail(user.email), normalizeEmail(identity.access?.officialEmail)].filter(Boolean));

      const body: TeamSummaryResponse = {
        cycle: { id: cycleId, name: cycle.name, startDate: cycle.startDate, endDate: cycle.endDate },
        agents: agents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          agentType: a.agentType,
          tlOfficialEmail: a.tlOfficialEmail || '',
        })),
        // Worked Dialer days only (a day with orders but no Dialer row has day 0); Pre Sales has no Dialer
        productivity: agents
          .filter((a) => a.agentType !== 'PRE_SALES')
          .flatMap((a) =>
            (a.daily || [])
              .filter((d) => d.day > 0)
              .map((d) => ({ agentEmail: a.officialEmail, date: d.date, day: d.day, connects: d.connects, talkSeconds: d.talkSeconds }))
          ),
        breaks: ops.breaks.filter((b) => inScope.has(normalizeEmail(b.agentEmail))),
        targets: identity.role === 'tl' ? ops.targets.filter((t) => myEmails.has(normalizeEmail(t.managerEmail))) : ops.targets,
        breaksUpdatedAt: ops.updatedAt,
        // A TL sees the tiers of their own agents only; Managers and the Super Admin see every tier and the total
        businessOverview: (await loadBusinessOverview()).filter(
          (r) => identity.role !== 'tl' || myTiers.has(r.tier)
        ),
      };
      return res.json(body);
    })
  );

  /** An agent's own Breaks days (the Breaks tab). Only the signed-in agent's rows are returned. */
  api.get(
    '/api/my-breaks',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role !== 'agent' || !identity.access) throw new HttpError(403, 'Agents only.');
      const mine = normalizeEmail(identity.access.officialEmail);
      const ops = await loadTeamOps(appConfig.activeCycleId);
      res.set('Cache-Control', 'private, no-store');
      return res.json({
        breaks: ops.breaks.filter((b) => normalizeEmail(b.agentEmail) === mine),
        updatedAt: ops.updatedAt,
      });
    })
  );

  // ------------------------------------------------------------------ rostering

  /**
   * Staffed seconds per agent and day between two dates, from the Breaks tab of every cycle those dates fall in,
   * and the date ranges the data covers (cycle start to its latest Breaks date). For the roster's attendance marks.
   * Cycle dates are cached for a minute; the Breaks data uses loadTeamOps' own cache.
   */
  let cycleDatesCache: { at: number; list: Array<{ id: string; startDate: string; endDate: string }> } | null = null;
  async function loadBreakDays(from: string, to: string) {
    if (!cycleDatesCache || Date.now() - cycleDatesCache.at > 60000) {
      const snap = await adminDb.collection('cycles').get();
      const list: Array<{ id: string; startDate: string; endDate: string }> = [];
      snap.forEach((d: any) => {
        const c = d.data() || {};
        if (typeof c.startDate === 'string' && typeof c.endDate === 'string') list.push({ id: d.id, startDate: c.startDate, endDate: c.endDate });
      });
      cycleDatesCache = { at: Date.now(), list };
    }
    const rows: Array<{ date: string; agentEmail: string; staffed: number }> = [];
    const covered: Array<{ from: string; to: string }> = [];
    for (const c of cycleDatesCache.list) {
      if (c.endDate < from || c.startDate > to) continue;
      const ops = await loadTeamOps(c.id);
      let last = '';
      for (const b of ops.breaks) {
        if (b.date < c.startDate || b.date > c.endDate) continue;
        if (b.date > last) last = b.date;
        if (b.date >= from && b.date <= to) rows.push({ date: b.date, agentEmail: normalizeEmail(b.agentEmail), staffed: Number(b.staffed) || 0 });
      }
      if (last) {
        const f = c.startDate > from ? c.startDate : from;
        const t = last < to ? last : to;
        if (f <= t) covered.push({ from: f, to: t });
      }
    }
    return { rows, covered };
  }

  registerRosterRoutes(api, { authenticate, identify, ensureSeedData, loadAgents, getExcludedEmails, loadCarryOverAgents, loadBreakDays });
  registerTrainingRoutes(api, { authenticate, identify, ensureSeedData, loadAgents, getExcludedEmails });

  /**
   * One agent's Breaks days for staff opening that agent: a TL only for their own team, a Manager or the Super
   * Admin for anyone. (The page used to download the whole Team Summary and pick the agent out of it.)
   */
  api.get(
    '/api/agent-breaks',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role === 'agent') throw new HttpError(403, 'Staff only.');
      const target = normalizeEmail(String(req.query.agent ?? ''));
      if (!target) throw new HttpError(400, 'Missing agent parameter');
      const cycleId = appConfig.activeCycleId;
      const excluded = await getExcludedEmails(cycleId);
      let agents = (await loadAgents(cycleId)).filter((a) => !excluded.has(normalizeEmail(a.officialEmail)));
      if (!appConfig.testMode && identity.role !== 'superAdmin') {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }
      if (identity.role === 'tl') agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      if (!agents.some((a) => normalizeEmail(a.officialEmail) === target)) throw new HttpError(403, 'That agent is not in your team.');
      const ops = await loadTeamOps(cycleId);
      res.set('Cache-Control', 'private, no-store');
      return res.json({ breaks: ops.breaks.filter((b) => normalizeEmail(b.agentEmail) === target), updatedAt: ops.updatedAt });
    })
  );

  // ------------------------------------------------------------------ monitor (read-only, scheduled checks)

  /**
   * What the app holds, for the scheduled monitor (scripts/monitor.ts) to compare with the sheet.
   * Read-only, and only with the MONITOR_KEY header: a separate key from SYNC_KEY, which can write.
   */
  api.get(
    '/api/monitor',
    route(async (req, res) => {
      const key = process.env.MONITOR_KEY;
      if (!key) throw new HttpError(503, 'Monitor is not configured: set MONITOR_KEY on the server.');
      const given = req.headers['x-monitor-key'];
      if (typeof given !== 'string' || !given || !sameSecret(given, key)) {
        throw new HttpError(401, 'Unauthorized: invalid or missing X-Monitor-Key header.');
      }
      const { appConfig, cycle } = await ensureSeedData();
      const cycleId = appConfig.activeCycleId;
      const [agents, raw, logsSnap, ops, cohort] = await Promise.all([
        loadAgents(cycleId),
        getOrLoadRawRecords(cycleId),
        adminDb.collection('syncLogs').orderBy('time', 'desc').limit(10).get(),
        loadTeamOps(cycleId),
        cohortReportStatus(),
      ]);
      return res.json({
        generatedAt: new Date().toISOString(),
        cycle: { id: cycleId, startDate: cycle.startDate, endDate: cycle.endDate },
        testMode: appConfig.testMode,
        agents: agents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          agentType: a.agentType,
          isTest: Boolean(a.isTest),
          hasLogin: Boolean(a.personalEmail),
          lastDataDate: a.lastDataDate,
          totals: a.totals,
          quality: a.quality,
          total: a.result?.total ?? 0,
        })),
        raw: {
          ordersCount: raw.orders.length,
          visitsCount: raw.visits.length,
          updatedAt: raw.updatedAt || null,
          syncStatus: raw.syncStatus || null,
        },
        // Counts only: the cohort report itself is private
        teamOps: { breaksCount: ops.breaks.length, targetsCount: ops.targets.length, updatedAt: ops.updatedAt },
        cohortReport: cohort,
        syncLogs: logsSnap.docs.map((d: any) => {
          const l = d.data();
          return { time: l.time, source: l.source, result: l.result, rows: l.rows, agents: l.agents, lastDataDate: l.lastDataDate, warnings: l.warnings || [], error: l.error || null };
        }),
      });
    })
  );

  // ------------------------------------------------------------------ Super Admin: import / test data

  api.post(
    '/api/import',
    route(async (req, res) => {
      await requireSuperAdmin(req);
      const { mainRows, qualityRows, revenueRows, leaderMappingRows, excludedAgentsRows, rawVisitRows, rawRevenueTabRows, source } = req.body || {};
      const importSource = source === 'test' ? 'test' : 'import';
      if (isCleanSheetPayload(req.body)) {
        const done = await processCleanSheetImport(importSource, req.body);
        await announceDataUpdated(done, importSource);
        return res.json(done);
      }
      const result = await processImport(importSource, mainRows || [], qualityRows || [], {
        revenueRows: revenueRows || [],
        leaderMappingRows: leaderMappingRows || [],
        excludedAgentsRows: excludedAgentsRows || [],
        rawVisitRows: rawVisitRows || [],
        rawRevenueTabRows: rawRevenueTabRows || [],
      });
      await announceDataUpdated(result, importSource);
      return res.json(result);
    })
  );

  api.post(
    ['/api/clear-test', '/api/admin/clear-test-data'],
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      const counts = await clearTestData(appConfig);
      return res.json({ status: 'ok', ...counts });
    })
  );

  /**
   * When the data was last updated, for the bar at the top of every page: the time of the last successful
   * sync and the latest data date it carried. Any signed-in user; cached for a minute to save reads.
   */
  let dataStatusCache: { at: number; body: any } | null = null;
  api.get(
    '/api/data-status',
    route(async (req, res) => {
      await authenticate(req);
      res.set('Cache-Control', 'private, max-age=60');
      if (!dataStatusCache || Date.now() - dataStatusCache.at > 60_000) {
        const snap = await adminDb.collection('syncLogs').orderBy('time', 'desc').limit(10).get();
        const logs = snap.docs.map((d: any) => d.data());
        const last = logs.find((l: any) => l.result === 'ok' && l.source !== 'test');
        dataStatusCache = {
          at: Date.now(),
          body: { syncedAt: last?.time || null, lastDataDate: last?.lastDataDate || null, source: last?.source || null, lastFailed: logs[0]?.result === 'error' && logs[0]?.source !== 'test' },
        };
      }
      return res.json(dataStatusCache.body);
    })
  );

  api.get(
    '/api/admin/sync-logs',
    route(async (req, res) => {
      await requireSuperAdmin(req);
      const snap = await adminDb.collection('syncLogs').orderBy('time', 'desc').limit(30).get();
      return res.json({ logs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
    })
  );

  // ------------------------------------------------------------------ Super Admin: configuration

  api.get(
    '/api/admin/config',
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      return res.json({ config: appConfig });
    })
  );

  api.post(
    '/api/admin/config',
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const { testMode, managers, superAdmins, googleSpreadsheetUrl, loginTracker, roster, optionalHolidays, trainers } = req.body || {};
      const updates: Partial<AppConfig> = {};

      if (typeof googleSpreadsheetUrl === 'string') updates.googleSpreadsheetUrl = googleSpreadsheetUrl.trim();
      if (typeof testMode === 'boolean') updates.testMode = testMode;
      if (loginTracker && typeof loginTracker === 'object') {
        const current = appConfig.loginTracker || DEFAULT_LOGIN_TRACKER_CONFIG;
        updates.loginTracker = {
          enabled: typeof loginTracker.enabled === 'boolean' ? loginTracker.enabled : current.enabled,
          amWindowMinutes:
            typeof loginTracker.amWindowMinutes === 'number' && loginTracker.amWindowMinutes > 0
              ? Math.round(loginTracker.amWindowMinutes)
              : current.amWindowMinutes,
          pmWindowMinutes:
            typeof loginTracker.pmWindowMinutes === 'number' && loginTracker.pmWindowMinutes > 0
              ? Math.round(loginTracker.pmWindowMinutes)
              : current.pmWindowMinutes,
          timezone: current.timezone || 'Asia/Kolkata',
        };
      }
      if (roster && typeof roster === 'object') {
        const current = appConfig.roster || { enabled: false, pilotTeams: [] };
        updates.roster = {
          enabled: typeof roster.enabled === 'boolean' ? roster.enabled : current.enabled,
          pilotTeams: roster.pilotTeams !== undefined ? cleanEmailList(roster.pilotTeams, 'pilotTeams') : current.pilotTeams,
        };
      }
      // Optional holidays: the only days agents may ask for an OH (date + name, at most 60)
      if (optionalHolidays !== undefined) {
        if (!Array.isArray(optionalHolidays) || optionalHolidays.length > 60) throw new HttpError(400, 'Optional holidays: a list of at most 60 days.');
        const seen = new Set<string>();
        const list: Array<{ date: string; name: string }> = [];
        for (const h of optionalHolidays) {
          const date = String(h?.date ?? '').trim();
          const name = String(h?.name ?? '').replace(/[\u0000-\u001f]/g, ' ').trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) {
            throw new HttpError(400, `Optional holidays: "${date || '(empty)'}" is not a date.`);
          }
          if (!name || name.length > 60) throw new HttpError(400, `Optional holidays: give ${date} a name of up to 60 characters.`);
          if (seen.has(date)) throw new HttpError(400, `Optional holidays: ${date} is listed twice.`);
          seen.add(date);
          list.push({ date, name });
        }
        updates.optionalHolidays = list.sort((a, b) => a.date.localeCompare(b.date));
      }
      if (managers !== undefined) updates.managers = cleanEmailList(managers, 'managers');
      if (trainers !== undefined) updates.trainers = cleanEmailList(trainers, 'trainers');
      if (superAdmins !== undefined) {
        const list = cleanEmailList(superAdmins, 'superAdmins');
        // Never lock the app: at least one Super Admin, and the one who is saving stays in
        if (list.length === 0) throw new HttpError(400, 'There must be at least one Super Admin');
        if (!list.includes(user.email)) {
          throw new HttpError(400, 'You cannot remove your own Super Admin access');
        }
        updates.superAdmins = list;
      }

      if (Object.keys(updates).length > 0) {
        await adminDb.collection('config').doc('app').set(updates, { merge: true });
      }
      const next: AppConfig = { ...appConfig, ...updates };

      // The stored leaderboards depend on test mode (demo users only rank while it is on)
      if (typeof updates.testMode === 'boolean' && updates.testMode !== Boolean(appConfig.testMode)) {
        await rebuildLeaderboards(next);
      }

      return res.json({ status: 'ok', config: next });
    })
  );

  api.get(
    '/api/admin/config-cycle',
    route(async (req, res) => {
      const { appConfig, cycle } = await requireSuperAdmin(req);
      return res.json({
        isSuperAdmin: true,
        appConfig,
        cycle,
        server: {
          storage: adminDb.kind,
          syncKeyConfigured: Boolean(process.env.SYNC_KEY),
        },
      });
    })
  );

  // ------------------------------------------------------------------ Super Admin: incentive cycles and rules

  /** Every stored cycle (without its agents), newest first. `active` comes from config/app, not the stored status. */
  async function listCycles(activeCycleId: string) {
    const snap = await adminDb.collection('cycles').get();
    const out: any[] = [];
    snap.forEach((d: any) => {
      const c = d.data() || {};
      out.push({ id: d.id, ...c, active: d.id === activeCycleId });
    });
    out.sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
    return out;
  }

  api.get(
    '/api/admin/cycles',
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      // Locations that can get their own structure (Pre Sales has its own plan already)
      const locations = (appConfig.locations || []).filter((l) => !/pre\s*sales/i.test(l));
      return res.json({
        activeCycleId: appConfig.activeCycleId,
        cycles: await listCycles(appConfig.activeCycleId),
        locations,
        reportsSheetUrl: appConfig.reportsSheetUrl || '',
      });
    })
  );

  // The fixed main sheet (reportsSheetUrl): Quality and the report tabs sync from it only. Empty clears it.
  api.post(
    '/api/admin/reports-sheet',
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (url) {
        const id = sheetIdOf(url);
        if (!id) throw new HttpError(400, 'Paste the full link of a Google Sheet (https://docs.google.com/spreadsheets/d/...).');
        // A past cycle's sheet may become the main sheet (the parked sheet keeps the history); the active one may not
        const clash = (await listCycles(appConfig.activeCycleId)).find((c) => c.active && sheetIdOf(c.sheetUrl) === id);
        if (clash) {
          throw new HttpError(400, `That sheet is the monthly sheet of the active cycle "${clash.name || clash.id}". The main sheet must be a different sheet.`);
        }
      }
      await adminDb.collection('config').doc('app').set({ reportsSheetUrl: url }, { merge: true });
      console.log(`[reports-sheet] ${url ? 'set' : 'cleared'} by ${user.email}`);
      return res.json({ status: 'ok', reportsSheetUrl: url });
    })
  );

  // Creates (create: true) or replaces the dates and rules of one cycle. Payouts change at the next sync.
  api.post(
    '/api/admin/cycles',
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const { id, cycle: raw, create } = req.body || {};
      const checked = checkCycle(id, raw);
      if (!checked.ok) throw new HttpError(400, checked.errors.join(' '));
      const ref = adminDb.collection('cycles').doc(checked.id);
      const existing = await ref.get();
      if (create && existing.exists) throw new HttpError(409, `A cycle with the id "${checked.id}" already exists. Pick another name or id.`);
      if (!create && !existing.exists) throw new HttpError(404, `There is no cycle "${checked.id}".`);
      const reportsSheet = sheetIdOf(appConfig.reportsSheetUrl);
      // A past cycle may keep its link to the parked sheet that became the main sheet; a cycle that is
      // or becomes active may not (activate checks the same)
      if (reportsSheet && checked.id === appConfig.activeCycleId && sheetIdOf(checked.cycle.sheetUrl) === reportsSheet) {
        throw new HttpError(400, 'That Google Sheet is the main sheet. Give the active cycle its own monthly sheet.');
      }

      const isActive = checked.id === appConfig.activeCycleId;
      const saved: Cycle & { updatedAt: string; updatedBy: string } = {
        ...checked.cycle,
        status: isActive ? 'active' : 'closed',
        updatedAt: new Date().toISOString(),
        updatedBy: user.email,
      };
      await ref.set(saved);
      console.log(`[cycles] ${create ? 'created' : 'updated'} ${checked.id} by ${user.email}`);

      const others = (await listCycles(appConfig.activeCycleId)).filter((c) => c.id !== checked.id);
      const warnings: string[] = [];
      const overlap = overlappingCycles(checked.id, saved.startDate, saved.endDate, others);
      if (overlap.length) warnings.push(`These dates overlap ${overlap.map((o) => o.name || o.id).join(', ')}.`);
      if (isActive) warnings.push('This is the active cycle: run Sync Now so everyone\'s incentive is recalculated with these rules.');

      return res.json({ status: 'ok', id: checked.id, cycle: { id: checked.id, ...saved, active: isActive }, warnings });
    })
  );

  // Makes a stored cycle the active one. Its agents arrive with the next sync.
  api.post(
    '/api/admin/cycles/activate',
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
      if (!id) throw new HttpError(400, 'Say which cycle to make active.');
      if (id === appConfig.activeCycleId) return res.json({ status: 'ok', activeCycleId: id, unchanged: true });
      const snap = await adminDb.collection('cycles').doc(id).get();
      if (!snap.exists) throw new HttpError(404, `There is no cycle "${id}".`);
      // Never switch to a cycle whose stored rules would not pass the checks (for example one written by hand)
      const checked = checkCycle(id, snap.data());
      if (!checked.ok) throw new HttpError(400, `Fix this cycle's rules before making it active: ${checked.errors.join(' ')}`);
      const reportsSheet = sheetIdOf(appConfig.reportsSheetUrl);
      if (reportsSheet && sheetIdOf(checked.cycle.sheetUrl) === reportsSheet) {
        throw new HttpError(400, 'This cycle\'s Google Sheet is the main sheet. Give the cycle its own monthly sheet first.');
      }

      const previous = appConfig.activeCycleId;
      const now = new Date().toISOString();
      await adminDb.collection('cycles').doc(id).set({ status: 'active', updatedAt: now, updatedBy: user.email }, { merge: true });
      await adminDb.collection('config').doc('app').set({ activeCycleId: id }, { merge: true });
      if (previous) {
        const prevRef = adminDb.collection('cycles').doc(previous);
        if ((await prevRef.get()).exists) await prevRef.set({ status: 'closed', updatedAt: now, updatedBy: user.email }, { merge: true });
      }
      console.log(`[cycles] active cycle ${previous} -> ${id} by ${user.email}`);
      return res.json({ status: 'ok', activeCycleId: id, previousCycleId: previous });
    })
  );

  api.get(
    '/api/admin/readiness',
    route(async (req, res) => {
      await requireSuperAdmin(req);
      return res.json(await buildReadiness());
    })
  );

  // ------------------------------------------------------------------ sessions and agent data

  api.get(
    '/api/auth/session',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig, cycle } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      const cohortReport = canSeeCohortReport(user.email);
      // Trainers (listed in Admin) upload PKTs; the Super Admin always may. Due PKT reminders go out on sign-in.
      const trainer = includesEmail(appConfig.trainers, user.email) || identity?.role === 'superAdmin';
      await pktReminderTick(appConfig);
      if (!identity && trainer) {
        return res.json({ email: user.email, role: 'trainer', name: user.name, trainer: true, activeCycleId: appConfig.activeCycleId, activeCycleName: cycle.name });
      }
      if (!identity) {
        // Someone who may only see the private cohort report gets that and nothing else. This is not a
        // role in identify(), so every other route still refuses them.
        if (cohortReport) {
          return res.json({ email: user.email, role: 'reportViewer', name: user.name, cohortReport: true, activeCycleName: cycle.name });
        }
        return res.status(403).json({ role: null, error: 'Access denied. Contact your TL.' });
      }
      const common = {
        email: user.email,
        role: identity.role,
        cohortReport,
        name: identity.access?.name || user.name,
        activeCycleId: appConfig.activeCycleId,
        activeCycleName: cycle.name,
        testMode: Boolean(appConfig.testMode),
        trainer,
      };
      if (identity.role === 'superAdmin' || identity.role === 'manager') {
        return res.json({ ...common, officialEmail: user.email, name: user.name });
      }
      if (identity.role === 'tl') {
        // The access record only says "Team Leader"; show the person's own Google name instead
        return res.json({
          ...common,
          name: user.name,
          officialEmail: identity.access?.officialEmail || user.email,
          location: identity.access?.location,
        });
      }

      const agentOfficial = identity.access?.officialEmail || user.email;
      const trackerState = await checkAgentAllowance(agentOfficial, appConfig.loginTracker);
      if (!trackerState.allowed) {
        return res.status(403).json({
          role: null,
          timeExhausted: true,
          error: trackerState.reason || 'Session time limit reached.',
          loginTracker: trackerState,
        });
      }

      return res.json({
        ...common,
        officialEmail: identity.access?.officialEmail,
        location: identity.access?.location,
        loginTracker: trackerState,
      });
    })
  );

  /**
   * Agent Login Tracker: live session time status
   */
  api.get(
    '/api/agent/session-time',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      if (identity.role !== 'agent') {
        return res.json({
          enabled: false,
          allowed: true,
          remainingSeconds: 86400,
          windowId: 'AM',
          windowLimitMinutes: 30,
          usedSeconds: 0,
        });
      }

      const agentEmail = identity.access?.officialEmail || user.email;
      const state = await checkAgentAllowance(agentEmail, appConfig.loginTracker);
      return res.json(state);
    })
  );

  /**
   * Agent Login Tracker: heartbeat ping from active client session
   */
  api.post(
    '/api/agent/heartbeat',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      if (identity.role !== 'agent') {
        return res.json({
          enabled: false,
          allowed: true,
          remainingSeconds: 86400,
          windowId: 'AM',
          windowLimitMinutes: 30,
          usedSeconds: 0,
        });
      }

      const agentEmail = identity.access?.officialEmail || user.email;
      const state = await recordAgentHeartbeat(agentEmail, appConfig.loginTracker);
      return res.json(state);
    })
  );

  /**
   * Super Admin: Update Login Tracker configuration
   */
  api.post(
    '/api/admin/login-tracker',
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      const { enabled, amWindowMinutes, pmWindowMinutes } = req.body || {};

      const current = appConfig.loginTracker || DEFAULT_LOGIN_TRACKER_CONFIG;
      const nextTracker = {
        enabled: typeof enabled === 'boolean' ? enabled : current.enabled,
        amWindowMinutes:
          typeof amWindowMinutes === 'number' && amWindowMinutes > 0
            ? Math.round(amWindowMinutes)
            : current.amWindowMinutes,
        pmWindowMinutes:
          typeof pmWindowMinutes === 'number' && pmWindowMinutes > 0
            ? Math.round(pmWindowMinutes)
            : current.pmWindowMinutes,
        timezone: current.timezone || 'Asia/Kolkata',
      };

      await adminDb.collection('config').doc('app').set({ loginTracker: nextTracker }, { merge: true });
      const next: AppConfig = { ...appConfig, loginTracker: nextTracker };
      return res.json({ status: 'ok', loginTracker: nextTracker, config: next });
    })
  );

  /**
   * Super Admin: List caller login activity for today
   */
  api.get(
    '/api/admin/login-tracker/activity',
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      const activities = await getTodayLoginActivities();
      const windowInfo = getWindowInfo(new Date(), appConfig.loginTracker);
      return res.json({ activities, windowInfo, config: appConfig.loginTracker || DEFAULT_LOGIN_TRACKER_CONFIG });
    })
  );

  /**
   * Super Admin: Reset a caller's login usage for today
   */
  api.post(
    '/api/admin/login-tracker/reset',
    route(async (req, res) => {
      await requireSuperAdmin(req);
      const agentEmail = (req.body?.agentEmail || '').trim();
      if (!agentEmail) throw new HttpError(400, 'Missing agentEmail');
      await resetAgentLoginUsage(agentEmail);
      return res.json({ status: 'ok', agentEmail });
    })
  );

  /**
   * One agent's record plus the cycle rules.
   * - agent: only the record that belongs to the login (access/{email}.officialEmail)
   * - TL: only agents belonging to the TL (by TL_Personal_Email, TL_Official_Email, or location)
   * - manager / Super Admin: any agent
   * Demo agents are hidden from everyone but the Super Admin (and the demo user) once test mode is off.
   */
  api.get(
    '/api/agent-data',
    route(async (req, res) => {
      const user = await authenticate(req);
      const target = normalizeEmail(String(req.query.officialEmail ?? ''));
      if (!target) throw new HttpError(400, 'Missing officialEmail parameter');

      const { appConfig, cycle } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied to this agent record.');

      const excludedEmails = await getExcludedEmails(appConfig.activeCycleId);
      if (excludedEmails.has(target)) {
        throw new HttpError(403, 'This agent record is excluded.');
      }

      const snap = await adminDb
        .collection('cycles')
        .doc(appConfig.activeCycleId)
        .collection('agents')
        .doc(target)
        .get();
      const agentRecord = snap.exists ? (snap.data() as AgentRecord) : null;

      if (identity.role === 'agent') {
        if (normalizeEmail(identity.access?.officialEmail) !== target) {
          throw new HttpError(403, 'Access denied to this agent record.');
        }
      } else if (identity.role === 'tl') {
        if (!agentRecord || !isAgentOfTl(agentRecord, user.email, identity.access)) {
          throw new HttpError(403, 'Access denied to this agent record.');
        }
      }

      const hideDemo =
        agentRecord?.isTest && !appConfig.testMode && identity.role !== 'superAdmin' && identity.role !== 'agent';
      return res.json({
        agentRecord: hideDemo ? null : agentRecord,
        cycle: cycle as Cycle,
        userRole: identity.role,
        config: publicConfig(appConfig),
      });
    })
  );

  /** A short list of the agents this user may open (the Team view reads Firestore directly, this is a helper). */
  api.get(
    '/api/allowed-agents',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      let agents = await loadAgents(appConfig.activeCycleId);

      const excludedEmails = await getExcludedEmails(appConfig.activeCycleId);
      agents = agents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));

      if (identity.role === 'agent') {
        const own = normalizeEmail(identity.access?.officialEmail);
        agents = agents.filter((a) => normalizeEmail(a.officialEmail) === own);
      } else if (identity.role === 'tl') {
        agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      }
      if (!appConfig.testMode && identity.role !== 'superAdmin' && identity.role !== 'agent') {
        agents = agents.filter((a) => !a.isTest);
      }

      return res.json({
        role: identity.role,
        agents: agents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          agentType: a.agentType,
          total: a.result?.total || 0,
          className: a.result?.className || 'NQ',
          sales: a.totals?.sales || 0,
          isTest: a.isTest || false,
        })),
      });
    })
  );

  /** Full agent records for the Team tab (Super Admin, Manager, TL) */
  api.get(
    '/api/team-agents',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || (identity.role !== 'superAdmin' && identity.role !== 'manager' && identity.role !== 'tl')) {
        throw new HttpError(403, 'Forbidden: Staff access required');
      }

      const cycleId = (req.query.cycleId as string) || appConfig.activeCycleId;
      let agents = await loadAgents(cycleId);

      const excludedEmails = await getExcludedEmails(cycleId);
      agents = agents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));

      if (!appConfig.testMode && identity.role !== 'superAdmin') {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }

      if (identity.role === 'tl') {
        agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      }
      const cycle = (await adminDb.collection('cycles').doc(cycleId).get()).data() as Cycle | undefined;
      return res.json({ agents, preSalesPaid: paysIncentive(getPreSalesPlan(cycle)) });
    })
  );

  /** Location Leaderboard for Staff (Super Admin, Manager, TL) */
  api.get(
    '/api/leaderboard',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      // The stored rows carry each agent's total incentive, so staff only (the same rule as firestore.rules)
      if (!identity || identity.role === 'agent') throw new HttpError(403, 'Forbidden: Staff access required');

      const cycleId = (req.query.cycleId as string) || appConfig.activeCycleId;
      const loc = (req.query.location as string) || 'Dighe';
      if (identity.role === 'tl' && normalizeEmail(loc) !== normalizeEmail(identity.access?.location)) {
        throw new HttpError(403, 'Forbidden: A TL sees only the leaderboard of their own location');
      }
      const snap = await adminDb.collection('cycles').doc(cycleId).collection('leaderboards').doc(loc).get();
      if (snap.exists) {
        // Re-rank by revenue on the way out: a board saved by an older sync may still be in incentive order.
        const stored = snap.data() as LeaderboardRecord;
        const rows = Array.isArray(stored?.rows) ? rankRevenueRows(stored.rows, loc) : [];
        return res.json({ leaderboard: { ...stored, rows } });
      }
      return res.json({
        leaderboard: {
          location: loc,
          updatedAt: new Date().toISOString(),
          rows: [],
        },
      });
    })
  );

  /**
   * Agent Leaderboards:
   * 1. HO Callers in Dighe
   * 2. Store Callers in Andheri and Bangalore
   *
   * HO and Store callers are ordered by Revenue (totals.sales), highest first, then name A-Z.
   * Pre Sales callers are ordered by Total Incentive, then calls/day, then talk time, then name.
   * The Total Incentive Earned column is strictly hidden so callers cannot see peers' earnings.
   */
  api.get(
    '/api/agent-leaderboard',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      const cycleId = (req.query.cycleId as string) || appConfig.activeCycleId;
      let agents = await loadAgents(cycleId);

      const excludedEmails = await getExcludedEmails(cycleId);
      agents = agents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));

      if (!appConfig.testMode && identity.role !== 'superAdmin') {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }

      const userOfficial = normalizeEmail(identity.access?.officialEmail || user.email);

      // 1. HO Callers (strictly agentType === 'HO')
      // HO and Store callers rank by revenue, the same order as the location leaderboards.
      const byRevenue = (a: AgentRecord, b: AgentRecord) =>
        compareByRevenue({ sales: a.totals?.sales || 0, name: a.name }, { sales: b.totals?.sales || 0, name: b.name });

      const hoAgents = agents.filter((a) => a.agentType === 'HO');
      hoAgents.sort(byRevenue);

      // 2. Store Callers (strictly agentType === 'STORE')
      const storeAgents = agents.filter((a) => a.agentType === 'STORE');
      storeAgents.sort(byRevenue);

      // 3. Pre Sales Callers (strictly agentType === 'PRE_SALES')
      const preSalesAgents = agents.filter((a) => a.agentType === 'PRE_SALES');
      preSalesAgents.sort(
        (a, b) =>
          (b.result?.total || 0) - (a.result?.total || 0) ||
          (b.result?.preSales?.calls.value ?? 0) - (a.result?.preSales?.calls.value ?? 0) ||
          (b.result?.preSales?.talk.value ?? 0) - (a.result?.preSales?.talk.value ?? 0) ||
          a.name.localeCompare(b.name)
      );

      // Strict sanitization: NO totalIncentive or payout fields in rows
      const mapRow = (a: AgentRecord, idx: number): AgentLeaderboardRow => ({
        rank: idx + 1,
        name: a.name,
        officialEmail: a.officialEmail,
        location: a.location,
        agentType: a.agentType,
        orders: a.totals?.orders || 0,
        sales: a.totals?.sales || 0,
        aov: a.totals?.orders ? Math.round(a.totals.sales / a.totals.orders) : 0,
        achievementPct: a.result?.achievementPct || 0,
        className: a.result?.className || 'NQ',
        activeDays: a.totals?.activeDays || 0,
        avgConnects: a.totals?.activeDays ? Math.round((a.totals.connects || 0) / a.totals.activeDays) : 0,
        avgTalkMinutes: a.totals?.activeDays ? Math.round(((a.totals.talkSeconds || 0) / 60) / a.totals.activeDays) : 0,
        qualityScore: a.quality?.audits ? a.quality.score : null,
        visitsAttributed: a.totals?.visitsAttributed || 0,
        isCurrentAgent: normalizeEmail(a.officialEmail) === userOfficial,
      });

      const mapPreSalesRow = (a: AgentRecord, idx: number): AgentLeaderboardRow => ({
        rank: idx + 1,
        name: a.name,
        officialEmail: a.officialEmail,
        location: a.location,
        agentType: 'PRE_SALES',
        orders: 0,
        sales: 0,
        aov: 0,
        achievementPct: 0,
        className: 'PS',
        activeDays: a.totals?.activeDays || 0,
        avgConnects: 0,
        avgTalkMinutes: 0,
        qualityScore: a.quality?.audits ? a.quality.score : null,
        visitsAttributed: 0,
        avgCalls:
          a.result?.preSales?.calls.value ??
          (a.totals?.activeDays ? Math.round((a.totals.calls || 0) / a.totals.activeDays) : 0),
        avgTalkSeconds: a.result?.preSales?.talk.value ?? 0,
        callsTier: a.result?.preSales?.calls.tier ?? 0,
        talkTier: a.result?.preSales?.talk.tier ?? 0,
        isCurrentAgent: normalizeEmail(a.officialEmail) === userOfficial,
      });

      // Enforce strict category privacy:
      // HO Callers must ONLY see HO Callers leaderboard.
      // Store Callers must ONLY see Store Callers leaderboard.
      // Pre Sales Callers must ONLY see Pre Sales leaderboard.
      if (identity.role === 'agent') {
        const found = agents.find((a) => normalizeEmail(a.officialEmail) === userOfficial);
        const inferredType =
          found?.agentType ||
          (identity.access as any)?.agentType ||
          (found?.location?.toLowerCase().includes('pre sales') ||
          identity.access?.location?.toLowerCase().includes('pre sales')
            ? 'PRE_SALES'
            : (found?.location?.toLowerCase() === 'dighe' ||
               identity.access?.location?.toLowerCase() === 'dighe')
            ? 'HO'
            : 'STORE');

        if (inferredType === 'HO') {
          return res.json({
            allowedCategory: 'HO',
            ho: hoAgents.map(mapRow),
            store: [],
            preSales: [],
            userLocation: identity.access?.location,
            userRole: identity.role,
          });
        }
        if (inferredType === 'STORE') {
          return res.json({
            allowedCategory: 'STORE',
            ho: [],
            store: storeAgents.map(mapRow),
            preSales: [],
            userLocation: identity.access?.location,
            userRole: identity.role,
          });
        }
        return res.json({
          allowedCategory: 'PRE_SALES',
          ho: [],
          store: [],
          preSales: preSalesAgents.map(mapPreSalesRow),
          userLocation: identity.access?.location,
          userRole: identity.role,
        });
      }

      // Staff (SuperAdmin / Manager): Return all categories
      return res.json({
        allowedCategory: 'ALL',
        ho: hoAgents.map(mapRow),
        store: storeAgents.map(mapRow),
        preSales: preSalesAgents.map(mapPreSalesRow),
        userLocation: identity.access?.location,
        userRole: identity.role,
      });
    })
  );

  /**
   * Team Revenue by location:
   * Shows 4 revenue categories (Shopify, BFAN, BFMP, POSOC).
   * Daily total orders and sales equal the main sheet's orders and sales.
   * Agents are restricted to seeing ONLY their own team's revenue.
   */
  api.get(
    '/api/team-revenue',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      const cycleId = (req.query.cycleId as string) || appConfig.activeCycleId;
      let targetLocation = (req.query.location as string) || '';

      if (identity.role === 'agent') {
        // Enforce caller's own location strictly
        targetLocation = identity.access?.location || 'Dighe';
        if (targetLocation.toLowerCase().includes('pre sales')) {
          throw new HttpError(403, 'Pre Sales agents do not have revenue data.');
        }
      } else if (identity.role === 'tl') {
        targetLocation = identity.access?.location || 'Dighe';
      } else {
        if (!targetLocation) targetLocation = 'Dighe';
      }

      // 1. Try to load from Firestore
      const snap = await adminDb
        .collection('cycles')
        .doc(cycleId)
        .collection('teamRevenue')
        .doc(targetLocation)
        .get();

      if (snap.exists) {
        return res.json({ teamRevenue: snap.data() });
      }

      // 2. Dynamic aggregation fallback from agent records
      const agents = await loadAgents(cycleId);

      const rows: any[] = [];
      for (const a of agents) {
        if (a.location !== targetLocation) continue;
        for (const d of a.daily || []) {
          rows.push({
            Date: d.date,
            Day: d.day,
            Agent_Location: a.location,
            Count_of_Orders: d.orders,
            Sales: d.sales,
          });
        }
      }

      const generated = buildTeamRevenue(targetLocation, cycleId, rows);
      return res.json({ teamRevenue: generated });
    })
  );

  /**
   * Day-on-Day (D-o-D) Data:
   * Provides daily metrics for an agent side-by-side with their team/location's revenue.
   * - Agent: can only view own D-o-D data.
   * - TL: can view any agent in their team, or overall team D-o-D.
   * - Manager / Super Admin: can view any agent or location.
   */
  api.get(
    '/api/dod-data',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      const cycleId = (req.query.cycleId as string) || appConfig.activeCycleId;
      const rawRecords = await getOrLoadRawRecords(cycleId);
      const allOrdersRaw = rawRecords.orders || [];

      const excludedEmails = await getExcludedEmails(cycleId);
      const allOrders = allOrdersRaw.filter((o) => !excludedEmails.has(normalizeEmail(o.agentEmail)));

      let allAgents = await loadAgents(cycleId);

      allAgents = allAgents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));

      if (!appConfig.testMode && identity.role !== 'superAdmin') {
        allAgents = allAgents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }

      // Determine target agent & target location
      let targetAgentEmail = (req.query.agentEmail as string)?.trim() || '';
      if (identity.role === 'agent') {
        targetAgentEmail = identity.access?.officialEmail || user.email;
      }

      let targetAgent = targetAgentEmail
        ? allAgents.find((a) => normalizeEmail(a.officialEmail) === normalizeEmail(targetAgentEmail))
        : null;

      if (identity.role === 'tl') {
        if (targetAgent && !isAgentOfTl(targetAgent, user.email, identity.access)) {
          throw new HttpError(403, 'Access denied to this agent data.');
        }
      }

      // Agents and TLs stay in their own location; only Managers and the Super Admin may choose one
      const requestedLocation = identity.role === 'agent' || identity.role === 'tl' ? '' : (req.query.location as string)?.trim();
      let location = targetAgent?.location || requestedLocation || identity.access?.location || 'Dighe';
      if (location.toLowerCase().includes('andheri')) location = 'Andheri';
      else if (location.toLowerCase().includes('bangalore')) location = 'Bangalore';
      else if (location.toLowerCase().includes('pre sales')) location = 'Dighe';
      else location = 'Dighe';

      // Team agents in that location
      const teamAgents = allAgents.filter((a) => {
        const aLoc = (a.location || '').toLowerCase();
        return aLoc === location.toLowerCase() && a.agentType !== 'PRE_SALES';
      });

      // Gather all unique dates from raw orders or agent daily records
      const datesSet = new Set<string>();
      allOrders.forEach((o) => {
        const d = o.date.replace(/\//g, '-');
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) datesSet.add(d);
      });
      teamAgents.forEach((a) => {
        (a.daily || []).forEach((d) => {
          if (/^\d{4}-\d{2}-\d{2}$/.test(d.date)) datesSet.add(d.date);
        });
      });

      const sortedDates = Array.from(datesSet).sort();

      // Pre-aggregate team orders & sales by date for this location
      const teamDailyMap: Record<string, { sales: number; orders: number; activeCallers: Set<string> }> = {};
      const agentDailyMap: Record<string, { sales: number; orders: number; connects: number; talkSeconds: number; visitsAttributed: number }> = {};

      sortedDates.forEach((d) => {
        teamDailyMap[d] = { sales: 0, orders: 0, activeCallers: new Set() };
        agentDailyMap[d] = { sales: 0, orders: 0, connects: 0, talkSeconds: 0, visitsAttributed: 0 };
      });

      // 1. Fill from raw orders (exact source of truth for sales & orders)
      const targetOfficial = targetAgent ? normalizeEmail(targetAgent.officialEmail) : '';
      const agentHasRawOrders = allOrders.some((o) => normalizeEmail(o.agentEmail) === targetOfficial);

      allOrders.forEach((o) => {
        const d = o.date.replace(/\//g, '-');
        if (!teamDailyMap[d]) return;
        const oLoc = (o.location || '').toLowerCase();
        if (oLoc === location.toLowerCase()) {
          teamDailyMap[d].sales += o.orderValue;
          teamDailyMap[d].orders += 1;
          teamDailyMap[d].activeCallers.add(normalizeEmail(o.agentEmail));
        }
        if (targetOfficial && normalizeEmail(o.agentEmail) === targetOfficial) {
          agentDailyMap[d].sales += o.orderValue;
          agentDailyMap[d].orders += 1;
        }
      });

      // 2. Fill connects / talk time from agent's daily records if targetAgent is selected
      if (targetAgent && Array.isArray(targetAgent.daily)) {
        targetAgent.daily.forEach((d) => {
          const dateStr = d.date.replace(/\//g, '-');
          if (agentDailyMap[dateStr]) {
            agentDailyMap[dateStr].connects = d.connects || 0;
            agentDailyMap[dateStr].talkSeconds = d.talkSeconds || 0;
            agentDailyMap[dateStr].visitsAttributed = d.visitsAttributed || 0;
            // Only fall back to d.sales if the agent has NO raw orders in rawRecords
            if (!agentHasRawOrders && agentDailyMap[dateStr].sales === 0 && d.sales > 0) {
              agentDailyMap[dateStr].sales = d.sales;
              agentDailyMap[dateStr].orders = d.orders || 0;
            }
          }
        });
      }

      // 3. Build chronological Day-on-Day comparisons
      let cumAgentSales = 0;
      let cumTeamSales = 0;
      let cumAgentOrders = 0;
      let cumTeamOrders = 0;

      const dailyComparison = sortedDates.map((date, idx) => {
        const ag = agentDailyMap[date] || { sales: 0, orders: 0, connects: 0, talkSeconds: 0, visitsAttributed: 0 };
        const tm = teamDailyMap[date] || { sales: 0, orders: 0, activeCallers: new Set() };

        cumAgentSales += ag.sales;
        cumTeamSales += tm.sales;
        cumAgentOrders += ag.orders;
        cumTeamOrders += tm.orders;

        const prevDate = idx > 0 ? sortedDates[idx - 1] : null;
        const prevAg = prevDate ? agentDailyMap[prevDate] : null;
        const prevTm = prevDate ? teamDailyMap[prevDate] : null;

        const agSalesDelta = prevAg ? ag.sales - prevAg.sales : ag.sales;
        const agSalesGrowthPct = prevAg && prevAg.sales > 0 ? Math.round(((ag.sales - prevAg.sales) / prevAg.sales) * 1000) / 10 : null;
        const agOrdersDelta = prevAg ? ag.orders - prevAg.orders : ag.orders;

        const tmSalesDelta = prevTm ? tm.sales - prevTm.sales : tm.sales;
        const tmSalesGrowthPct = prevTm && prevTm.sales > 0 ? Math.round(((tm.sales - prevTm.sales) / prevTm.sales) * 1000) / 10 : null;
        const tmOrdersDelta = prevTm ? tm.orders - prevTm.orders : tm.orders;

        const sharePct = tm.sales > 0 ? Math.round((ag.sales / tm.sales) * 1000) / 10 : 0;
        const cumSharePct = cumTeamSales > 0 ? Math.round((cumAgentSales / cumTeamSales) * 1000) / 10 : 0;

        return {
          date,
          dayNumber: idx + 1,
          agent: {
            sales: ag.sales,
            orders: ag.orders,
            connects: ag.connects,
            talkMinutes: Math.round(ag.talkSeconds / 60),
            salesDelta: agSalesDelta,
            salesGrowthPct: agSalesGrowthPct,
            ordersDelta: agOrdersDelta,
          },
          team: {
            sales: tm.sales,
            orders: tm.orders,
            activeCallersCount: tm.activeCallers.size,
            salesDelta: tmSalesDelta,
            salesGrowthPct: tmSalesGrowthPct,
            ordersDelta: tmOrdersDelta,
          },
          sharePct,
          cumulative: {
            agentSales: cumAgentSales,
            teamSales: cumTeamSales,
            agentOrders: cumAgentOrders,
            teamOrders: cumTeamOrders,
            sharePct: cumSharePct,
          },
        };
      });

      // 4. Team Roster Matrix (each caller's sales across days)
      const teamRosterMatrix = teamAgents.map((a) => {
        const aOfficial = normalizeEmail(a.officialEmail);
        const daySales: Record<string, number> = {};
        let totalSales = 0;
        let totalOrders = 0;

        sortedDates.forEach((d) => {
          daySales[d] = 0;
        });

        // From orders
        allOrders.forEach((o) => {
          if (normalizeEmail(o.agentEmail) === aOfficial) {
            const d = o.date.replace(/\//g, '-');
            if (daySales[d] !== undefined) {
              daySales[d] += o.orderValue;
            }
            totalSales += o.orderValue;
            totalOrders += 1;
          }
        });

        // If no orders found from raw ledger, fall back to agent.totals or daily
        if (totalSales === 0 && a.totals?.sales) {
          totalSales = a.totals.sales;
          totalOrders = a.totals.orders || 0;
          (a.daily || []).forEach((d) => {
            const dateStr = d.date.replace(/\//g, '-');
            if (daySales[dateStr] !== undefined) daySales[dateStr] = d.sales;
          });
        }

        const shareOfTeam = cumTeamSales > 0 ? Math.round((totalSales / cumTeamSales) * 1000) / 10 : 0;

        return {
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          className: a.result?.className || 'NQ',
          totalSales,
          totalOrders,
          daySales,
          shareOfTeam,
        };
      });

      teamRosterMatrix.sort((a, b) => b.totalSales - a.totalSales);

      // Summary
      const latestDay = dailyComparison[dailyComparison.length - 1] || null;

      return res.json({
        agent: targetAgent
          ? {
              name: targetAgent.name,
              officialEmail: targetAgent.officialEmail,
              location: targetAgent.location,
              className: targetAgent.result?.className || 'NQ',
              agentType: targetAgent.agentType,
            }
          : null,
        team: {
          location,
          targetAmount: 9000000,
          totalRevenue: cumTeamSales,
          totalOrders: cumTeamOrders,
          agentCount: teamAgents.length,
        },
        summary: {
          latestDate: latestDay?.date || '',
          latestAgentSales: latestDay?.agent.sales || 0,
          latestTeamSales: latestDay?.team.sales || 0,
          latestSharePct: latestDay?.sharePct || 0,
          totalAgentSales: cumAgentSales,
          totalTeamSales: cumTeamSales,
          totalSharePct: cumTeamSales > 0 ? Math.round((cumAgentSales / cumTeamSales) * 1000) / 10 : 0,
          totalAgentOrders: cumAgentOrders,
          totalTeamOrders: cumTeamOrders,
          dates: sortedDates,
        },
        dailyComparison,
        teamRosterMatrix,
      });
    })
  );

  /**
   * Location Revenue Overview & Structure (from Revenue_Table_Structure & Raw_Revenue).
   * Displays the exact channel breakdown (Shopify, Alt No., MP, POS OC) and agent table
   * for the caller's location.
   */
  api.get(
    '/api/location-revenue',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      const cycleId = (req.query.cycleId as string) || appConfig.activeCycleId;
      const rawRecords = await getOrLoadRawRecords(cycleId);
      const summaries = rawRecords.locationSummaries || {};

      // All Store Callers (Andheri and Bangalore together): every signed-in person can see the store callers' standings already
      if (req.query.scope === 'store') {
        const parts = ['Andheri', 'Bangalore'].map((k) => summaries[k]).filter(Boolean);
        const sum = (pick: (d: any) => number) => parts.reduce((s, d) => s + (pick(d) || 0), 0);
        const cat = (k: 'shopify' | 'bfan' | 'bfmp' | 'posoc') => ({ orders: sum((d) => d.categories?.[k]?.orders), sales: sum((d) => d.categories?.[k]?.sales) });
        const totalOrders = sum((d) => d.totalOrders);
        const totalRevenue = sum((d) => d.totalRevenue);
        const rows = parts.flatMap((d) => d.rows || []).sort((a, b) => b.totalRevenue - a.totalRevenue);
        return res.json({
          locationRevenue: {
            location: 'All Store Callers',
            totalOrders,
            totalRevenue,
            aov: totalOrders > 0 ? totalRevenue / totalOrders : 0,
            categories: { shopify: cat('shopify'), bfan: cat('bfan'), bfmp: cat('bfmp'), posoc: cat('posoc') },
            rows,
          },
          availableLocations: Object.keys(summaries),
        });
      }

      let targetLoc = (req.query.location as string)?.trim() || '';
      if (identity.role === 'agent') {
        targetLoc = identity.access?.location || 'Dighe';
      } else if (identity.role === 'tl') {
        targetLoc = identity.access?.location || 'Dighe';
      } else {
        if (!targetLoc) targetLoc = 'Dighe';
      }

      let locKey = 'Dighe';
      if (targetLoc.toLowerCase().includes('andheri')) locKey = 'Andheri';
      else if (targetLoc.toLowerCase().includes('bangalore')) locKey = 'Bangalore';
      else locKey = 'Dighe';

      const data = summaries[locKey] || {
        location: locKey,
        totalOrders: 0,
        totalRevenue: 0,
        aov: 0,
        categories: {
          shopify: { orders: 0, sales: 0 },
          bfan: { orders: 0, sales: 0 },
          bfmp: { orders: 0, sales: 0 },
          posoc: { orders: 0, sales: 0 },
        },
        rows: [],
      };

      return res.json({
        locationRevenue: data,
        availableLocations: Object.keys(summaries),
      });
    })
  );

  /**
   * Raw Orders & Attributed Visits:
   * - Agents see only their own transactions.
   * - TLs see transactions for agents in their team.
   * - Managers / Super Admins see all transactions across the company.
   */
  api.get(
    '/api/raw-data',
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, 'Access denied');

      const cycleId = (req.query.cycleId as string) || appConfig.activeCycleId;
      const rawRecords = await getOrLoadRawRecords(cycleId);
      let orders = rawRecords.orders || [];
      let visits = rawRecords.visits || [];

      const excludedEmails = await getExcludedEmails(cycleId);
      orders = orders.filter((o) => !excludedEmails.has(normalizeEmail(o.agentEmail)));
      visits = visits.filter((v) => !excludedEmails.has(normalizeEmail(v.agentEmail)));

      const allAgents = await loadAgents(cycleId);

      // Name and caller type come from the agent record: the raw rows only carry an email, and the
      // stored visit type is always STORE (an HO caller's visit used to show as "Store Caller").
      // Newest first, so today's activity is at the top.
      const agentByEmail = new Map(allAgents.map((a) => [normalizeEmail(a.officialEmail), a]));
      orders = orders
        .map((o) => ({ ...o, agentName: agentByEmail.get(normalizeEmail(o.agentEmail))?.name || '' }))
        .sort((a, b) => (b.orderTime || b.date).localeCompare(a.orderTime || a.date));
      visits = visits
        .map((v) => {
          const agent = agentByEmail.get(normalizeEmail(v.agentEmail));
          return { ...v, agentName: agent?.name || '', type: agent?.agentType === 'HO' ? ('HO' as const) : ('STORE' as const) };
        })
        .sort((a, b) => (b.visitDateTime || b.date).localeCompare(a.visitDateTime || a.date));

      let allowedAgents: Array<{ officialEmail: string; name: string; location: string }> = [];

      // RBAC Scoping
      if (identity.role === 'agent') {
        const userOfficial = normalizeEmail(identity.access?.officialEmail || user.email);
        orders = orders.filter((o) => normalizeEmail(o.agentEmail) === userOfficial);
        visits = visits.filter((v) => normalizeEmail(v.agentEmail) === userOfficial);
        const me = allAgents.find((a) => normalizeEmail(a.officialEmail) === userOfficial);
        allowedAgents = me ? [{ officialEmail: me.officialEmail, name: me.name, location: me.location }] : [];
      } else if (identity.role === 'tl') {
        const myTeam = allAgents.filter((a) => isAgentOfTl(a, user.email, identity.access));
        const teamEmails = new Set(myTeam.map((a) => normalizeEmail(a.officialEmail)));
        orders = orders.filter((o) => teamEmails.has(normalizeEmail(o.agentEmail)));
        visits = visits.filter((v) => teamEmails.has(normalizeEmail(v.agentEmail)));
        allowedAgents = myTeam.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
        }));

        const filterAgent = normalizeEmail(req.query.agentEmail as string);
        if (filterAgent && filterAgent !== 'all') {
          if (!teamEmails.has(filterAgent)) {
            throw new HttpError(403, 'Access denied to this agent data.');
          }
          orders = orders.filter((o) => normalizeEmail(o.agentEmail) === filterAgent);
          visits = visits.filter((v) => normalizeEmail(v.agentEmail) === filterAgent);
        }
      } else {
        allowedAgents = allAgents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
        }));

        const filterLocation = (req.query.location as string)?.trim().toLowerCase();
        if (filterLocation && filterLocation !== 'all') {
          orders = orders.filter((o) => o.location.toLowerCase() === filterLocation);
          visits = visits.filter((v) => v.location.toLowerCase() === filterLocation);
        }

        const filterAgent = normalizeEmail(req.query.agentEmail as string);
        if (filterAgent && filterAgent !== 'all') {
          orders = orders.filter((o) => normalizeEmail(o.agentEmail) === filterAgent);
          visits = visits.filter((v) => normalizeEmail(v.agentEmail) === filterAgent);
        }
      }

      // Filter by category
      const filterCategory = (req.query.category as string)?.trim().toLowerCase();
      if (filterCategory && filterCategory !== 'all') {
        orders = orders.filter((o) => o.category.toLowerCase().includes(filterCategory));
      }

      // Filter by search
      const search = (req.query.search as string)?.trim().toLowerCase();
      if (search) {
        orders = orders.filter(
          (o) =>
            o.orderId.toLowerCase().includes(search) ||
            o.agentEmail.toLowerCase().includes(search) ||
            (o.agentName || '').toLowerCase().includes(search) ||
            o.orderPhone.includes(search) ||
            o.category.toLowerCase().includes(search) ||
            o.channel.toLowerCase().includes(search)
        );
        visits = visits.filter(
          (v) =>
            v.phoneNumber.includes(search) ||
            v.agentEmail.toLowerCase().includes(search) ||
            (v.agentName || '').toLowerCase().includes(search) ||
            v.location.toLowerCase().includes(search) ||
            v.visitSource.toLowerCase().includes(search)
        );
      }

      const totalRevenue = orders.reduce((sum, o) => sum + o.orderValue, 0);

      return res.json({
        orders,
        visits,
        summary: {
          totalOrders: orders.length,
          totalRevenue,
          totalVisits: visits.length,
          aov: orders.length > 0 ? Math.round(totalRevenue / orders.length) : 0,
        },
        allowedAgents,
        updatedAt: rawRecords.updatedAt,
        // Why the data may be missing (last fill attempt). Only staff see the technical reason.
        syncStatus: rawRecords.syncStatus
          ? identity.role === 'agent'
            ? { ok: rawRecords.syncStatus.ok, at: rawRecords.syncStatus.at }
            : rawRecords.syncStatus
          : null,
      });
    })
  );

  /** Admin endpoint to manually re-sync raw sheet tabs */
  api.post(
    '/api/admin/sync-raw-sheet',
    route(async (req, res) => {
      const { appConfig, cycle } = await requireSuperAdmin(req);
      const cycleId = appConfig.activeCycleId;
      // The cycle's own sheet, then the configured one: DEFAULT_RAW_SHEET_URL is an older sheet with different headers.
      const sheetUrl = req.body?.sheetUrl || cycle.sheetUrl || appConfig.googleSpreadsheetUrl || DEFAULT_RAW_SHEET_URL;
      let result: { ordersCount: number; visitsCount: number };
      try {
        result = await syncRawSheetData(cycleId, sheetUrl);
      } catch (err: any) {
        throw new HttpError(502, `Raw sheet sync failed: ${err?.message || err}`);
      }
      return res.json({
        status: 'ok',
        ordersCount: result.ordersCount,
        visitsCount: result.visitsCount,
      });
    })
  );

  // ------------------------------------------------------------------ fall-through and errors

  api.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not Found' });
  });

  api.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON body: ' + err.message });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'The request is too large' });
    }
    console.error('API error:', err);
    // Neon answers 402 when the free plan's monthly limit (data transfer or compute) is used up
    if (err?.status === 402 || err?.sourceError?.status === 402 || /exceeded the quota/i.test(String(err?.message || ''))) {
      return res.status(503).json({
        error: 'The database has reached its monthly usage limit. Access comes back by itself when the limit resets at the start of the month (5:30 AM IST on the 1st).',
        code: 'DB_QUOTA',
      });
    }
    return res.status(500).json({ error: err?.message || String(err) });
  });

  return api;
}
