import React from 'react';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { AgentRecord, Cycle, PreSalesPlan, PreSalesTier } from '../shared/types';
import {
  calculatePreSales,
  formatCurrencyINR,
  formatNumberINR,
  preSalesMetricsFromTotals,
} from '../shared/incentive';
import { calculateRemainingWorkingDays } from '../shared/planning';
import { AnimatedCounter } from './AnimatedCounter';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';
import { isOn, paysIncentive } from '../shared/plans';

interface PreSalesActualTabProps {
  agentRecord: AgentRecord | null;
  plan: PreSalesPlan;
  cycle: Cycle;
}


interface LadderRow {
  key: string;
  label: string;
  payout: number;
  tier: number; // 0 = below the first tier
}

/** "0-100 = none, 101-115 = Rs 500, ..., 131+ = Rs 2,000" from the plan's tiers. */
function buildLadder(tiers: PreSalesTier[], unit: string): LadderRow[] {
  const sorted = [...tiers].sort((a, b) => a.min - b.min);
  if (sorted.length === 0) return [];
  const rows: LadderRow[] = [
    { key: 'base', label: `0 to ${sorted[0].min - 1} ${unit}`, payout: 0, tier: 0 },
  ];
  sorted.forEach((t, i) => {
    const next = sorted[i + 1];
    rows.push({
      key: `t${i + 1}`,
      label: next ? `${t.min} to ${next.min - 1} ${unit}` : `${t.min}+ ${unit}`,
      payout: t.payout,
      tier: i + 1,
    });
  });
  return rows;
}

interface TierCardProps {
  title: string;
  value: string;
  unit: string;
  note: string;
  ladder: LadderRow[];
  currentTier: number;
  eligible: boolean;
  next: string;
}

