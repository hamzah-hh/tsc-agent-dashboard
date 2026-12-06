import type { AchievementLadder, BehaviourKicker, BonusBandConfig, ClassMode, Cycle, DeductionRule, Plan, PlanClass, PreSalesIncentiveKey, PreSalesPlan, PreSalesTier, RevenueIncentiveKey, VisitTier } from './types';

/**
 * Checks an incentive cycle typed into the Admin screen and returns a clean copy, or the problems in plain English.
 * Used by the browser (to show problems before saving) and by the server (which never trusts the browser).
 *
 * Classes are named by position (NQ, then A, B, C...); bonus amounts are looked up by those names.
 */

/** Class names by position: NQ (no class) first, then A, B, C... A plan has 1 to MAX_CLASSES classes after NQ. */
export const CLASS_LETTERS = 'ABCDEFGH';
export const MAX_CLASSES = CLASS_LETTERS.length;
export const classNameAt = (i: number) => (i === 0 ? 'NQ' : CLASS_LETTERS[i - 1]);
export const BONUS_KEYS = ['quality', 'connects', 'talkMinutes'] as const;
export const BONUS_LABELS: Record<(typeof BONUS_KEYS)[number], string> = {
  quality: 'Quality score',
  connects: 'Unique connects a day',
  talkMinutes: 'Talk minutes a day',
};
export const REVENUE_TYPES: { key: RevenueIncentiveKey; label: string }[] = [
  { key: 'revenue', label: 'Revenue incentive (class rate)' },
  { key: 'quality', label: 'Quality bonus' },
  { key: 'connects', label: 'Connects bonus' },
  { key: 'talkMinutes', label: 'Talk time bonus' },
  { key: 'visits', label: 'Store-visit rider' },
  { key: 'ladder', label: 'Achievement Ladder (below 100%)' },
  { key: 'kicker', label: 'Behaviour Kicker' },
];

/** Placeholders a new Achievement Ladder or Behaviour Kicker starts from in the editor (to be changed). */
export const DEFAULT_LADDER: AchievementLadder = { payType: 'fixed', combine: 'replace', steps: [{ minPct: 80, value: 1000 }, { minPct: 90, value: 2000 }] };
export const DEFAULT_KICKER: BehaviourKicker = { minActiveDays: 22, minQuality: 85, amount: 1500 };
export const PRE_SALES_TYPES: { key: PreSalesIncentiveKey; label: string }[] = [
  { key: 'calls', label: 'Calls incentive' },
  { key: 'talkSeconds', label: 'Talk time incentive' },
  { key: 'qualityGate', label: 'Quality gate (off: pays whatever the Quality Score)' },
];

/** The switched-off types, keeping only known keys, in a fixed order. */
function checkDisabled<K extends string>(raw: unknown, all: { key: K }[]): K[] {
  const list = Array.isArray(raw) ? raw : [];
  return all.map((t) => t.key).filter((k) => list.includes(k));
}

export const MAX_TIERS = 6;
export const MAX_LOCATIONS = 10;
export const MAX_DEDUCTIONS = 10;

const CYCLE_ID_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type CycleCheck = { ok: true; id: string; cycle: Omit<Cycle, 'status'> } | { ok: false; errors: string[] };

/** The spreadsheet id in a Google Sheets link, or null. */
export function sheetIdOf(url?: string): string | null {
  const m = String(url || '').match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/);
  return m ? m[1] : null;
}

/**
 * Sync payload keys of the report tabs that live only in the fixed main sheet (AppConfig.reportsSheetUrl).
 * Quality also lives there but is handled on its own (stored, then used by every monthly sync); the projection
 * (Projection_<Month><Year>) lives in each monthly sheet and is kept per month.
 */
export const REPORT_TAB_KEYS = {
  cohortRows: 'Anirban_Ref',
  cohortV2Rows: 'Anirban_Cohort_Reportv2',
  companyDodRows: 'Company_DOD',
  businessOverviewRows: 'Business_Overview',
} as const;

