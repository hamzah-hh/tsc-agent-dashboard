import { useState, useEffect } from 'react';
import { round2 } from '../utils/format';
import { AgentRecord, AgentType } from '../shared/types';
import { formatCurrencyINR, formatNumberINR } from '../shared/incentive';
import { StaleBanner } from './StaleBanner';
import { hms } from '../shared/teamOps';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';
import { ChevronRight } from 'lucide-react';
import { Fact } from './MetricTile';
import { SortTh } from './SortTh';
import type { SortDir } from '../utils/useSort';

interface TeamViewProps {
  userRole: 'superAdmin' | 'manager' | 'tl';
  userEmail: string;
  activeCycleId: string;
  testMode?: boolean;
  getIdToken?: () => Promise<string>;
  onOpenAgent: (officialEmail: string) => void;
}

type SortField =
  | 'name'
  | 'sales'
  | 'aov'
  | 'achievementPct'
  | 'className'
  | 'qualityScore'
  | 'avgConnects'
  | 'avgTalkMinutes'
  | 'visitsAttributed'
  | 'totalIncentive';

/** NQ and A to D always; any further class a cycle defines (E, F, ...) when an agent is in it. */
function classNamesOf(list: AgentRecord[]): string[] {
  const seen = new Set(['NQ', 'A', 'B', 'C', 'D']);
  for (const a of list) if (a.result?.className && a.result.className !== 'PS') seen.add(a.result.className);
  return ['NQ', ...[...seen].filter((c) => c !== 'NQ').sort()];
}
const revenueLocations = ['Dighe', 'Andheri', 'Bangalore'];

/** Connects per day for HO / Store agents; inbound calls per day for Pre Sales agents. */
function connectsPerDay(a: AgentRecord): number {
  const days = a.totals?.activeDays || 0;
  if (!days) return 0;
  return (a.agentType === 'PRE_SALES' ? a.totals.calls ?? 0 : a.totals.connects) / days;
}

/** Talk time per day in minutes (HO / Store); Pre Sales average seconds per call converted to minutes for sorting. */
function talkMinutesForSort(a: AgentRecord): number {
  if (a.agentType === 'PRE_SALES') return (a.result?.preSales?.talk.value ?? 0) / 60;
  const days = a.totals?.activeDays || 0;
  return days ? a.totals.talkSeconds / 60 / days : 0;
}

