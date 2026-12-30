import { useMemo } from 'react';
import { AgentRecord, Plan } from '../shared/types';
import { PRODUCTIVITY_RULES, breakAverages, hms, lowConnects, lowTalk, overLimit, prodStats } from '../shared/teamOps';
import { formatCurrencyINR, formatNumberINR } from '../shared/incentive';
import { useAgentBreaks } from '../utils/useAgentBreaks';
import { Tile, TileGroup, rangeLabel } from './MetricTile';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import { adherencePct } from './BreaksAdherenceTab';
import { AnimatedCounter } from './AnimatedCounter';
import { ClassMeter } from './ClassMeter';
import { IncentiveRows } from './IncentiveRows';

interface HomeTabProps {
  agentRecord: AgentRecord | null;
  /** The revenue plan (HO / Store agents); Pre Sales have none. */
  plan: Plan | null;
  isPreSales: boolean;
  /** False when these agents have no incentive in this cycle: nothing about payouts is shown. */
  paid: boolean;
  getIdToken: () => Promise<string>;
}

/**
 * Home: one page with every metric for the agent, not only the ones that feed the incentive. Day-by-day
 * figures follow the date range (month to date by default); quality, class and incentive are for the cycle.
 */
export function HomeTab({ agentRecord, plan, isPreSales, paid, getIdToken }: HomeTabProps) {
  const { breaks: allBreaks, error: breaksError } = useAgentBreaks(getIdToken, agentRecord?.officialEmail || '');

  const allDaily = useMemo(() => [...(agentRecord?.daily || [])].sort((a, b) => b.date.localeCompare(a.date)), [agentRecord]);
  const dates = [...allDaily.filter((d) => d.day > 0 || d.sales > 0 || (d.calls ?? 0) > 0).map((d) => d.date), ...(allBreaks || []).map((b) => b.date)];
  const firstDay = dates.reduce((m, d) => (!m || d < m ? d : m), '');
  const lastDay = dates.reduce((m, d) => (d > m ? d : m), '');
  const { from, to, set: setRange } = useDateRange(firstDay, lastDay);

  const daily = useMemo(() => allDaily.filter((d) => inDateRange(d.date, from, to)), [allDaily, from, to]);
  const breakDays = useMemo(() => (allBreaks ? allBreaks.filter((b) => inDateRange(b.date, from, to)) : null), [allBreaks, from, to]);

  if (!agentRecord) {
    return (
      <div className="panel empty">
        <h2>No data yet</h2>
        <p>Figures appear here after the first sync that includes this agent.</p>
      </div>
    );
  }

  const num1 = (n: number | null) => (n === null ? '-' : formatNumberINR(n, 1));
  const result = agentRecord.result;

  // Revenue and visits, over the range
  const sales = daily.reduce((s, d) => s + d.sales, 0);
  const orders = daily.reduce((s, d) => s + d.orders, 0);
  const salesDays = daily.filter((d) => d.sales > 0 || d.orders > 0).length;
  const visits = daily.reduce((s, d) => s + d.visitsAttributed, 0);
  const worked = daily.reduce((s, d) => s + (d.day > 0 ? d.day : isPreSales && (d.calls ?? 0) > 0 ? 1 : 0), 0);

  // Calls, over the range
  const dialerDays = daily.filter((d) => d.day === 1 || d.day === 0.5);
  const prod = prodStats(dialerDays.map((d) => ({ agentEmail: '', date: d.date, day: d.day, connects: d.connects, talkSeconds: d.talkSeconds })));
  const totalConnects = dialerDays.reduce((s, d) => s + d.connects, 0);
  const totalTalk = daily.reduce((s, d) => s + d.talkSeconds, 0);
  const withOutbound = dialerDays.filter((d) => d.outbound !== undefined);
  const totalOutbound = withOutbound.reduce((s, d) => s + (d.outbound ?? 0), 0);
  const outboundDays = withOutbound.reduce((s, d) => s + d.day, 0);
  const inbound = daily.reduce((s, d) => s + (d.calls ?? 0), 0);
  const weighted = daily.reduce((s, d) => s + (d.avgTalkSec ?? 0) * (d.calls ?? 0), 0);

  // Breaks, over the range
  const brk = breakAverages(breakDays || []);
  const adherence = adherencePct(brk.days, brk.daysOver);
  const haveBreaks = Boolean(breakDays && breakDays.length > 0);
  const breakVal = (key: 'staffed' | 'total' | 'idle' | 'acw') => (haveBreaks ? hms(brk[key]) : '-');

  const quality = agentRecord.quality;
  const gate = 85;

  return (
    <div className="stack">
      {/* Incentive earned: the cycle's payout so far, with what it is made of */}
      {paid && (<div className="hero">
        <div className="hero-top">
          <div>
            <p className="hero-label">Incentive earned this cycle</p>
            <p className="hero-figure">
              <AnimatedCounter value={result?.total ?? 0} />
            </p>
            <p className="hero-note">
              {!isPreSales && result
                ? `${result.className === 'NQ' ? 'No class yet' : `Class ${result.className}`}, ${formatNumberINR(result.achievementPct, 1)}% of target`
                : 'Whole cycle so far'}
            </p>
          </div>
          {!isPreSales && result && plan && <IncentiveRows result={result} plan={plan} />}
        </div>
        {!isPreSales && result && plan && (
          <ClassMeter plan={plan} sales={agentRecord.totals?.sales ?? 0} achievementPct={result.achievementPct} className={result.className} />
        )}
      </div>)}

      <div className="pagehead">
        <div>
          <h2 className="section-title">Your figures</h2>
          <p>Daily figures cover {rangeLabel(from, to)}. {isPreSales ? (paid ? 'Quality and incentive cover' : 'Quality covers') : paid ? 'Target, quality and incentive cover' : 'Target and quality cover'} the whole cycle.</p>
        </div>
        <DateRangeFilter from={from} to={to} min={firstDay} max={lastDay} onChange={setRange} />
      </div>

      <div className="groups">
      {!isPreSales && (
        <TileGroup title="Revenue and orders">
          <Tile label="Revenue" value={formatCurrencyINR(sales)} sub={rangeLabel(from, to)} />
          <Tile label="Orders" value={formatNumberINR(orders, 0)} />
          <Tile label="Average order value" value={orders > 0 ? formatCurrencyINR(Math.round(sales / orders)) : '-'} />
          <Tile label="Avg revenue / selling day" value={salesDays > 0 ? formatCurrencyINR(Math.round(sales / salesDays)) : '-'} sub={`${salesDays} selling day${salesDays === 1 ? '' : 's'}`} />
          <Tile label="Days worked" value={num1(worked)} />
        </TileGroup>
      )}

      {(paid || !isPreSales) && <TileGroup title={isPreSales ? 'Incentive' : paid ? 'Target and incentive' : 'Target'}>
        {!isPreSales && plan && (
          <>
            <Tile label="Assigned target" value={formatCurrencyINR(plan.target)} />
            <Tile label="Achieved" value={`${formatNumberINR(result?.achievementPct ?? 0, 1)}%`} sub={formatCurrencyINR(agentRecord.totals?.sales ?? 0)} />
            <Tile label="Gap to target" value={formatCurrencyINR(Math.max(0, plan.target - (agentRecord.totals?.sales ?? 0)))} />
            {paid && <Tile label="Class" value={result?.className ?? '-'} />}
          </>
        )}
        {paid && <Tile label="Projected incentive" value={formatCurrencyINR(result?.total ?? 0)} sub="From the cycle's run-rate" />}
      </TileGroup>}

      <TileGroup title="Calls and talk time">
        {isPreSales ? (
          <>
            <Tile label="Inbound calls" value={formatNumberINR(inbound, 0)} />
            <Tile label="Avg inbound calls / day" value={worked > 0 ? num1(inbound / worked) : '-'} />
            <Tile label="Avg talk time / call" value={inbound > 0 ? `${Math.round(weighted / inbound)}s` : '-'} />
            <Tile label="Total talk time" value={hms(totalTalk)} />
          </>
        ) : (
          <>
            <Tile label="Outbound calls" value={withOutbound.length ? formatNumberINR(totalOutbound, 0) : '-'} sub={outboundDays > 0 ? `${num1(totalOutbound / outboundDays)} / day` : 'Fills in from the next sync'} />
            <Tile label="Unique connects" value={formatNumberINR(totalConnects, 0)} sub={`${num1(prod.avgConnects)} / day (target ${PRODUCTIVITY_RULES.minUniqueConnectsPerDay})`} red={lowConnects(prod.avgConnects)} />
            <Tile label="Talk time" value={hms(totalTalk)} sub={`${hms(prod.avgTalk)} / day (target ${hms(PRODUCTIVITY_RULES.minTalkSecondsPerDay)})`} red={lowTalk(prod.avgTalk)} />
            <Tile label="Days below targets" value={`${prod.daysLowConnects} / ${prod.daysLowTalk}`} sub="Connects / talk time" red={prod.daysLowConnects + prod.daysLowTalk > 0} />
          </>
        )}
      </TileGroup>

      {!isPreSales && (
        <TileGroup title="Store visits">
          <Tile label="Visits attributed" value={formatNumberINR(visits, 0)} sub={rangeLabel(from, to)} />
          <Tile label="Visits / day" value={worked > 0 ? num1(visits / worked) : '-'} />
        </TileGroup>
      )}

      <TileGroup title="Quality">
        <Tile
          label="Quality score"
          value={quality && quality.audits > 0 ? `${(Math.round(quality.score * 100) / 100).toFixed(2)}%` : '-'}
          sub={quality && quality.audits > 0 ? `${quality.audits} audit${quality.audits === 1 ? '' : 's'}` : 'No audits yet'}
          red={Boolean(quality && quality.audits > 0 && quality.score < gate)}
        />
      </TileGroup>

      <TileGroup title="Breaks and adherence">
        {breaksError ? (
          <Tile label="Break data" value="Not loaded" sub={breaksError} />
        ) : (
          <>
            <Tile label="Adherence" value={adherence === null ? '-' : `${adherence.toFixed(1)}%`} sub={haveBreaks ? `${brk.days - brk.daysOver} of ${brk.days} days within every limit` : 'No break data in range'} />
            <Tile label="Avg staffed duration" value={breakVal('staffed')} />
            <Tile label="Avg total break" value={breakVal('total')} sub="Limit 01:20:00" red={haveBreaks && overLimit('total', brk.total)} />
            <Tile label="Avg idle time" value={breakVal('idle')} />
            <Tile label="Avg after call work" value={breakVal('acw')} />
            <Tile label="Idle + ACW %" value={haveBreaks && brk.idleAcwPct !== null ? `${brk.idleAcwPct.toFixed(1)}%` : '-'} sub="Limit 30.6%" red={haveBreaks && overLimit('idleAcwPct', brk.idleAcwPct)} />
            <Tile label="Days over a limit" value={haveBreaks ? String(brk.daysOver) : '-'} red={haveBreaks && brk.daysOver > 0} />
          </>
        )}
      </TileGroup>
      </div>
    </div>
  );
}
