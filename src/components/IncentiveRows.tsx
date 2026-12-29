import { AgentRecord, Plan, RevenueIncentiveKey } from '../shared/types';
import { formatCurrencyINR } from '../shared/incentive';
import { isOn, ladderLabel } from '../shared/plans';

/** What a revenue agent's incentive is made of, one row for each part the plan pays. */
export function IncentiveRows({ result, plan }: { result: AgentRecord['result']; plan: Plan }) {
  const parts: [RevenueIncentiveKey, string, number][] = [
    ['revenue', 'Base revenue incentive', result.revenueIncentiveNet],
    ['quality', `Quality bonus (${result.quality.band})`, result.quality.amount],
    ['connects', `Connects bonus (${result.connects.band})`, result.connects.amount],
    ['talkMinutes', `Talk time bonus (${result.talk.band})`, result.talk.amount],
    ['visits', `Store visits rider (Tier ${result.rider.tier})`, result.rider.amount],
  ];
  if (result.ladder) parts.push(['ladder', `Achievement ladder (${ladderLabel(result.ladder)})`, result.ladder.amount]);
  if (result.kicker) parts.push(['kicker', `Behaviour kicker (${result.kicker.met ? 'met' : 'not met'})`, result.kicker.amount]);
  const deductions = (result.deductions || []).reduce((sum, d) => sum + d.amount, 0);

  return (
    <dl className="rows">
      {parts
        .filter(([key]) => isOn(plan, key))
        .map(([key, label, amount]) => (
          <div key={key} className={amount > 0 ? undefined : 'is-zero'}>
            <dt>{label}</dt>
            <dd>{formatCurrencyINR(amount)}</dd>
          </div>
        ))}
      {result.deductions && result.deductions.length > 0 && (
        <div className="is-missed">
          <dt>Deductions</dt>
          <dd>-{formatCurrencyINR(deductions)}</dd>
        </div>
      )}
    </dl>
  );
}
