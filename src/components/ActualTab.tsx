import React from 'react';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import { round2 } from '../utils/format';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { AgentRecord, Plan } from '../shared/types';
import { formatCurrencyINR, formatNumberINR, metricsFromTotals } from '../shared/incentive';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';
import { ExternalLink } from 'lucide-react';
import { AnimatedCounter } from './AnimatedCounter';
import { IncentiveRows } from './IncentiveRows';
import { isOn, paysIncentive } from '../shared/plans';

interface ActualTabProps {
  agentRecord: AgentRecord | null;
  plan: Plan;
}

interface KpiProps {
  title: string;
  value: string;
  unit?: string;
  note: string;
  /** The band or tier reached, and whether it pays. */
  band: string;
  paid: boolean;
  /** Where the meter ends: the highest goal. */
  now: number;
  goal: number;
  /** What the next band needs, or that the top one is reached. */
  next: string;
  limits: string;
  amount: number;
}

/** One bonus: where the agent is, what the next band needs, and what it pays now. */
function Kpi({ title, value, unit, note, band, paid, now, goal, next, limits, amount }: KpiProps) {
  return (
    <div className="panel kpi">
      <div className="kpi-top">
        <h3>{title}</h3>
        <span className={`tag ${paid ? 'tag-good' : ''}`}>{band}</span>
      </div>
      <div>
        <p className="kpi-figure">
          {value} {unit && <small>{unit}</small>}
        </p>
        <p className="kpi-note">{note}</p>
      </div>
      <div className="meter meter-small" style={{ '--fill': `${goal > 0 ? Math.min(100, (now / goal) * 100) : 0}%` } as React.CSSProperties} />
      <div>
        <strong>{next}</strong>
        <p className="kpi-note">{limits}</p>
      </div>
      <div className="kpi-foot">
        Bonus now <strong>{formatCurrencyINR(amount)}</strong>
      </div>
    </div>
  );
}

/** The card text for a bonus with a mid and a high band. `per` follows the number, like "%" or " a day". */
function bandText(now: number, mid: number, high: number, band: string, per: string) {
  const goal = now >= mid ? high : mid;
  return {
    now,
    goal: high,
    band: band === 'None' ? 'Below mid' : `${band} band`,
    paid: band !== 'None',
    next: now >= high ? 'Top band reached' : `${round2(goal - now)}${per} more for ${now >= mid ? 'high' : 'mid'}`,
    limits: `Mid from ${mid}${per}, high from ${high}${per}`,
  };
}

