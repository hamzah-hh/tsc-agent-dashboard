/**
 * The private Talk Time Cohort report (Anirban_Ref tab).
 *
 * Kept outside cycles/ in privateReports/cohort (+ chunks/rows-N): firestore.rules has no rule for it, so
 * no browser can read it directly, and only GET /api/cohort-report hands it out, to COHORT_REPORT_VIEWERS.
 * Sync warnings about this tab give counts only, never values.
 */
import crypto from 'crypto';
import { adminDb } from './server-firebase-admin';
import { normalizeEmail } from './src/shared/incentive';
import { COHORT_REPORT_VIEWERS, CohortRow, CompanyDay, DiwaliDay, projectionPeriodOf } from './src/shared/cohortReport';
import { sheetDateTime } from './server-clean-sheet';

const CHUNK = 2000;
// Two reports of the same shape: 'cohort' (Anirban_Ref) and 'cohortV2' (Anirban_Cohort_Reportv2, the April onwards attribution)
const headRefOf = (name: string) => adminDb.collection('privateReports').doc(name);
const chunksColOf = (name: string) => headRefOf(name).collection('chunks');

/** COHORT_REPORT_VIEWERS, or the comma-separated COHORT_REPORT_VIEWERS environment variable when set. */
export function canSeeCohortReport(email: string | undefined | null): boolean {
  const list = process.env.COHORT_REPORT_VIEWERS
    ? process.env.COHORT_REPORT_VIEWERS.split(',').map((e) => normalizeEmail(e)).filter(Boolean)
    : COHORT_REPORT_VIEWERS;
  const me = normalizeEmail(email);
  return Boolean(me) && list.includes(me);
}

function headerKey(h: string): string {
  return String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pick(row: Record<string, any>, ...names: string[]): string {
  const values = new Map<string, any>();
  for (const [k, v] of Object.entries(row || {})) values.set(headerKey(k), v);
  for (const n of names) {
    const v = values.get(headerKey(n));
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

/** Reads the tab. Returns the rows plus counts of rows that could not be read (for a warning). */
export function parseCohortRows(rows: any[]): { rows: CohortRow[]; skipped: number } {
  const out: CohortRow[] = [];
  let skipped = 0;
  for (const row of rows || []) {
    // The raw cell: an uploaded .xlsx gives an Excel date number, the Apps Script a 'yyyy-MM-dd ...' text
    const dateCell = Object.entries(row || {}).find(([k]) => headerKey(k) === 'date')?.[1];
    const m = /^(\d{4})-(\d{2})/.exec(sheetDateTime(dateCell)?.day || '');
    const day = Number(pick(row, 'Day_Number', 'Day'));
    const orders = Number(pick(row, 'Order_Count', 'Orders').replace(/,/g, ''));
    const sales = Number(pick(row, 'Sales', 'Revenue').replace(/,/g, ''));
    const category = pick(row, 'Sale_Category', 'Category');
    const cohort = pick(row, 'TT_Cohort', 'Talk Time Cohort');
    if (!m || !Number.isFinite(day) || day < 1 || !Number.isFinite(orders) || !Number.isFinite(sales) || !category || !cohort) {
      skipped++;
      continue;
    }
    out.push({ month: `${m[1]}-${m[2].padStart(2, '0')}`, date: sheetDateTime(dateCell)!.day, label: pick(row, 'Month') || `${m[1]}-${m[2]}`, day, category, cohort, orders, sales });
  }
  return { rows: out, skipped };
}

/**
 * Reads the Company_DOD tab: one row per day and channel (date, channel, sales, order_id, Main_Channel).
 * Rows are added up per day: total, and the Retail, Marketplace and Website Main_Channel groups.
 */
export function parseCompanyDodRows(rows: any[]): { rows: CompanyDay[]; skipped: number } {
  const byDate = new Map<string, CompanyDay>();
  let skipped = 0;
  for (const row of rows || []) {
    const dateCell = Object.entries(row || {}).find(([k]) => headerKey(k) === 'date')?.[1];
    const date = sheetDateTime(dateCell)?.day;
    const sales = Number(pick(row, 'sales', 'Revenue').replace(/,/g, ''));
    const orders = Number(pick(row, 'order_id', 'Orders', 'Order_Count').replace(/,/g, '') || '0');
    const main = pick(row, 'Main_Channel', 'Main Channel').toLowerCase();
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(orders) || !Number.isFinite(sales)) {
      skipped++;
      continue;
    }
    const day = byDate.get(date) || { date, orders: 0, sales: 0, retail: 0, marketplace: 0, website: 0 };
    day.orders += orders;
    day.sales += sales;
    if (main === 'retail') day.retail = (day.retail || 0) + sales;
    else if (main === 'marketplace') day.marketplace = (day.marketplace || 0) + sales;
    else if (main === 'website') day.website = (day.website || 0) + sales;
    byDate.set(date, day);
  }
  return { rows: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), skipped };
}

const companyRef = () => adminDb.collection('privateReports').doc('companyDod');

export async function saveCompanyDod(rows: CompanyDay[]): Promise<void> {
  await companyRef().set({ rows, count: rows.length, updatedAt: new Date().toISOString() });
}

export async function loadCompanyDod(): Promise<CompanyDay[]> {
  const snap = await companyRef().get();
  return snap.exists ? ((snap.data() as any)?.rows as CompanyDay[]) || [] : [];
}

/** Saves the rows in chunks. Rows identical to what is saved are not written again (a quota saver). */
async function saveRowsOf(name: string, rows: CohortRow[]): Promise<void> {
  const hash = crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  const prev = await headRefOf(name).get();
  const prevData: any = prev.exists ? prev.data() : {};
  if (prevData?.hash === hash) return;
  const prevChunks = prevData?.chunks || 0;
  const parts: CohortRow[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) parts.push(rows.slice(i, i + CHUNK));
  const batch = adminDb.batch();
  parts.forEach((p, i) => batch.set(chunksColOf(name).doc(`rows-${i}`), { rows: p }));
  for (let i = parts.length; i < prevChunks; i++) batch.delete(chunksColOf(name).doc(`rows-${i}`));
  batch.set(headRefOf(name), { chunks: parts.length, count: rows.length, hash, updatedAt: new Date().toISOString() });
  await batch.commit();
}

async function loadRowsOf(name: string): Promise<{ rows: CohortRow[]; updatedAt: string | null }> {
  const head = await headRefOf(name).get();
  if (!head.exists) return { rows: [], updatedAt: null };
  const d: any = head.data();
  const parts = await Promise.all(Array.from({ length: d.chunks || 0 }, (_, i) => chunksColOf(name).doc(`rows-${i}`).get()));
  return { rows: parts.flatMap((p: any) => (p.exists ? p.data()?.rows || [] : [])), updatedAt: d.updatedAt || null };
}

export const saveCohortRows = (rows: CohortRow[]) => saveRowsOf('cohort', rows);
export const loadCohortRows = () => loadRowsOf('cohort');
/** Anirban_Cohort_Reportv2: the same report with the April onwards attribution. */
export const saveCohortV2Rows = (rows: CohortRow[]) => saveRowsOf('cohortV2', rows);
export const loadCohortV2Rows = () => loadRowsOf('cohortV2');

/** How much is saved (a count and a time, never the report's numbers), for the monitor. */
export async function cohortReportStatus(): Promise<{ count: number; updatedAt: string | null }> {
  const head = await headRefOf('cohort').get();
  const d: any = head.exists ? head.data() : {};
  return { count: d.count || 0, updatedAt: d.updatedAt || null };
}

/**
 * Reads the projection tabs (one row per day). Code.gs tags each row with its tab in `Projection_Tab`
 * (Diwali_Projection, December2026_Projection, ...), which becomes the day's period. A row without a date is
 * counted in `skipped`.
 */
export function parseDiwaliRows(rows: any[]): { rows: DiwaliDay[]; skipped: number } {
  const out: DiwaliDay[] = [];
  let skipped = 0;
  const n = (row: Record<string, any>, ...names: string[]) => {
    const s = pick(row, ...names).replace(/[,%\s]/g, '');
    const x = Number(s);
    return s !== '' && Number.isFinite(x) ? x : 0;
  };
  for (const row of rows || []) {
    const dateCell = Object.entries(row || {}).find(([k]) => headerKey(k) === 'date')?.[1];
    const date = sheetDateTime(dateCell)?.day;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      skipped++;
      continue;
    }
    const sp = pick(row, 'Sale_Percentage', 'Sale Percentage');
    const spn = Number(sp.replace(/[,%\s]/g, ''));
    out.push({
      period: projectionPeriodOf(pick(row, 'Projection_Tab') || 'Diwali_Projection'),
      date,
      dow: pick(row, 'DoW'),
      weekFlag: pick(row, 'Week_Flag'),
      salePct: sp !== '' && Number.isFinite(spn) ? (spn > 1 ? spn / 100 : spn) : null,
      projection: n(row, 'Company_Projection'),
      actual: n(row, 'Company_Actual'),
      attributed: n(row, 'Attributed_Revenue'),
      threeMin: n(row, '3_min_Revenue', '3_Minute_Revenue'),
    });
  }
  return { rows: out.sort((a, b) => a.date.localeCompare(b.date) || String(a.period).localeCompare(String(b.period))), skipped };
}