function TierCard({ title, value, unit, note, ladder, currentTier, eligible, next }: TierCardProps) {
  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h3>{title}</h3>
          <p>{note}</p>
        </div>
        <p className="kpi-figure">
          {value} <small>{unit}</small>
        </p>
      </div>
      <table className="sheet">
        <tbody>
          {ladder.map((row) => (
            <tr key={row.key} className={row.tier === currentTier ? 'is-now' : undefined}>
              <td>
                {row.label}{' '}
                {row.tier === currentTier && <span className="tag tag-now">{eligible || row.payout === 0 ? 'You are here' : 'Locked'}</span>}
              </td>
              <td>{row.payout > 0 ? formatCurrencyINR(row.payout) : '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="panel-foot">{next}</p>
    </div>
  );
}

export function PreSalesActualTab({ agentRecord, plan, cycle }: PreSalesActualTabProps) {
  // Hooks stay above every early return
  // Data-date range for the daily chart and its CSV (the headline numbers stay for the whole cycle)
  const workedDays = (agentRecord?.daily || []).filter((d) => d.day > 0);
  const firstDay = workedDays.reduce((m, d) => (!m || d.date < m ? d.date : m), '');
  const lastDay = workedDays.reduce((m, d) => (d.date > m ? d.date : m), '');
  const { from, to, set: setRange } = useDateRange(firstDay, lastDay);

  if (!agentRecord || !agentRecord.totals || agentRecord.totals.activeDays === 0) {
    return (
      <div className="panel empty">
        <h3>No data yet</h3>
        <p>The first update comes after 1:30 PM on the day after the cycle starts. Until then you can try different figures in the Simulator.</p>
      </div>
    );
  }

  const { totals, quality, daily, lastDataDate } = agentRecord;
  const metrics = preSalesMetricsFromTotals(totals, quality, plan);
  const calc = calculatePreSales(metrics, plan);
  const ps = calc.preSales;
  if (!ps) return null;

  const remainingWorkingDays = calculateRemainingWorkingDays(
    lastDataDate,
    cycle.startDate,
    cycle.endDate,
    cycle.workingDaysPerWeek
  );

  const callsTiers = [...plan.calls].sort((a, b) => a.min - b.min);
  const talkTiers = [...plan.talkSeconds].sort((a, b) => a.min - b.min);
  const nextCalls = callsTiers.find((t) => t.min > metrics.avgCalls);
  const nextTalk = talkTiers.find((t) => t.min > metrics.avgTalkSeconds);

  const dailyInRange = (daily || []).filter((d) => inDateRange(d.date, from, to));
  const chartData = dailyInRange
    .filter((d) => d.day > 0)
    .map((d) => ({
      date: d.date.split('-').slice(1).join('/'),
      calls: Math.round(d.calls ?? 0),
    }));

  const score = ps.qualityScore;
  const gate = ps.qualityGate;
  const gatePoints = score === null ? gate : Math.max(0, gate - score);

  const paid = paysIncentive(plan);
  const lines = [
    { key: 'calls' as const, label: 'Calls a day', line: ps.calls },
    { key: 'talkSeconds' as const, label: 'Talk time', line: ps.talk },
  ].filter((row) => isOn(plan, row.key));

  return (
    <div className="stack">
      <div className="hero">
        {paid && (<div className="hero-top">
          <div>
            <p className="hero-label">Incentive earned this cycle</p>
            <p className="hero-figure">
              <AnimatedCounter value={calc.total} />
            </p>
            <p className="hero-note">
              {ps.eligible
                ? 'Based on your current averages'
                : ps.potentialTotal > 0
                ? `${formatCurrencyINR(ps.potentialTotal)} is waiting. A quality score of ${gate}% unlocks it.`
                : `Reach a quality score of ${gate}% and your first tier to start earning`}
            </p>
          </div>
          <dl className="rows">
            {lines.map(({ key, label, line }) => (
              <div key={key} className={line.payout > 0 ? undefined : 'is-zero'}>
                <dt>
                  {label} ({line.tier > 0 ? `Tier ${line.tier}` : 'no tier'})
                </dt>
                <dd>{ps.eligible || line.payout === 0 ? formatCurrencyINR(line.amount) : `${formatCurrencyINR(line.payout)} locked`}</dd>
              </div>
            ))}
          </dl>
        </div>)}

        {paid && isOn(plan, 'qualityGate') && (
          <div className="ladder">
            <div className="meter" style={{ '--fill': `${Math.min(100, score ?? 0)}%` } as React.CSSProperties} role="img" aria-label={`Quality score ${score ?? 0}%`} />
            <ol className="ladder-marks">
              <li className={ps.eligible ? 'is-reached' : undefined} style={{ left: `${gate}%` }}>
                {gate}%
              </li>
            </ol>
            <div className="ladder-next">
              {ps.eligible ? (
                <span>
                  <strong>Quality score {score}%.</strong> Both incentives are unlocked
                </span>
              ) : score === null ? (
                <span>Waiting for your first quality audit. Both incentives are locked until then.</span>
              ) : (
                <span>
                  Quality score {score}%. <strong>{gatePoints} more point{gatePoints === 1 ? '' : 's'}</strong> unlock{gatePoints === 1 ? 's' : ''}{' '}
                  {ps.potentialTotal > 0 ? formatCurrencyINR(ps.potentialTotal) : 'your incentives'}
                </span>
              )}
            </div>
          </div>
        )}

        <dl className="hero-facts">
          <div>
            <dt>Quality audits</dt>
            <dd>{quality.audits}</dd>
          </div>
          <div>
            <dt>Active days</dt>
            <dd>{totals.activeDays}</dd>
          </div>
          <div>
            <dt>Total calls</dt>
            <dd>{formatNumberINR(totals.calls ?? 0)}</dd>
          </div>
          <div>
            <dt>Working days left</dt>
            <dd>{formatNumberINR(remainingWorkingDays, 1)}</dd>
          </div>
        </dl>
      </div>

      {paid && (<div className="split split-even">
        {isOn(plan, 'calls') && (
          <TierCard
            title="Calls a day"
            value={formatNumberINR(metrics.avgCalls)}
            unit="calls"
            note={`${formatNumberINR(totals.calls ?? 0)} inbound calls over ${totals.activeDays} active days`}
            ladder={buildLadder(plan.calls, 'calls')}
            currentTier={ps.calls.tier}
            eligible={ps.eligible}
            next={nextCalls ? `${nextCalls.min - metrics.avgCalls} more calls a day for ${formatCurrencyINR(nextCalls.payout)}` : 'Top tier reached'}
          />
        )}
        {isOn(plan, 'talkSeconds') && (
          <TierCard
            title="Talk time"
            value={formatNumberINR(metrics.avgTalkSeconds)}
            unit="seconds a call"
            note={plan.talkMethod === 'weighted' ? 'Average talk time, weighted by your daily calls' : 'Average of your daily talk time'}
            ladder={buildLadder(plan.talkSeconds, 'seconds')}
            currentTier={ps.talk.tier}
            eligible={ps.eligible}
            next={nextTalk ? `${nextTalk.min - metrics.avgTalkSeconds} more seconds for ${formatCurrencyINR(nextTalk.payout)}` : 'Top tier reached'}
          />
        )}
      </div>)}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Daily inbound calls</h3>
            <p>{totals.activeDays} active days this cycle</p>
          </div>
          <div className="actions">
            <DateRangeFilter from={from} to={to} min={firstDay} max={lastDay} onChange={setRange} />
            <ExportCsvButton
              filename={csvName('my_daily_calls', agentRecord.name, csvStamp())}
              disabled={!daily || daily.length === 0}
              title="Download your daily numbers as a CSV file"
              getRows={() => [
                ['Date', 'Day Type', 'Inbound Calls', 'Avg Talk Time (sec)', 'Total Talk Time (min)'],
                ...dailyInRange.map((d) => [d.date, d.day === 1 ? 'Full Day' : d.day === 0.5 ? 'Half Day' : d.day, d.calls ?? 0, Math.round(d.avgTalkSec || 0), Number((d.talkSeconds / 60).toFixed(1))]),
              ]}
            />
          </div>
        </div>
        {chartData.length === 0 ? (
          <div className="empty">No daily data recorded yet</div>
        ) : (
          <div className="chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 10, left: 10, bottom: 20 }}>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis dataKey="date" tick={{ fontSize: 12, fill: 'var(--fg-muted)' }} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: 'var(--fg-muted)' }} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{ backgroundColor: 'var(--panel)', borderColor: 'var(--line-strong)', borderRadius: '12px', color: 'var(--fg)' }}
                  formatter={(val: any) => [formatNumberINR(Number(val)), 'Calls']}
                  labelFormatter={(lbl) => `Date: ${lbl}`}
                />
                <Bar dataKey="calls" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