/** Every tab name the main sheet carries, for the Admin text. */
export const MAIN_SHEET_TABS = ['Quality', 'Anirban_Ref', 'Anirban_Cohort_Reportv2', 'Company_DOD', 'Business_Overview'] as const;

/** Every tab name a monthly sheet carries (each may end in _<Month><Year>), for the Admin text. */
export const MONTHLY_SHEET_TABS = ['Agents', 'Orders', 'Visits', 'PreSales', 'Dialer', 'Breaks', 'Targets', 'Projection'] as const;

/** Sync payload keys of the agent (incentive) tabs, which live in each cycle's own sheet. */
export const AGENT_TAB_KEYS = ['agentsRows', 'ordersRows', 'visitsRows', 'dialerRows', 'preSalesRows', 'qualityRows', 'breaksRows', 'targetsRows'] as const;

/** A cycle id made from its name: "December 2026" -> "december-2026". */
export function cycleIdFromName(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function isRealDate(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Turns a typed value into a number; '' and anything not numeric become NaN. */
function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim());
  return NaN;
}

class Errors {
  list: string[] = [];
  add(msg: string) {
    if (!this.list.includes(msg)) this.list.push(msg);
  }
  /** A whole number between min and max, or NaN after recording the problem. */
  int(v: unknown, label: string, min: number, max: number): number {
    const n = num(v);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      this.add(`${label} must be a whole number.`);
      return NaN;
    }
    if (n < min || n > max) {
      this.add(`${label} must be between ${min.toLocaleString('en-IN')} and ${max.toLocaleString('en-IN')}.`);
      return NaN;
    }
    return n;
  }
  /** Any number between min and max (decimals allowed), or NaN after recording the problem. */
  dec(v: unknown, label: string, min: number, max: number): number {
    const n = num(v);
    if (!Number.isFinite(n)) {
      this.add(`${label} must be a number.`);
      return NaN;
    }
    if (n < min || n > max) {
      this.add(`${label} must be between ${min} and ${max}.`);
      return NaN;
    }
    return n;
  }
}

function checkTiers<T extends { min: number; payout: number }>(raw: unknown, label: string, unit: string, e: Errors): T[] {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length === 0) e.add(`${label}: add at least one step.`);
  if (list.length > MAX_TIERS) e.add(`${label}: at most ${MAX_TIERS} steps.`);
  const out: any[] = [];
  let prev = -Infinity;
  list.slice(0, MAX_TIERS).forEach((t: any, i: number) => {
    const min = e.int(t?.min, `${label}, step ${i + 1}: ${unit}`, 1, 1_000_000);
    const payout = e.int(t?.payout, `${label}, step ${i + 1}: payout`, 0, 10_000_000);
    if (Number.isFinite(min)) {
      if (min <= prev) e.add(`${label}: each step must need more ${unit} than the one before.`);
      prev = min;
    }
    out.push({ min, payout });
  });
  return out;
}

function checkBonus(raw: any, label: string, isQuality: boolean, e: Errors, classNames: string[]): BonusBandConfig {
  const max = isQuality ? 100 : 100_000;
  const high = e.dec(raw?.high, `${label}: High threshold`, 0, max);
  const mid = e.dec(raw?.mid, `${label}: Mid threshold`, 0, max);
  if (Number.isFinite(high) && Number.isFinite(mid) && mid > high) e.add(`${label}: the Mid threshold cannot be above the High threshold.`);
  const amounts: Record<string, [number, number]> = {};
  for (const c of classNames) {
    const pair = raw?.amounts?.[c];
    const h = e.int(Array.isArray(pair) ? pair[0] : undefined, `${label}, class ${c}: High amount`, 0, 10_000_000);
    const m = e.int(Array.isArray(pair) ? pair[1] : undefined, `${label}, class ${c}: Mid amount`, 0, 10_000_000);
    if (Number.isFinite(h) && Number.isFinite(m) && m > h) e.add(`${label}, class ${c}: the Mid amount cannot be above the High amount.`);
    amounts[c] = [h, m];
  }
  return { high, mid, amounts };
}