const diwaliRef = () => adminDb.collection('privateReports').doc('diwali');

/**
 * Saves projection days per period: the periods in `rows` replace their saved days, every other period stays.
 * Each monthly sheet sends only its own Projection_<Month><Year> tab, so the earlier months must be kept.
 */
export async function saveDiwali(rows: DiwaliDay[]): Promise<void> {
  const periodOf = (d: DiwaliDay) => d.period || 'Diwali';
  const incoming = new Set(rows.map(periodOf));
  const kept = (await loadDiwali()).filter((d) => !incoming.has(periodOf(d)));
  const merged = [...kept, ...rows].sort((a, b) => a.date.localeCompare(b.date) || periodOf(a).localeCompare(periodOf(b)));
  await diwaliRef().set({ rows: merged, count: merged.length, updatedAt: new Date().toISOString() });
}

/** The Quality tab of the main sheet (every month), as it was sent. Each monthly sync uses it. */
const mainQualityRef = () => adminDb.collection('privateReports').doc('mainQuality');

export async function saveMainQuality(rows: any[]): Promise<void> {
  await mainQualityRef().set({ rows, count: rows.length, updatedAt: new Date().toISOString() });
}

export async function loadMainQuality(): Promise<{ rows: any[]; updatedAt: string | null }> {
  const snap = await mainQualityRef().get();
  const data: any = snap.exists ? snap.data() : null;
  return { rows: Array.isArray(data?.rows) ? data.rows : [], updatedAt: data?.updatedAt || null };
}

export async function loadDiwali(): Promise<DiwaliDay[]> {
  const snap = await diwaliRef().get();
  return snap.exists ? ((snap.data() as any)?.rows as DiwaliDay[]) || [] : [];
}
