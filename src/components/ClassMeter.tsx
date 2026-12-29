import React from 'react';
import { Plan } from '../shared/types';
import { formatCurrencyINR } from '../shared/incentive';
import { classRank, classSteps, scaleMaxPct } from '../shared/classes';
import { isSlabPlan } from '../shared/plans';

interface ClassMeterProps {
  plan: Plan;
  sales: number;
  achievementPct: number;
  className: string;
  /** A button next to the "more reaches class" line. */
  action?: (next: { name: string; minSales: number }) => React.ReactNode;
}

/** The SmartGRID meter: how far the sales have come, where each class starts, and what the next one needs. */
export function ClassMeter({ plan, sales, achievementPct, className, action }: ClassMeterProps) {
  const steps = classSteps(plan);
  const slab = isSlabPlan(plan);
  // Slab plans measure rupees against the top slab, with the same margin the percentage scale has
  const slabMax = (steps.at(-1)?.minSales || 1) * 1.125;
  const position = (pct: number, rupees: number) => Math.min(100, Math.max(0, slab ? (rupees / slabMax) * 100 : (pct / scaleMaxPct(plan)) * 100));
  const rank = classRank(plan, className);
  const next = steps.find((s) => classRank(plan, s.name) > rank);

  return (
    <div className="ladder">
      <div
        className="meter"
        style={{ '--fill': `${position(achievementPct, sales)}%` } as React.CSSProperties}
        role="img"
        aria-label={`${achievementPct.toFixed(1)}% of target`}
      />
      <ol className="ladder-marks">
        {steps.map((s) => (
          <li key={s.name} className={rank >= classRank(plan, s.name) ? 'is-reached' : undefined} style={{ left: `${position(s.abovePct, s.minSales)}%` }}>
            <span className="word">Class </span>
            {s.name}
            <small>{s.limitText}</small>
          </li>
        ))}
      </ol>
      <div className="ladder-next">
        {next ? (
          <span>
            <strong>{formatCurrencyINR(Math.max(0, next.minSales - sales))} more</strong> reaches class {next.name}, which pays {next.ratePct}%
          </span>
        ) : (
          <span>You are in the top class</span>
        )}
        {next && action?.(next)}
      </div>
    </div>
  );
}