function checkDeductions(raw: unknown, label: string, e: Errors): DeductionRule[] {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > MAX_DEDUCTIONS) e.add(`${label}: at most ${MAX_DEDUCTIONS} deduction rules.`);
  return list.slice(0, MAX_DEDUCTIONS).map((r: any, i: number) => {
    const where = `${label}, deduction ${i + 1}`;
    const metric = r?.metric === 'absentDays' || r?.metric === 'qualityScore' ? r.metric : (e.add(`${where}: choose what it checks.`), 'qualityScore');
    const op = ['<', '<=', '>', '>=', '='].includes(r?.op) ? r.op : (e.add(`${where}: choose a comparison.`), '<');
    const type = r?.type === 'fixed' || r?.type === 'percent' ? r.type : (e.add(`${where}: choose rupees or percent.`), 'fixed');
    const threshold = e.dec(r?.threshold, `${where}: threshold`, 0, metric === 'qualityScore' ? 100 : 366);
    const value = type === 'percent' ? e.dec(r?.value, `${where}: percent`, 0, 100) : e.int(r?.value, `${where}: amount`, 0, 10_000_000);
    return { metric, op, threshold, type, value } as DeductionRule;
  });
}

function checkLadder(raw: any, label: string, e: Errors): AchievementLadder | undefined {
  if (!raw) return undefined;
  const where = `${label}, Achievement Ladder`;
  const payType = raw.payType === 'rate' ? 'rate' : 'fixed';
  const combine = raw.combine === 'onlyNQ' || raw.combine === 'stack' ? raw.combine : 'replace';
  const list: any[] = Array.isArray(raw.steps) ? raw.steps : [];
  if (list.length === 0) e.add(`${where}: add at least one step.`);
  if (list.length > MAX_TIERS) e.add(`${where}: at most ${MAX_TIERS} steps.`);
  let prev = -Infinity;
  const steps = list.slice(0, MAX_TIERS).map((st, i) => {
    const minPct = e.dec(st?.minPct, `${where}, step ${i + 1}: achievement %`, 1, 99.99);
    if (Number.isFinite(minPct)) {
      if (minPct <= prev) e.add(`${where}: each step must need a higher achievement than the one before.`);
      prev = minPct;
    }
    const value =
      payType === 'rate'
        ? e.dec(st?.value, `${where}, step ${i + 1}: rate`, 0, 0.05)
        : e.int(st?.value, `${where}, step ${i + 1}: amount`, 0, 10_000_000);
    return { minPct, value: payType === 'rate' && Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : value };
  });
  return { payType, combine, steps };
}

function checkKicker(raw: any, label: string, e: Errors): BehaviourKicker | undefined {
  if (!raw) return undefined;
  const where = `${label}, Behaviour Kicker`;
  return {
    minActiveDays: e.dec(raw.minActiveDays, `${where}: minimum active days`, 0, 31),
    minQuality: e.dec(raw.minQuality, `${where}: minimum Quality Score`, 0, 100),
    amount: e.int(raw.amount, `${where}: amount`, 0, 10_000_000),
  };
}

