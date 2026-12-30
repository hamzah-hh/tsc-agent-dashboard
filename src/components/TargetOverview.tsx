import { AgentRecord, Cycle, Plan } from '../shared/types';
import { formatCurrencyINR, formatNumberINR } from '../shared/incentive';
import { calculateRemainingWorkingDays, minSalesForClass, requiredPerDay } from '../shared/planning';
import { paysIncentive } from '../shared/plans';
import { ClassMeter } from './ClassMeter';

interface TargetOverviewProps {
  agentRecord: AgentRecord | null;
  plan: Plan;
  cycle: Cycle;
  onSimulate: (targetSales: number) => void;
}

/** The top of Revenue: sales against the target, the class meter, and the daily pace each goal needs. */
export function TargetOverview({ agentRecord, plan, cycle, onSimulate }: TargetOverviewProps) {
  if (!agentRecord || !agentRecord.totals) {
    return (
      <div className="panel empty">
        <h3>No target data yet</h3>
        <p>Your target appears once your data has loaded</p>
      </div>
    );
  }

  const { totals, lastDataDate, result } = agentRecord;
  const daysLeft = calculateRemainingWorkingDays(lastDataDate, cycle.startDate, cycle.endDate, cycle.workingDaysPerWeek);
  const sales = totals.sales || 0;
  const achievedPct = result.achievementPct || (sales / plan.target) * 100;
  const targetMet = sales >= plan.target;
  const dailyAvg = totals.activeDays > 0 ? sales / totals.activeDays : 0;
  const neededForTarget = requiredPerDay(plan.target, sales, daysLeft);
  const classIndex = plan.classes.findIndex((c) => c.name === result.className);
  const paid = paysIncentive(plan);
  const nextClass = paid && classIndex >= 0 ? plan.classes[classIndex + 1] : undefined;
  const rate = `${(result.rate * 100).toFixed(2)}%`;

  return (
    <div className="hero">
      <div className="hero-top">
        <div>
          <p className="hero-label">Sales this cycle</p>
          <p className="hero-figure">{formatCurrencyINR(sales)}</p>
          <p className="hero-note">
            {formatNumberINR(achievedPct, 1)}% of your {formatCurrencyINR(plan.target)} target
          </p>
        </div>
        {paid && (<div className="hero-side">
          <strong>{result.className === 'NQ' ? 'No class yet' : `Class ${result.className}`}</strong>
          <p className="hero-note">{result.rate > 0 ? `Paying ${rate} commission` : 'Commission starts at the first class'}</p>
        </div>)}
      </div>

      {paid && (<ClassMeter
        plan={plan}
        sales={sales}
        achievementPct={achievedPct}
        className={result.className}
        action={(next) => (
          <button type="button" className="btn btn-hero" onClick={() => onSimulate(next.minSales)}>
            See the payout for class {next.name}
          </button>
        )}
      />)}

      <dl className="hero-facts">
        <div>
          <dt>Your daily average</dt>
          <dd>{formatCurrencyINR(Math.round(dailyAvg))}</dd>
        </div>
        <div>
          <dt>{targetMet ? 'Above the target by' : 'Needed a day for the target'}</dt>
          <dd>{formatCurrencyINR(Math.round(targetMet ? sales - plan.target : neededForTarget))}</dd>
        </div>
        {nextClass && (
          <div>
            <dt>Needed a day for class {nextClass.name}</dt>
            <dd>{formatCurrencyINR(Math.round(requiredPerDay(minSalesForClass(plan, nextClass.name), sales, daysLeft)))}</dd>
          </div>
        )}
        <div>
          <dt>Working days left</dt>
          <dd>{formatNumberINR(daysLeft, 1)}</dd>
        </div>
      </dl>
    </div>
  );
}