export function ActualTab({ agentRecord, plan }: ActualTabProps) {
  // Hooks stay above every early return: when the first sync arrives and the agent taps Refresh, this
  // component goes from "No data yet" to the full screen, and a hook after the return would crash it.
  // Data-date range for the daily chart and its CSV (the headline numbers stay for the whole cycle)
  const workedDays = (agentRecord?.daily || []).filter((d) => d.day > 0);
  const firstDay = workedDays.reduce((m, d) => (!m || d.date < m ? d.date : m), '');
  const lastDay = workedDays.reduce((m, d) => (d.date > m ? d.date : m), '');
  const { from, to, set: setRange } = useDateRange(firstDay, lastDay);

  if (!agentRecord || !agentRecord.totals || agentRecord.totals.activeDays === 0) {
    return (
      <div className="panel empty">
        <h3>No data yet</h3>
        <p>The first update comes after 1:30 PM on the day after the cycle starts. Until then you can try different targets in the Simulator.</p>
      </div>
    );
  }

  const { totals, quality, absentDays, daily, result } = agentRecord;
  const metrics = metricsFromTotals(totals, quality, absentDays);
  const aov = totals.orders > 0 ? Math.round(totals.sales / totals.orders) : 0;
  const dailyInRange = (daily || []).filter((d) => inDateRange(d.date, from, to));
  const chartData = dailyInRange
    .filter((d) => d.day > 0)
    .map((d) => ({
      date: d.date.split('-').slice(1).join('/'),
      sales: Math.round(d.sales),
    }));

  const { bonuses } = plan;
  const paid = paysIncentive(plan);
  const visits = totals.visitsAttributed;
  const visitTiers = [...plan.visitTiers].sort((a, b) => a.min - b.min);
  const topVisits = visitTiers.at(-1)?.min ?? 0;
  const nextTier = visitTiers.find((t) => t.min > visits);

  return (
    <div className="stack">
      <div className={paid ? 'split' : undefined}>
        {paid && (<div className="panel">
          <div className="panel-head">
            <div>
              <h3>Incentive earned</h3>
              <p>At your current run rate</p>
            </div>
            <p className="kpi-figure">
              <AnimatedCounter value={result.total} />
            </p>
          </div>
          <IncentiveRows result={result} plan={plan} />
        </div>)}

        <div className="panel">
          <div className="panel-head">
            <h3>Sales</h3>
            <p className="kpi-figure">{formatCurrencyINR(totals.sales)}</p>
          </div>
          <dl className="rows">
            {paid && (
              <div>
                <dt>Commission rate</dt>
                <dd>{(result.rate * 100).toFixed(2)}%</dd>
              </div>
            )}
            <div>
              <dt>Orders</dt>
              <dd>{formatNumberINR(totals.orders)}</dd>
            </div>
            <div>
              <dt>Average order value</dt>
              <dd>{formatCurrencyINR(aov)}</dd>
            </div>
            <div>
              <dt>Active days</dt>
              <dd>{totals.activeDays}</dd>
            </div>
            <div>
              <dt>Revenue or closed orders look wrong?</dt>
              <dd>
                <a href="https://forms.cloud.microsoft/r/yjBBFZhSyj" target="_blank" rel="noopener noreferrer" className="link">
                  Raise a discrepancy <ExternalLink className="icon" aria-hidden />
                </a>
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {paid && (<div className="quad">
        {isOn(plan, 'quality') && (
          <Kpi
            title="Quality score"
            value={metrics.qualityScore !== null ? `${round2(metrics.qualityScore)}%` : '-'}
            note={`${quality.audits} audits completed`}
            {...bandText(metrics.qualityScore ?? 0, bonuses.quality.mid, bonuses.quality.high, result.quality.band, '%')}
            amount={result.quality.amount}
          />
        )}
        {isOn(plan, 'connects') && (
          <Kpi
            title="Connects"
            value={String(metrics.avgConnects)}
            unit="a day"
            note={`${formatNumberINR(totals.connects)} in total`}
            {...bandText(metrics.avgConnects, bonuses.connects.mid, bonuses.connects.high, result.connects.band, ' a day')}
            amount={result.connects.amount}
          />
        )}
        {isOn(plan, 'talkMinutes') && (
          <Kpi
            title="Talk time"
            value={String(metrics.avgTalkMinutes)}
            unit="minutes a day"
            note={`${formatNumberINR(Math.round(totals.talkSeconds / 60))} minutes in total`}
            {...bandText(metrics.avgTalkMinutes, bonuses.talkMinutes.mid, bonuses.talkMinutes.high, result.talk.band, ' min')}
            amount={result.talk.amount}
          />
        )}
        {isOn(plan, 'visits') && (
          <Kpi
            title="Store visits"
            value={formatNumberINR(visits)}
            note={agentRecord.agentType === 'HO' ? `${totals.visitsBooked} booked, ${visits} attributed` : 'Attributed visits'}
            band={result.rider.tier > 0 ? `Tier ${result.rider.tier}` : 'No tier yet'}
            paid={result.rider.tier > 0}
            now={visits}
            goal={topVisits}
            next={nextTier ? `${nextTier.min - visits} more for tier ${nextTier.tier}` : 'Top tier reached'}
            limits={`Tiers from ${visitTiers.map((t) => t.min).join(', ')} visits`}
            amount={result.rider.amount}
          />
        )}
      </div>)}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Daily revenue</h3>
            <p>{totals.activeDays} active days this cycle</p>
          </div>
          <div className="actions">
            <DateRangeFilter from={from} to={to} min={firstDay} max={lastDay} onChange={setRange} />
            <ExportCsvButton
              filename={csvName('my_daily_data', agentRecord.name, csvStamp())}
              disabled={!daily || daily.length === 0}
              title="Download your daily numbers as a CSV file"
              getRows={() => [
                ['Date', 'Day Type', 'Revenue', 'Orders', 'Unique Connects', 'Talk Time (min)', 'Visits Booked', 'Visits Attributed'],
                ...dailyInRange.map((d) => [d.date, d.day === 1 ? 'Full Day' : d.day === 0.5 ? 'Half Day' : d.day, Math.round(d.sales), d.orders, d.connects, Number((d.talkSeconds / 60).toFixed(1)), d.visitsBooked, d.visitsAttributed]),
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
                <YAxis
                  tick={{ fontSize: 12, fill: 'var(--fg-muted)' }}
                  tickFormatter={(val) => `₹${(val / 100000).toFixed(1)}L`}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'var(--hover)' }}
                  contentStyle={{ backgroundColor: 'var(--panel)', borderColor: 'var(--line-strong)', borderRadius: '12px', color: 'var(--fg)' }}
                  formatter={(val: any) => [formatCurrencyINR(Number(val)), 'Sales']}
                  labelFormatter={(lbl) => `Date: ${lbl}`}
                />
                <Bar dataKey="sales" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