function checkRevenuePlan(raw: any, label: string, e: Errors): Plan {
  const target = e.int(raw?.target, `${label}: cycle target`, 1, 100_000_000_000);
  const classMode: ClassMode = raw?.classMode === 'slab' ? 'slab' : 'achievement';
  const slab = classMode === 'slab';

  // Classes in order: NQ first, then 1 to MAX_CLASSES classes, named A, B, C... by position
  const rawClasses: any[] = Array.isArray(raw?.classes) ? raw.classes : [];
  const ordered = rawClasses[0]?.name === 'NQ' ? rawClasses : [{ name: 'NQ' }, ...rawClasses];
  if (ordered.length < 2) e.add(`${label}: add at least one class.`);
  if (ordered.length > MAX_CLASSES + 1) e.add(`${label}: at most ${MAX_CLASSES} classes.`);
  const classes: PlanClass[] = ordered.slice(0, MAX_CLASSES + 1).map((c: any, i: number) => {
    const name = classNameAt(i);
    if (name === 'NQ') return slab ? { name, abovePct: 0, rate: 0, minSales: 0 } : { name, abovePct: 0, rate: 0 };
    const rate = e.dec(c.rate, `${label}, class ${name}: rate`, 0, 0.05);
    // Stored to 6 decimal places so 0.15% is exactly 0.0015
    const cleanRate = Number.isFinite(rate) ? Math.round(rate * 1e6) / 1e6 : rate;
    if (slab) {
      // abovePct is worked out from the target when the plan is read (getRevenuePlan), for the scales only
      const minSales = e.int(c.minSales, `${label}, class ${name}: sales from (₹)`, 1, 100_000_000_000);
      return { name, abovePct: 0, rate: cleanRate, minSales };
    }
    const abovePct = e.dec(c.abovePct, `${label}, class ${name}: sales above % of target`, 0.01, 1000);
    return { name, abovePct, rate: cleanRate };
  });
  const limitOf = (c: PlanClass) => (slab ? (c.minSales ?? NaN) : c.abovePct);
  for (let i = 2; i < classes.length; i++) {
    const a = classes[i - 1];
    const b = classes[i];
    if (Number.isFinite(limitOf(a)) && Number.isFinite(limitOf(b)) && limitOf(b) <= limitOf(a)) {
      e.add(`${label}: class ${b.name} must need more sales than class ${a.name}.`);
    }
  }

  const bonuses = {
    quality: checkBonus(raw?.bonuses?.quality, `${label}, ${BONUS_LABELS.quality} bonus`, true, e, classes.map((c) => c.name)),
    connects: checkBonus(raw?.bonuses?.connects, `${label}, ${BONUS_LABELS.connects} bonus`, false, e, classes.map((c) => c.name)),
    talkMinutes: checkBonus(raw?.bonuses?.talkMinutes, `${label}, ${BONUS_LABELS.talkMinutes} bonus`, false, e, classes.map((c) => c.name)),
  };

  const visitTiers: VisitTier[] = checkTiers<{ min: number; payout: number }>(raw?.visitTiers, `${label}, store-visit rider`, 'visits', e).map((t, i) => ({
    tier: i + 1,
    min: t.min,
    payout: t.payout,
  }));

  const ladder = checkLadder(raw?.ladder, label, e);
  const kicker = checkKicker(raw?.kicker, label, e);
  const disabled = checkDisabled(raw?.disabled, REVENUE_TYPES);
  // A type with no settings (ladder, kicker) pays nothing whatever its switch says
  const paying = REVENUE_TYPES.filter((t) => !disabled.includes(t.key) && (t.key !== 'ladder' || ladder) && (t.key !== 'kicker' || kicker));
  if (paying.length === 0) e.add(`${label}: at least one incentive type must stay on.`);
  return {
    target,
    classMode,
    ...(disabled.length ? { disabled } : {}),
    ...(ladder ? { ladder } : {}),
    ...(kicker ? { kicker } : {}),
    classes,
    bonuses,
    visitTiers,
    deductionRules: checkDeductions(raw?.deductionRules, label, e),
  };
}

function checkPreSalesPlan(raw: any, e: Errors): PreSalesPlan {
  const label = 'Pre Sales plan';
  const qualityGate = e.dec(raw?.qualityGate, `${label}: quality gate`, 0, 100);
  const calls = checkTiers<PreSalesTier>(raw?.calls, `${label}, calls a day`, 'calls', e);
  const talkSeconds = checkTiers<PreSalesTier>(raw?.talkSeconds, `${label}, talk seconds a call`, 'seconds', e);
  const talkMethod = raw?.talkMethod === 'simple' ? 'simple' : 'weighted';
  const disabled = checkDisabled(raw?.disabled, PRE_SALES_TYPES);
  if (disabled.includes('calls') && disabled.includes('talkSeconds')) e.add(`${label}: at least one of the two incentives must stay on.`);
  return { qualityGate, ...(disabled.length ? { disabled } : {}), calls, talkSeconds, talkMethod };
}

