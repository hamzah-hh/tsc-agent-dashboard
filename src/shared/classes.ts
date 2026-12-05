import { Plan, PlanClass } from './types';
import { minSalesForClass } from './planning';
import { formatCurrencyINR } from './incentive';

/**
 * Screens show the revenue classes from the cycle's plan, never a fixed 90 / 100 / 120 / 160.
 * When the Super Admin changes the class limits in the cycle record, every label follows.
 */

export interface ClassStep {
  name: string; // "A"
  abovePct: number; // 90 = revenue must be MORE than 90% of the target
  rate: number; // 0.0015
  ratePct: string; // "0.15"
  minSales: number; // smallest revenue that reaches the class (strictly above the limit)
  /** Short limit for chips and scales: ">90%" (achievement) or "₹36.5L+" (slab) */
  limitText: string;
  /** Limit in a sentence: "more than 90% of the target" or "₹36,50,000 or more in sales" */
  limitLong: string;
  isFirst: boolean;
  isTop: boolean;
}

/** The qualifying classes (everything above the 0% "not qualified" entry), lowest first. */
export function qualifyingClasses(plan: Plan): PlanClass[] {
  if (plan.classMode === 'slab') {
    return [...(plan.classes || [])].filter((c) => (c.minSales ?? 0) > 0).sort((a, b) => (a.minSales ?? 0) - (b.minSales ?? 0));
  }
  return [...(plan.classes || [])].filter((c) => c.abovePct > 0).sort((a, b) => a.abovePct - b.abovePct);
}

/** True for the "not qualified" entry (0% / no slab). */
export function isNotQualifiedClass(plan: Plan, c: PlanClass): boolean {
  return plan.classMode === 'slab' ? (c.minSales ?? 0) <= 0 : c.abovePct <= 0;
}

/** Rupees in lakhs for tight labels: 3650000 -> "₹36.5L"; below one lakh the full amount. */
export function lakhs(amount: number): string {
  if (Math.abs(amount) < 100000) return formatCurrencyINR(amount);
  return `₹${Number((amount / 100000).toFixed(2))}L`;
}

/** Short limit of a class: ">90%" or "₹36.5L+". */
export function classLimitText(plan: Plan, c: PlanClass): string {
  return plan.classMode === 'slab' ? `${lakhs(minSalesForClass(plan, c.name))}+` : `>${c.abovePct}%`;
}

/** The limit in a sentence: "more than 90% of the target" or "₹36,50,000 or more in sales". */
export function classLimitLong(plan: Plan, c: PlanClass): string {
  return plan.classMode === 'slab'
    ? `${formatCurrencyINR(minSalesForClass(plan, c.name))} or more in sales`
    : `more than ${c.abovePct}% of the target`;
}

/** The "not qualified" row: "Up to 90% (Not Qualified)" or "Below ₹36.5L (Not Qualified)". */
export function notQualifiedText(plan: Plan): string {
  const first = qualifyingClasses(plan)[0];
  if (!first) return 'Not Qualified';
  return plan.classMode === 'slab' ? `Below ${lakhs(minSalesForClass(plan, first.name))} (Not Qualified)` : `Up to ${first.abovePct}% (Not Qualified)`;
}

export function classSteps(plan: Plan): ClassStep[] {
  const list = qualifyingClasses(plan);
  return list.map((c, i) => ({
    name: c.name,
    abovePct: c.abovePct,
    rate: c.rate,
    ratePct: (c.rate * 100).toFixed(2),
    minSales: minSalesForClass(plan, c.name),
    limitText: classLimitText(plan, c),
    limitLong: classLimitLong(plan, c),
    isFirst: i === 0,
    isTop: i === list.length - 1,
  }));
}

/** Position of a class in the plan (the "not qualified" class is 0). */
export function classRank(plan: Plan, className: string): number {
  const i = (plan.classes || []).findIndex((c) => c.name === className);
  return i < 0 ? 0 : i;
}

/** The right-hand end of the percentage scales: the top limit plus a margin, rounded up to 10. */
export function scaleMaxPct(plan: Plan): number {
  const top = classSteps(plan).at(-1)?.abovePct ?? 100;
  return Math.ceil((top + top * 0.125) / 10) * 10;
}