export function TeamView({
  userRole,
  userEmail,
  activeCycleId,
  testMode = false,
  getIdToken,
  onOpenAgent,
}: TeamViewProps) {
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  // False when Pre Sales has no incentive in this cycle: its tier table would count everyone as below the first tier
  const [preSalesPaid, setPreSalesPaid] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filter & sort states
  const [locationFilter, setLocationFilter] = useState<string>('All');
  const [typeFilter, setTypeFilter] = useState<'All' | AgentType>('All');
  const [search, setSearch] = useState<string>('');
  const [sortField, setSortField] = useState<SortField>('sales');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  const fetchTeamAgents = async () => {
    setLoading(true);
    setError(null);
    try {
      if (!getIdToken) {
        throw new Error('Authentication session not ready');
      }
      const token = await getIdToken();
      const res = await fetch(`/api/team-agents?cycleId=${encodeURIComponent(activeCycleId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setAgents(Array.isArray(data.agents) ? data.agents : []);
      setPreSalesPaid(data.preSalesPaid !== false);
    } catch (err: any) {
      console.error('Error fetching team agents:', err);
      setError(err?.message || 'Failed to load team data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTeamAgents();
  }, [userEmail, userRole, activeCycleId]);

  // Demo (isTest) agents: everyone sees them while test mode is on. Once the app is live, only the
  // Super Admin sees them in the table, and they never count in the summary cards.
  const visibleAgents = agents.filter((a) => !a.isTest || testMode || userRole === 'superAdmin');
  const countsInStats = (a: AgentRecord) => !a.isTest || testMode;

  // Filter agents by location (for manager / superAdmin), agent type and search
  const filteredAgents = visibleAgents.filter((a) => {
    if (locationFilter !== 'All') {
      const aLoc = (a.location || '').trim().toLowerCase();
      const fLoc = locationFilter.trim().toLowerCase();
      if (fLoc === 'dighe (pre sales)') {
        if (aLoc !== 'dighe (pre sales)' && !(aLoc === 'dighe' && a.agentType === 'PRE_SALES')) {
          return false;
        }
      } else if (fLoc === 'dighe') {
        if (aLoc !== 'dighe' && aLoc !== 'dighe (pre sales)') {
          return false;
        }
      } else if (aLoc !== fLoc) {
        return false;
      }
    }
    if (typeFilter !== 'All' && a.agentType !== typeFilter) {
      return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      const matchName = (a.name || '').toLowerCase().includes(q);
      const matchEmail = (a.officialEmail || '').toLowerCase().includes(q);
      const matchLoc = (a.location || '').toLowerCase().includes(q);
      if (!matchName && !matchEmail && !matchLoc) return false;
    }
    return true;
  });

  // Sort agents
  const sortedAgents = [...filteredAgents].sort((a, b) => {
    let valA: any = 0;
    let valB: any = 0;

    switch (sortField) {
      case 'name':
        valA = a.name || '';
        valB = b.name || '';
        return sortAsc
          ? valA.localeCompare(valB)
          : valB.localeCompare(valA);
      case 'sales':
        valA = a.totals?.sales || 0;
        valB = b.totals?.sales || 0;
        break;
      case 'aov':
        valA = a.totals?.orders ? (a.totals.sales || 0) / a.totals.orders : -1;
        valB = b.totals?.orders ? (b.totals.sales || 0) / b.totals.orders : -1;
        break;
      case 'achievementPct':
        valA = a.result?.achievementPct || 0;
        valB = b.result?.achievementPct || 0;
        break;
      case 'className':
        valA = a.result?.className || 'NQ';
        valB = b.result?.className || 'NQ';
        return sortAsc
          ? valA.localeCompare(valB)
          : valB.localeCompare(valA);
      case 'qualityScore':
        valA = a.quality?.audits ? a.quality.score : -1;
        valB = b.quality?.audits ? b.quality.score : -1;
        break;
      case 'avgConnects':
        valA = connectsPerDay(a);
        valB = connectsPerDay(b);
        break;
      case 'avgTalkMinutes':
        valA = talkMinutesForSort(a);
        valB = talkMinutesForSort(b);
        break;
      case 'visitsAttributed':
        valA = a.totals?.visitsAttributed || 0;
        valB = b.totals?.visitsAttributed || 0;
        break;
      case 'totalIncentive':
        valA = a.result?.total || 0;
        valB = b.result?.total || 0;
        break;
    }

    if (valA < valB) return sortAsc ? -1 : 1;
    if (valA > valB) return sortAsc ? 1 : -1;
    return 0;
  });

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(false);
    }
  };

  // 1. Summary Cards calculation. Demo agents do not count once the app is live, and Pre Sales agents
  // (no revenue, no achievement %) are left out of Total Revenue, Avg Achievement and the class counts.
  const statAgents = filteredAgents.filter(countsInStats);
  // Latest data date of the agents that count (demo agents do not decide whether real data is stale)
  const latestDataDate = agents
    .filter(countsInStats)
    .map((a) => a.lastDataDate || '')
    .filter(Boolean)
    .sort()
    .pop();
  const revenueAgents = statAgents.filter((a) => a.agentType !== 'PRE_SALES');
  const classNames = classNamesOf(revenueAgents);
  const preSalesCount = statAgents.length - revenueAgents.length;
  const totalAgentsCount = statAgents.length;
  const totalRevenue = revenueAgents.reduce(
    (acc, a) => acc + (a.totals?.sales || 0),
    0
  );
  const averageAgentAchievement = revenueAgents.length > 0
    ? revenueAgents.reduce((acc, a) => acc + (a.result?.achievementPct || 0), 0) / revenueAgents.length
    : 0;

  const totalVisits = revenueAgents.reduce((acc, a) => acc + (a.totals?.visitsAttributed || 0), 0);

  // Team averages are pooled (all orders, all worked days), not an average of the agents' averages
  const teamOrders = revenueAgents.reduce((acc, a) => acc + (a.totals?.orders || 0), 0);
  const teamAgentDays = revenueAgents.reduce((acc, a) => acc + (a.totals?.activeDays || 0), 0);
  const teamConnects = revenueAgents.reduce((acc, a) => acc + (a.totals?.connects || 0), 0);
  const teamTalkSeconds = revenueAgents.reduce((acc, a) => acc + (a.totals?.talkSeconds || 0), 0);
  const teamAov = teamOrders > 0 ? totalRevenue / teamOrders : null;
  const teamConnectsPerDay = teamAgentDays > 0 ? teamConnects / teamAgentDays : null;
  const teamTalkPerDay = teamAgentDays > 0 ? teamTalkSeconds / teamAgentDays : null;

  const totalIncentive = statAgents.reduce(
    (acc, a) => acc + (a.result?.total || 0),
    0
  );

  // 2. Class & Tier Distribution
  const preSalesAgents = agents.filter(
    (a) =>
      (a.location.toLowerCase().includes('pre sales') || a.agentType === 'PRE_SALES') &&
      countsInStats(a)
  );

  const getClassCounts = (agentList: AgentRecord[]) => {
    const counts: Record<string, number> = {};
    agentList.forEach((a) => {
      const c = a.result?.className || 'NQ';
      counts[c] = (counts[c] || 0) + 1;
    });
    return counts;
  };

  // Every row of the table as shown (filters and sort applied) with every column, plus the team row
  const teamCsvRows = (): Array<Array<string | number>> => {
    const header = ['Agent Name', 'Official Email', 'Location', 'Type', 'Revenue', 'Orders', 'AOV', 'Target %', 'Class', 'Quality Score %', 'Quality Band', 'Avg Unique Connects / Day (Pre Sales: calls / day)', 'Avg Talk Time (min / day; Pre Sales: sec / call)', 'Visits', 'Total Incentive'];
    const rows: Array<Array<string | number>> = sortedAgents.map((a) => {
      const t = a.totals;
      const ps = a.agentType === 'PRE_SALES';
      const days = t?.activeDays || 0;
      return [
        a.name,
        a.officialEmail,
        a.location,
        ps ? 'Pre Sales' : a.agentType === 'HO' ? 'HO' : 'Store',
        ps ? '' : Math.round(t?.sales || 0),
        ps ? '' : t?.orders || 0,
        ps || !t?.orders ? '' : Math.round(t.sales / t.orders),
        ps ? '' : Number((a.result?.achievementPct || 0).toFixed(1)),
        ps ? 'PS' : a.result?.className || 'NQ',
        a.quality?.audits ? round2(a.quality.score) : '',
        ps ? (a.result?.preSales?.eligible ? 'Gate met' : 'Locked') : a.result?.quality?.band || 'None',
        ps ? a.result?.preSales?.calls.value ?? 0 : days > 0 ? Number((t.connects / days).toFixed(1)) : 0,
        ps ? a.result?.preSales?.talk.value ?? 0 : days > 0 ? Number((t.talkSeconds / 60 / days).toFixed(1)) : 0,
        ps ? '' : t?.visitsAttributed || 0,
        Math.round(a.result?.total || 0),
      ];
    });
    rows.push([
      'Team (excl. Pre Sales, except incentive)', '', '', '',
      Math.round(totalRevenue), teamOrders, teamAov === null ? '' : Math.round(teamAov),
      Number(averageAgentAchievement.toFixed(1)), '', '', '',
      teamConnectsPerDay === null ? '' : Number(teamConnectsPerDay.toFixed(1)),
      teamTalkPerDay === null ? '' : Number((teamTalkPerDay / 60).toFixed(1)),
      totalVisits, Math.round(totalIncentive),
    ]);
    return [header, ...rows];
  };

  const sort = { sortKey: sortField, dir: (sortAsc ? 'asc' : 'desc') as SortDir, toggle: (k: string) => handleSort(k as SortField) };

  // Team row: shown at the top and the bottom of the table
  const teamRow = (
    <tr className="is-total">
      <td>
        Team
        <small>{revenueAgents.length} agents</small>
      </td>
      <td>{formatCurrencyINR(totalRevenue)}</td>
      <td>{teamAov === null ? '-' : formatCurrencyINR(teamAov)}</td>
      <td>{formatNumberINR(averageAgentAchievement, 1)}%</td>
      <td />
      <td />
      <td>{teamConnectsPerDay === null ? '-' : formatNumberINR(teamConnectsPerDay, 1)}</td>
      <td>
        {teamTalkPerDay === null ? '-' : `${Math.round(teamTalkPerDay / 60)}m`}
        <small>{teamTalkPerDay === null ? '' : hms(teamTalkPerDay)}</small>
      </td>
      <td>{totalVisits}</td>
      <td>{formatCurrencyINR(totalIncentive)}</td>
    </tr>
  );

  const classRow = (label: string, list: AgentRecord[], total = false) => {
    const counts = getClassCounts(list);
    return (
      <tr key={label} className={total ? 'is-total' : undefined}>
        <td>{label}</td>
        {classNames.map((c) => (
          <td key={c} className={counts[c] ? undefined : 'is-zero-text'}>{counts[c] || 0}</td>
        ))}
        <td>{list.length}</td>
      </tr>
    );
  };

  const tierRow = (label: string, ranges: string[], tierOf: (a: AgentRecord) => number) => (
    <tr>
      <td>{label}</td>
      {ranges.map((range, t) => (
        <td key={t}>
          {preSalesAgents.filter((a) => Math.min(tierOf(a), 3) === t).length}
          <small>{range}</small>
        </td>
      ))}
    </tr>
  );

  return (
    <div className="stack">
      {!loading && !error && <StaleBanner date={latestDataDate} />}

      <div className="hero">
        <dl className="facts facts-hero facts-four">
          <Fact label="Revenue" value={formatCurrencyINR(totalRevenue)} note="Sum of team sales" />
          <Fact label="Average of target" value={`${formatNumberINR(averageAgentAchievement, 1)}%`} note="Mean of each agent's own target" />
          <Fact label="Incentive so far" value={formatCurrencyINR(totalIncentive)} note="All agents together" />
          <Fact label="Agents" value={formatNumberINR(totalAgentsCount)} note={locationFilter === 'All' ? 'In the active team' : `${locationFilter} branch`} />
          <Fact label="Average order value" value={teamAov === null ? '-' : formatCurrencyINR(teamAov)} note="Revenue divided by orders" />
          <Fact label="Unique connects" value={teamConnectsPerDay === null ? '-' : formatNumberINR(teamConnectsPerDay, 1)} note="Per agent per worked day" />
          <Fact label="Talk time" value={teamTalkPerDay === null ? '-' : hms(teamTalkPerDay)} note="Per agent per worked day" />
          <Fact label="Store visits" value={formatNumberINR(totalVisits)} note="Credited to the team" />
        </dl>
      </div>

      <div className="split-even split">
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>Agents in each class</h3>
              {preSalesCount > 0 && <p>{preSalesCount} Pre Sales not classed</p>}
            </div>
          </div>
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <th>Location</th>
                  {classNames.map((c) => (
                    <th key={c}>{c === 'NQ' ? 'None yet' : c}</th>
                  ))}
                  <th>Agents</th>
                </tr>
              </thead>
              <tbody>
                {userRole !== 'tl' &&
                  revenueLocations.map((loc) =>
                    classRow(loc, agents.filter((a) => a.location === loc && a.agentType !== 'PRE_SALES' && countsInStats(a)))
                  )}
                {classRow(userRole === 'tl' ? 'Your team' : 'All', revenueAgents, userRole !== 'tl')}
              </tbody>
            </table>
          </div>
        </div>

        {userRole !== 'tl' && preSalesPaid && preSalesAgents.length > 0 && (
          <div className="panel">
            <div className="panel-head">
              <div>
                <h3>Pre Sales tiers</h3>
                <p>Tiers pay only with a quality score of 85% or more</p>
              </div>
              <span className="tag tag-good">
                {preSalesAgents.filter((a) => a.result?.preSales?.eligible).length} of {preSalesAgents.length} pass quality
              </span>
            </div>
            <div className="sheet-scroll">
              <table className="sheet">
                <thead>
                  <tr>
                    <th>Agents by</th>
                    <th>Below</th>
                    <th>Tier 1 (₹500)</th>
                    <th>Tier 2 (₹1,000)</th>
                    <th>Tier 3 (₹2,000)</th>
                  </tr>
                </thead>
                <tbody>
                  {tierRow('Calls a day', ['up to 100', '101 to 115', '116 to 130', '131+'], (a) => a.result?.preSales?.calls.tier ?? 0)}
                  {tierRow('Talk time a call', ['up to 165s', '166 to 180s', '181 to 210s', '211s+'], (a) => a.result?.preSales?.talk.tier ?? 0)}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Agents</h3>
            <p>
              Showing {sortedAgents.length} of {visibleAgents.length}. Click an agent to open their page.
            </p>
          </div>
          <div className="actions">
            {userRole !== 'tl' && (
              <select className="input" aria-label="Location" value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)}>
                <option value="All">All locations</option>
                <option value="Dighe (Pre Sales)">Dighe (Pre Sales)</option>
                <option value="Dighe">Dighe</option>
                <option value="Andheri">Andheri</option>
                <option value="Bangalore">Bangalore</option>
              </select>
            )}
            <select className="input" aria-label="Type of caller" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'All' | AgentType)}>
              <option value="All">All types</option>
              <option value="HO">HO callers</option>
              <option value="STORE">Store callers</option>
              <option value="PRE_SALES">Pre Sales</option>
            </select>
            <input type="search" className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or email" aria-label="Search agents" />
            <ExportCsvButton
              filename={csvName('team', activeCycleId, csvStamp())}
              disabled={sortedAgents.length === 0}
              title="Download the table (with the current filters and sort) as a CSV file"
              getRows={teamCsvRows}
            />
          </div>
        </div>

        {loading ? (
          <div className="empty">Loading the team...</div>
        ) : error ? (
          <div className="empty is-missed-text">{error}</div>
        ) : sortedAgents.length === 0 ? (
          <div className="empty">No agents match these filters</div>
        ) : (
          <>
            <div className="sheet-scroll wide-only">
              <table className="sheet">
                <thead>
                  <tr>
                    <SortTh sort={sort} k="name">Agent</SortTh>
                    <SortTh sort={sort} k="sales" right>Revenue</SortTh>
                    <SortTh sort={sort} k="aov" right>AOV</SortTh>
                    <SortTh sort={sort} k="achievementPct" right>Of target</SortTh>
                    <SortTh sort={sort} k="className">Class</SortTh>
                    <SortTh sort={sort} k="qualityScore">Quality</SortTh>
                    <SortTh sort={sort} k="avgConnects">Connects</SortTh>
                    <SortTh sort={sort} k="avgTalkMinutes">Talk time</SortTh>
                    <SortTh sort={sort} k="visitsAttributed">Visits</SortTh>
                    <SortTh sort={sort} k="totalIncentive" right>Incentive</SortTh>
                  </tr>
                </thead>
                <tbody>
                  {teamRow}
                  {sortedAgents.map((agent) => {
                    const res = agent.result;
                    const tot = agent.totals;
                    const actDays = tot?.activeDays || 0;
                    const avgConn = actDays > 0 ? Math.round(tot.connects / actDays) : 0;
                    const avgTalk = actDays > 0 ? Math.round(tot.talkSeconds / 60 / actDays) : 0;
                    const isPS = agent.agentType === 'PRE_SALES';
                    const ps = res?.preSales;

                    return (
                      <tr key={agent.officialEmail} onClick={() => onOpenAgent(agent.officialEmail)} className="is-link">
                        <td>
                          <strong>{agent.name}</strong> {isPS && <span className="tag">Pre Sales</span>} {agent.isTest && <span className="tag">Demo</span>}
                          <small>
                            {agent.location}, {agent.officialEmail}
                          </small>
                        </td>
                        <td>{isPS ? '-' : formatCurrencyINR(tot?.sales || 0)}</td>
                        <td>{isPS || !tot?.orders ? '-' : formatCurrencyINR(tot.sales / tot.orders)}</td>
                        <td className={!isPS && (res?.achievementPct || 0) >= 100 ? 'is-good-text' : undefined}>
                          {isPS ? '-' : `${formatNumberINR(res?.achievementPct || 0, 1)}%`}
                        </td>
                        <td>{isPS ? '-' : classTag(res?.className)}</td>
                        <td>
                          {agent.quality?.audits ? `${round2(agent.quality.score)}%` : '-'}
                          <small>{isPS ? (ps?.eligible ? 'Gate met' : 'Locked') : res?.quality?.band || 'None'}</small>
                        </td>
                        <td>
                          {isPS ? ps?.calls.value ?? 0 : avgConn}
                          <small>{isPS ? `calls a day, tier ${ps?.calls.tier ?? 0}` : res?.connects?.band || 'None'}</small>
                        </td>
                        <td>
                          {isPS ? `${ps?.talk.value ?? 0}s` : `${avgTalk}m`}
                          <small>{isPS ? `a call, tier ${ps?.talk.tier ?? 0}` : res?.talk?.band || 'None'}</small>
                        </td>
                        <td>
                          {isPS ? '-' : tot?.visitsAttributed || 0}
                          {!isPS && <small>Tier {res?.rider?.tier || 0}</small>}
                        </td>
                        <td>
                          <strong>{formatCurrencyINR(res?.total || 0)}</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {/* Team row: the same numbers as the summary figures (Pre Sales left out except in the incentive) */}
                <tfoot>{teamRow}</tfoot>
              </table>
            </div>

            {/* On a phone, only name, target, class and incentive; a tap opens the agent */}
            <ul className="list phone-only">
              {sortedAgents.map((agent) => (
                <li key={agent.officialEmail}>
                  <button type="button" onClick={() => onOpenAgent(agent.officialEmail)}>
                    <span>
                      <strong>{agent.name}</strong>
                      <small>
                        {agent.agentType === 'PRE_SALES'
                          ? `Pre Sales, ${agent.result?.preSales?.calls.value ?? 0} calls a day, ${agent.result?.preSales?.eligible ? 'gate met' : 'locked'}`
                          : `${formatNumberINR(agent.result?.achievementPct || 0, 1)}% of target, ${!agent.result?.className || agent.result.className === 'NQ' ? 'no class yet' : `class ${agent.result.className}`}`}
                      </small>
                    </span>
                    <strong>{formatCurrencyINR(agent.result?.total || 0)}</strong>
                    <ChevronRight className="icon" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

const classTag = (name?: string) =>
  !name || name === 'NQ' ? <span className="tag">None yet</span> : <span className="tag tag-good">{name}</span>;