/** Checks a whole cycle. `id` is the stored id (lower case letters, digits and dashes). */
export function checkCycle(id: unknown, raw: any): CycleCheck {
  const e = new Errors();
  const cleanId = typeof id === 'string' ? id.trim() : '';
  if (!CYCLE_ID_RE.test(cleanId)) e.add('Cycle id: 3 to 40 lower-case letters, digits or dashes, starting with a letter or digit.');

  const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
  if (!name) e.add('Give the cycle a name.');
  else if (name.length > 60) e.add('The name can be at most 60 characters.');

  const startDate = raw?.startDate;
  const endDate = raw?.endDate;
  if (!isRealDate(startDate)) e.add('Choose a start date.');
  if (!isRealDate(endDate)) e.add('Choose an end date.');
  if (isRealDate(startDate) && isRealDate(endDate)) {
    if (endDate < startDate) e.add('The end date cannot be before the start date.');
    else if ((Date.parse(endDate) - Date.parse(startDate)) / 86400000 > 366) e.add('A cycle can be at most one year long.');
  }
  const workingDaysPerWeek = e.int(raw?.workingDaysPerWeek, 'Working days a week', 1, 7);
  const sheetUrl = typeof raw?.sheetUrl === 'string' ? raw.sheetUrl.trim() : '';
  if (sheetUrl && !sheetIdOf(sheetUrl)) e.add('The Google Sheet link must look like https://docs.google.com/spreadsheets/d/...');

  const plans = {
    HO: checkRevenuePlan(raw?.plans?.HO, 'HO plan', e),
    STORE: checkRevenuePlan(raw?.plans?.STORE, 'Store plan', e),
    PRE_SALES: checkPreSalesPlan(raw?.plans?.PRE_SALES, e),
  };

  // Separate structures for single locations (empty entries are dropped)
  const locationPlans: Record<string, { HO?: Plan; STORE?: Plan }> = {};
  const rawLoc = raw?.locationPlans && typeof raw.locationPlans === 'object' ? raw.locationPlans : {};
  const locKeys = Object.keys(rawLoc);
  if (locKeys.length > MAX_LOCATIONS) e.add(`At most ${MAX_LOCATIONS} locations can have their own structure.`);
  const seenLoc = new Set<string>();
  for (const key of locKeys.slice(0, MAX_LOCATIONS)) {
    const loc = key.trim();
    if (!loc || loc.length > 40) {
      e.add('A location name for a separate structure is missing or too long.');
      continue;
    }
    if (seenLoc.has(loc.toLowerCase())) {
      e.add(`${loc} has two separate structures; keep one.`);
      continue;
    }
    seenLoc.add(loc.toLowerCase());
    const entry: { HO?: Plan; STORE?: Plan } = {};
    if (rawLoc[key]?.HO) entry.HO = checkRevenuePlan(rawLoc[key].HO, `HO plan (${loc})`, e);
    if (rawLoc[key]?.STORE) entry.STORE = checkRevenuePlan(rawLoc[key].STORE, `Store plan (${loc})`, e);
    if (entry.HO || entry.STORE) locationPlans[loc] = entry;
  }

  if (e.list.length > 0) return { ok: false, errors: e.list };
  return {
    ok: true,
    id: cleanId,
    cycle: { name, startDate, endDate, workingDaysPerWeek, ...(sheetUrl ? { sheetUrl } : {}), plans, ...(Object.keys(locationPlans).length ? { locationPlans } : {}) },
  };
}

/** Cycles whose dates overlap the given range (for a warning; overlapping cycles are allowed). */
export function overlappingCycles(
  id: string,
  startDate: string,
  endDate: string,
  others: { id: string; name?: string; startDate?: string; endDate?: string }[]
): { id: string; name?: string }[] {
  return others.filter((o) => o.id !== id && o.startDate && o.endDate && o.startDate <= endDate && o.endDate >= startDate);
}
