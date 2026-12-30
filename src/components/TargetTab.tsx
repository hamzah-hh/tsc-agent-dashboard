import { useState } from 'react';
import { AgentRecord, Cycle, Plan } from '../shared/types';
import { formatCurrencyINR, formatNumberINR } from '../shared/incentive';
import { calculateRemainingWorkingDays, minSalesForClass, requiredPerDay } from '../shared/planning';
import { classLimitText, isNotQualifiedClass, notQualifiedText } from '../shared/classes';
import { isOn, isSlabPlan, paysIncentive } from '../shared/plans';
import { csvName, csvStamp } from '../utils/csv';
import { ExportCsvButton } from './ExportCsvButton';
import { TierSlabSection } from './TierSlabSection';
import { soundFx } from '../utils/audio';

interface TargetTabProps {
  agentRecord: AgentRecord | null;
  plan: Plan;
  cycle: Cycle;
  onNavigateToSimulator: (presetSales: number) => void;
}

/** Targets and goals: what each class needs and pays, and a planner for the daily sales pace. */
export function TargetTab({ agentRecord, plan, cycle, onNavigateToSimulator }: TargetTabProps) {
  // Hooks stay above every early return (a record that arrives later must not change the hook order).
  // null = the agent has not touched the slider yet, so it follows the live numbers.
  const [chosenPace, setChosenPace] = useState<number | null>(null);

  // The overview at the top of the page already says that there is no data
  if (!agentRecord || !agentRecord.totals) return null;

  const { totals, lastDataDate, result } = agentRecord;
  const sales = totals.sales || 0;
  const daysLeft = calculateRemainingWorkingDays(lastDataDate, cycle.startDate, cycle.endDate, cycle.workingDaysPerWeek);
  const dailyAvg = totals.activeDays > 0 ? sales / totals.activeDays : 0;
  const paceForTarget = requiredPerDay(plan.target, sales, daysLeft);

  const classIndex = plan.classes.findIndex((c) => c.name === result.className);
  const paid = paysIncentive(plan);
  const nextClass = paid && classIndex >= 0 ? plan.classes[classIndex + 1] : undefined;

  const pace = chosenPace ?? Math.round(paceForTarget > 0 ? paceForTarget : dailyAvg);
  const paceMax = Math.max(100000, plan.target / 5);
  const projectedSales = sales + Math.max(0, pace * daysLeft);
  const projectedPct = (projectedSales / plan.target) * 100;

  // Every class of the plan, "not qualified" included. Slab plans also show the most a slab can pay:
  // one rupee below the next slab, rounded like the payout itself (half up).
  const slab = isSlabPlan(plan);
  const rows = plan.classes.map((c, i) => {
    const minSales = minSalesForClass(plan, c.name);
    const nq = isNotQualifiedClass(plan, c);
    const next = plan.classes[i + 1];
    return {
      name: c.name,
      nq,
      minSales: nq ? 0 : minSales,
      limit: nq ? notQualifiedText(plan) : slab ? classLimitText(plan, c) : `Above ${c.abovePct}%`,
      ratePct: Number((c.rate * 100).toFixed(2)),
      minPay: Math.floor(minSales * c.rate),
      maxPay: c.rate <= 0 ? 0 : next ? Math.round((minSalesForClass(plan, next.name) - 1) * c.rate) : null,
      reached: sales >= minSales,
      current: result.className === c.name,
    };
  });

  const simulate = (targetSales: number) => {
    soundFx.playPop();
    onNavigateToSimulator(targetSales);
  };

  return (
    <div className="stack">
      {isOn(plan, 'revenue') && (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>What each class needs and pays</h3>
              <p>Based on your {formatCurrencyINR(plan.target)} target</p>
            </div>
            <ExportCsvButton
              filename={csvName('class_slabs', agentRecord.agentType, csvStamp())}
              getRows={() => [
                ['Class', slab ? 'Sales Slab' : 'Achievement Threshold', 'Min Sales Required', 'Commission Rate %', 'Min Gross Incentive', ...(slab ? ['Max Gross Incentive'] : []), 'Your Status'],
                ...rows.map((r) => [r.name, r.limit, Math.round(r.minSales), r.ratePct, r.minPay, ...(slab ? [r.maxPay ?? 'No limit'] : []), r.current ? 'Current class' : r.reached ? 'Achieved' : 'Not yet']),
              ]}
            />
          </div>
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>{slab ? 'Sales slab' : 'Of target'}</th>
                  <th>Sales needed</th>
                  <th>Commission</th>
                  <th>Pays from</th>
                  {slab && <th>Pays up to</th>}
                  <th>Still to go</th>
                  <th>Needed a day</th>
                  <th aria-label="Simulate" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.name} className={r.current ? 'is-now' : undefined}>
                    <td>
                      {r.nq ? 'No class' : `Class ${r.name}`} {r.current && <span className="tag tag-now">You are here</span>}
                    </td>
                    <td>{r.limit}</td>
                    <td>{formatCurrencyINR(r.minSales)}</td>
                    <td>{r.ratePct}%</td>
                    <td>{formatCurrencyINR(r.minPay)}</td>
                    {slab && <td>{r.maxPay === null ? 'No limit' : formatCurrencyINR(r.maxPay)}</td>}
                    <td>{r.nq ? '-' : r.reached ? <span className="tag tag-good">Reached</span> : formatCurrencyINR(r.minSales - sales)}</td>
                    <td>{r.reached ? '-' : formatCurrencyINR(Math.round(requiredPerDay(r.minSales, sales, daysLeft)))}</td>
                    <td>
                      {!r.nq && (
                        <button type="button" className="btn" onClick={() => simulate(r.minSales)} aria-label={`Simulate class ${r.name}`}>
                          Simulate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <TierSlabSection agentRecord={agentRecord} plan={plan} />

      <div className="split">
        <div className="panel">
          <h3>Where this pace takes you</h3>
          <dl className="rows">
            <div>
              <dt>Projected sales</dt>
              <dd>{formatCurrencyINR(Math.round(projectedSales))}</dd>
            </div>
            <div>
              <dt>Of target</dt>
              <dd>{formatNumberINR(projectedPct, 1)}%</dd>
            </div>
          </dl>
          {paid && (
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={() => simulate(Math.round(projectedSales))}>
                See the full payout
              </button>
            </div>
          )}
        </div>

        <div className="panel">
          <div className="planner-value">
            <label htmlFor="daily-pace">
              Daily sales for the next {formatNumberINR(daysLeft, 1)} working days
            </label>
            <strong>{formatCurrencyINR(pace)}</strong>
          </div>
          <input id="daily-pace" type="range" min={0} max={paceMax} step={1000} value={pace} onChange={(e) => setChosenPace(Number(e.target.value))} />
          <div className="planner-scale">
            <span>{formatCurrencyINR(0)}</span>
            <span>{formatCurrencyINR(paceMax)}</span>
          </div>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setChosenPace(Math.round(dailyAvg))}>
              Current pace
            </button>
            <button type="button" className="btn" onClick={() => setChosenPace(Math.round(paceForTarget))}>
              Target pace
            </button>
            {nextClass && (
              <button type="button" className="btn" onClick={() => setChosenPace(Math.round(requiredPerDay(minSalesForClass(plan, nextClass.name), sales, daysLeft)))}>
                Class {nextClass.name} pace
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
