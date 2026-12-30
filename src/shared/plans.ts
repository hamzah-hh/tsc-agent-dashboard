import { Cycle, Plan, PreSalesIncentiveKey, PreSalesPlan, RevenueIncentiveKey } from './types';
import { REVENUE_TYPES } from './cycleRules';

export const standardClasses = [
  { name: 'NQ', abovePct: 0, rate: 0 },
  { name: 'A', abovePct: 90, rate: 0.0015 },
  { name: 'B', abovePct: 100, rate: 0.003 },
  { name: 'C', abovePct: 120, rate: 0.0045 },
  { name: 'D', abovePct: 160, rate: 0.006 },
];

export const standardBonuses = {
  quality: {
    high: 90,
    mid: 85,
    amounts: {
      NQ: [1000, 800] as [number, number],
      A: [1300, 1000] as [number, number],
      B: [1300, 1000] as [number, number],
      C: [1500, 1100] as [number, number],
      D: [2500, 1500] as [number, number],
    },
  },
  connects: {
    high: 145,
    mid: 140,
    amounts: {
      NQ: [1100, 800] as [number, number],
      A: [1300, 900] as [number, number],
      B: [1300, 900] as [number, number],
      C: [1500, 1100] as [number, number],
      D: [2500, 1500] as [number, number],
    },
  },
  talkMinutes: {
    high: 180,
    mid: 165,
    amounts: {
      NQ: [1000, 700] as [number, number],
      A: [1500, 1000] as [number, number],
      B: [1500, 1000] as [number, number],
      C: [1800, 1250] as [number, number],
      D: [3000, 1800] as [number, number],
    },
  },
};

export const defaultHOPlan: Plan = {
  target: 9000000,
  classes: standardClasses,
  bonuses: standardBonuses,
  visitTiers: [
    { tier: 1, min: 110, payout: 2200 },
    { tier: 2, min: 160, payout: 4000 },
    { tier: 3, min: 200, payout: 5000 },
    { tier: 4, min: 220, payout: 7000 },
  ],
  deductionRules: [],
};

export const defaultSTOREPlan: Plan = {
  target: 13000000,
  classes: standardClasses,
  bonuses: standardBonuses,
  visitTiers: [
    { tier: 1, min: 225, payout: 2200 },
    { tier: 2, min: 290, payout: 4000 },
    { tier: 3, min: 360, payout: 5000 },
    { tier: 4, min: 420, payout: 7000 },
  ],
  deductionRules: [],
};

// Pre Sales (Agent_Tier "PreSales", location Dighe): two incentives, and BOTH are paid only when
// the Quality Score is at least the gate. Values are whole numbers (same rounding as the other plans).
export const defaultPreSalesPlan: PreSalesPlan = {
  qualityGate: 85,
  calls: [
    { min: 101, payout: 500 },
    { min: 116, payout: 1000 },
    { min: 131, payout: 2000 },
  ],
  talkSeconds: [
    { min: 166, payout: 500 },
    { min: 181, payout: 1000 },
    { min: 211, payout: 2000 },
  ],
  talkMethod: 'weighted',
};

const sameLocation = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** The location's own structure for this Agent Type, if the cycle has one. */
export function locationPlanOf(cycle: Cycle | null | undefined, type: 'HO' | 'STORE', location?: string | null): Plan | undefined {
  if (!location || !cycle?.locationPlans) return undefined;
  const hit = Object.entries(cycle.locationPlans).find(([loc]) => sameLocation(loc, location));
  return hit?.[1]?.[type];
}

/**
 * The revenue plan for an Agent Type: the location's own structure when the cycle has one for the agent's location,
 * else the cycle's plan for the type, else the built-in default.
 */
export function getRevenuePlan(cycle: Cycle | null | undefined, type: 'HO' | 'STORE', location?: string | null): Plan {
  return withSlabPositions(locationPlanOf(cycle, type, location) ?? cycle?.plans?.[type] ?? (type === 'HO' ? defaultHOPlan : defaultSTOREPlan));
}

/** Short status of an Achievement Ladder result: "80%+ step", "no step", "100%+: class pays". */
export function ladderLabel(l: { step: number; minPct: number; below100: boolean }): string {
  if (!l.below100) return '100%+: class pays';
  return l.step > 0 ? `${l.minPct}%+ step` : 'no step';
}

/** True unless the plan switched this incentive type off for the cycle. */
export function isOn(plan: { disabled?: string[] } | null | undefined, key: RevenueIncentiveKey | PreSalesIncentiveKey): boolean {
  return !(plan?.disabled || []).includes(key);
}

/** False when nothing in the plan pays: these agents have no incentive in this cycle. */
export function paysIncentive(plan: Plan | PreSalesPlan): boolean {
  if ('talkSeconds' in plan) return isOn(plan, 'calls') || isOn(plan, 'talkSeconds');
  // The ladder and the kicker pay nothing without settings, whatever their switch says
  return REVENUE_TYPES.some((t) => isOn(plan, t.key) && (t.key !== 'ladder' || plan.ladder) && (t.key !== 'kicker' || plan.kicker));
}

export function isSlabPlan(plan: Plan | null | undefined): boolean {
  return plan?.classMode === 'slab';
}

/**
 * Slab mode: every screen places classes on a "% of target" scale, so each slab also gets the % of the target
 * its rupee limit stands for (abovePct). Only positions use it; the class itself is chosen by minSales.
 */
export function withSlabPositions(plan: Plan): Plan {
  if (plan.classMode !== 'slab') return plan;
  const target = plan.target > 0 ? plan.target : 0;
  return {
    ...plan,
    classes: plan.classes.map((c) => ({
      ...c,
      abovePct: target > 0 ? Math.round(((c.minSales ?? 0) * 10000) / target) / 100 : 0,
    })),
  };
}

/** The cycle's Pre Sales plan, or the built-in default. */
export function getPreSalesPlan(cycle: Cycle | null | undefined): PreSalesPlan {
  return cycle?.plans?.PRE_SALES ?? defaultPreSalesPlan;
}
