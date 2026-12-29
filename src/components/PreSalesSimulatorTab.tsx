import { useState } from 'react';
import { round2 } from '../utils/format';
import { PreSalesPlan, PreSalesTier } from '../shared/types';
import { calculatePreSales, formatCurrencyINR } from '../shared/incentive';
import { AnimatedCounter } from './AnimatedCounter';
import { soundFx } from '../utils/audio';
import { RotateCcw } from 'lucide-react';
import { isOn } from '../shared/plans';
import { SimField } from './SimField';

interface PreSalesSimulatorTabProps {
  plan: PreSalesPlan;
  initialCalls: number;
  initialTalkSeconds: number;
  initialQualityScore: number;
  actualTotalIncentive: number;
}

/** "101 to 115 calls pay Rs 500, 116 to 130 ..., 131+ calls pay Rs 2,000" */
function tierHint(tiers: PreSalesTier[], unit: string): string {
  const sorted = [...tiers].sort((a, b) => a.min - b.min);
  return sorted
    .map((t, i) => {
      const next = sorted[i + 1];
      const range = next ? `${t.min} to ${next.min - 1}` : `${t.min}+`;
      return `${range} ${unit} pay ${formatCurrencyINR(t.payout)}`;
    })
    .join(', ');
}

export function PreSalesSimulatorTab({
  plan,
  initialCalls,
  initialTalkSeconds,
  initialQualityScore,
  actualTotalIncentive,
}: PreSalesSimulatorTabProps) {
  const [calls, setCalls] = useState<number>(initialCalls);
  const [talkSeconds, setTalkSeconds] = useState<number>(initialTalkSeconds);
  const [qualityScore, setQualityScore] = useState<number>(initialQualityScore);

  const handleReset = () => {
    soundFx.playPop();
    setCalls(initialCalls);
    setTalkSeconds(initialTalkSeconds);
    setQualityScore(initialQualityScore);
  };

  // Quality 0 means "no audit yet", which never meets the gate
  const result = calculatePreSales(
    {
      avgCalls: Math.max(0, Math.round(calls)),
      avgTalkSeconds: Math.max(0, Math.round(talkSeconds)),
      qualityScore: qualityScore > 0 ? Math.min(100, Math.max(0, Math.round(qualityScore))) : null,
    },
    plan
  );
  const ps = result.preSales;
  const diffFromActual = result.total - actualTotalIncentive;

  return (
    <div className="stack">
      <div className="pagehead">
        <p>Enter the averages you expect at the end of the cycle. Nothing here is saved.</p>
        <button type="button" onClick={handleReset} className="btn">
          <RotateCcw className="icon" aria-hidden />
          Back to my figures
        </button>
      </div>

      <div className="split split-form">
        <div className="panel fields">
          {isOn(plan, 'calls') && (
            <SimField id="sim-calls" label="Inbound calls a day" max={250} slider value={calls} onChange={setCalls} help={tierHint(plan.calls, 'calls')} />
          )}
          {isOn(plan, 'talkSeconds') && (
            <SimField id="sim-talk" label="Talk time a call, in seconds" max={400} slider value={talkSeconds} onChange={setTalkSeconds} help={tierHint(plan.talkSeconds, 'seconds')} />
          )}
          {isOn(plan, 'qualityGate') && (
            <SimField
              id="sim-quality"
              label="Quality score, in %"
              max={100}
              slider
              value={qualityScore}
              onChange={setQualityScore}
              help={`You need ${plan.qualityGate}% or more to receive both incentives. Below ${plan.qualityGate}% both are ₹0.`}
            />
          )}
        </div>

        <div className="hero hero-sticky">
          <p className="hero-label">You would earn</p>
          <p className="hero-figure">
            <AnimatedCounter value={result.total} />
          </p>
          <p className="hero-change">
            {formatCurrencyINR(Math.abs(diffFromActual))} {diffFromActual >= 0 ? 'more' : 'less'} than you have earned so far
          </p>
          <dl className="rows">
            {isOn(plan, 'qualityGate') && (
              <div>
                <dt>
                  Quality score of {plan.qualityGate}% ({ps?.qualityScore == null ? 'no score' : `${round2(ps.qualityScore)}%`})
                </dt>
                <dd>{ps?.eligible ? 'Met' : 'Not met'}</dd>
              </div>
            )}
            {isOn(plan, 'calls') && (
              <div>
                <dt>Calls a day ({ps && ps.calls.tier > 0 ? `Tier ${ps.calls.tier}` : 'no tier'})</dt>
                <dd>{formatCurrencyINR(ps?.calls.amount ?? 0)}</dd>
              </div>
            )}
            {isOn(plan, 'talkSeconds') && (
              <div>
                <dt>Talk time ({ps && ps.talk.tier > 0 ? `Tier ${ps.talk.tier}` : 'no tier'})</dt>
                <dd>{formatCurrencyINR(ps?.talk.amount ?? 0)}</dd>
              </div>
            )}
          </dl>
          {ps && !ps.eligible && ps.potentialTotal > 0 && (
            <p className="hero-note">
              {formatCurrencyINR(ps.potentialTotal)} is locked until the quality score reaches {plan.qualityGate}%
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
