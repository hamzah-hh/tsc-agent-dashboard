import { useState, useEffect } from 'react';
import { SortTh } from './SortTh';
import { cachedGet } from '../utils/apiCache';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import { useSort } from '../utils/useSort';
import { formatCurrencyINR } from '../shared/incentive';
import { Download, RefreshCw } from 'lucide-react';
import { Fact, monthDay } from './MetricTile';
import { soundFx } from '../utils/audio';

interface DayOnDayViewProps {
  userRole: 'superAdmin' | 'manager' | 'tl' | 'agent';
  getIdToken: () => Promise<string>;
  targetAgentEmail?: string;
  targetAgentName?: string;
  userLocation?: string;
  lockAgent?: boolean;
}

interface DodDayRow {
  date: string;
  dayNumber: number;
  agent: {
    sales: number;
    orders: number;
    connects: number;
    talkMinutes: number;
    salesDelta: number;
    salesGrowthPct: number | null;
    ordersDelta: number;
  };
  team: {
    sales: number;
    orders: number;
    activeCallersCount: number;
    salesDelta: number;
    salesGrowthPct: number | null;
    ordersDelta: number;
  };
  sharePct: number;
  cumulative: {
    agentSales: number;
    teamSales: number;
    agentOrders: number;
    teamOrders: number;
    sharePct: number;
  };
}

interface TeamRosterItem {
  officialEmail: string;
  name: string;
  location: string;
  className: string;
  totalSales: number;
  totalOrders: number;
  daySales: Record<string, number>;
  shareOfTeam: number;
}

export function DayOnDayView({
  userRole,
  getIdToken,
  targetAgentEmail,
  targetAgentName,
  userLocation,
  lockAgent = false,
}: DayOnDayViewProps) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeViewMode, setActiveViewMode] = useState<'comparison' | 'matrix'>('comparison');
  const [selectedAgent, setSelectedAgent] = useState<string>(targetAgentEmail || '');
  const [selectedLocation, setSelectedLocation] = useState<string>(userLocation || 'Dighe');

  const [data, setData] = useState<{
    agent: {
      name: string;
      officialEmail: string;
      location: string;
      className: string;
      agentType: string;
    } | null;
    team: {
      location: string;
      targetAmount: number;
      totalRevenue: number;
      totalOrders: number;
      agentCount: number;
    };
    summary: {
      latestDate: string;
      latestAgentSales: number;
      latestTeamSales: number;
      latestSharePct: number;
      totalAgentSales: number;
      totalTeamSales: number;
      totalSharePct: number;
      totalAgentOrders: number;
      totalTeamOrders: number;
      dates: string[];
    };
    dailyComparison: DodDayRow[];
    teamRosterMatrix: TeamRosterItem[];
  } | null>(null);

  const isStaff = userRole === 'superAdmin' || userRole === 'manager' || userRole === 'tl';

  const fetchData = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();

      const effectiveAgent = targetAgentEmail || (selectedAgent || '');
      if (effectiveAgent) params.set('agentEmail', effectiveAgent);
      if (selectedLocation && !effectiveAgent) params.set('location', selectedLocation);

      const json = await cachedGet<any>(getIdToken, `/api/dod-data?${params.toString()}`, { force: isRefresh });
      setData(json);

      if (!selectedAgent && json.agent?.officialEmail) {
        setSelectedAgent(json.agent.officialEmail);
      }
    } catch (err: any) {
      console.error('Failed to load Day-on-Day data:', err);
      setError(err?.message || 'Failed to load Day-on-Day performance data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (targetAgentEmail) {
      setSelectedAgent(targetAgentEmail);
    }
  }, [targetAgentEmail]);

  useEffect(() => {
    fetchData();
  }, [selectedAgent, selectedLocation]);

  const handleExportCSV = () => {
    if (!data) return;
    soundFx.playPop();

    let csvContent = '';
    let filename = '';

    if (activeViewMode === 'comparison') {
      const headers = [
        'Date',
        'Day_Number',
        'Agent_Sales_INR',
        'Agent_Sales_Delta_INR',
        'Agent_Sales_Growth_Pct',
        'Agent_Orders',
        'Agent_Connects',
        'Team_Sales_INR',
        'Team_Sales_Delta_INR',
        'Team_Sales_Growth_Pct',
        'Team_Orders',
        'Agent_Share_Of_Team_Pct',
        'Cumulative_Agent_Sales_INR',
        'Cumulative_Team_Sales_INR',
        'Cumulative_Share_Pct',
      ];
      const rows = data.dailyComparison.filter((r) => inDateRange(r.date, from, to)).map((r) => [
        `"${r.date}"`,
        r.dayNumber,
        r.agent.sales,
        r.agent.salesDelta,
        r.agent.salesGrowthPct !== null ? `${r.agent.salesGrowthPct}%` : 'N/A',
        r.agent.orders,
        r.agent.connects,
        r.team.sales,
        r.team.salesDelta,
        r.team.salesGrowthPct !== null ? `${r.team.salesGrowthPct}%` : 'N/A',
        r.team.orders,
        `${r.sharePct}%`,
        r.cumulative.agentSales,
        r.cumulative.teamSales,
        `${r.cumulative.sharePct}%`,
      ]);
      csvContent = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
      filename = `dod_comparison_${data.agent?.name || 'agent'}_${new Date().toISOString().slice(0, 10)}.csv`;
    } else {
      const dates = data.summary.dates || [];
      const headers = ['Caller_Name', 'Official_Email', 'Location', 'Class', ...dates.map((d) => `Sales_${d}`), 'Total_Sales_INR', 'Total_Orders', 'Share_Of_Team_Pct'];
      const rows = data.teamRosterMatrix.map((r) => [
        `"${r.name}"`,
        `"${r.officialEmail}"`,
        `"${r.location}"`,
        `"${r.className}"`,
        ...dates.map((d) => r.daySales[d] || 0),
        r.totalSales,
        r.totalOrders,
        `${r.shareOfTeam}%`,
      ]);
      csvContent = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
      filename = `dod_team_matrix_${data.team.location}_${new Date().toISOString().slice(0, 10)}.csv`;
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Data-date range for the ledger and the roster matrix
  const allDates = data?.summary?.dates ?? [];
  const minDate = [...allDates, ...(data?.dailyComparison ?? []).map((r) => r.date)].reduce((m, d) => (!m || d < m ? d : m), '');
  const maxDate = [...allDates, ...(data?.dailyComparison ?? []).map((r) => r.date)].reduce((m, d) => (d > m ? d : m), '');
  const { from, to, set: setRange } = useDateRange(minDate, maxDate);
  const matrixDates = allDates.filter((d) => inDateRange(d, from, to));
  const rangeOn = matrixDates.length !== allDates.length;
  const baseDate = data?.dailyComparison?.[0]?.date;
  const dayRows = (data?.dailyComparison ?? []).filter((r) => inDateRange(r.date, from, to));
  const daySort = useSort(dayRows, {
    date: (r) => r.date,
    sales: (r) => r.agent.sales,
    growth: (r) => r.agent.salesDelta,
    orders: (r) => r.agent.orders,
    connects: (r) => r.agent.connects,
    teamSales: (r) => r.team.sales,
    teamGrowth: (r) => r.team.salesDelta,
    teamOrders: (r) => r.team.orders,
    share: (r) => r.sharePct,
    cum: (r) => r.cumulative.agentSales,
  });
  const matrixRows = data?.teamRosterMatrix ?? [];
  const matrixSort = useSort(matrixRows, {
    caller: (a) => a.name,
    cls: (a) => a.className,
    ...Object.fromEntries(matrixDates.map((d) => [`d:${d}`, (a: TeamRosterItem) => a.daySales[d] || 0])),
    total: (a) => (rangeOn ? matrixDates.reduce((sum, d) => sum + (a.daySales[d] || 0), 0) : a.totalSales),
    orders: (a) => a.totalOrders,
    share: (a) => a.shareOfTeam,
  });

  const change = (date: string, delta: number, pct: number | null) =>
    date === baseDate ? (
      'First day'
    ) : delta === 0 ? (
      '0'
    ) : (
      <span className={delta > 0 ? 'is-good-text' : 'is-missed-text'}>
        {delta > 0 ? '+' : ''}
        {formatCurrencyINR(delta)}
        {pct !== null && <small>{delta > 0 ? '+' : ''}{pct}%</small>}
      </span>
    );

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <h2 className="section-title">{data?.agent ? `${data.agent.name}, day by day` : 'Team, day by day'}</h2>
          <p>
            Daily sales, orders and connects next to the {data?.team.location || userLocation || 'branch'} team
            {data?.team.agentCount ? ` of ${data.team.agentCount} callers` : ''}
          </p>
        </div>
        <div className="actions">
          {isStaff && !lockAgent && (
            <>
              <div className="segments">
                {([['comparison', 'One caller'], ['matrix', 'Whole team']] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={activeViewMode === mode}
                    onClick={() => {
                      soundFx.playPop();
                      setActiveViewMode(mode);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {(userRole === 'superAdmin' || userRole === 'manager') && (
                <select
                  className="input"
                  aria-label="Location"
                  value={selectedLocation}
                  onChange={(e) => {
                    setSelectedLocation(e.target.value);
                    setSelectedAgent('');
                  }}
                >
                  <option value="Dighe">Dighe</option>
                  <option value="Andheri">Andheri</option>
                  <option value="Bangalore">Bangalore</option>
                </select>
              )}
              {activeViewMode === 'comparison' && data?.teamRosterMatrix && (
                <select className="input" aria-label="Caller" value={selectedAgent} onChange={(e) => setSelectedAgent(e.target.value)}>
                  {!selectedAgent && <option value="">Choose a caller</option>}
                  {data.teamRosterMatrix.map((a) => (
                    <option key={a.officialEmail} value={a.officialEmail}>
                      {a.name || a.officialEmail}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          <button type="button" onClick={handleExportCSV} disabled={loading || !data} className="btn">
            <Download className="icon" aria-hidden />
            Export CSV
          </button>
          <button type="button" onClick={() => fetchData(true)} disabled={refreshing} className="btn" aria-label="Refresh day by day figures">
            <RefreshCw className={`icon ${refreshing ? 'icon-spin' : ''}`} aria-hidden />
            <span className="btn-label">Refresh</span>
          </button>
        </div>
      </div>

      {data && data.summary && (
        <div className="panel">
          <dl className="facts">
            <Fact label="Caller revenue" value={formatCurrencyINR(data.summary.totalAgentSales)} note={`${data.summary.totalAgentOrders} orders`} />
            <Fact label={`${data.team.location} team revenue`} value={formatCurrencyINR(data.summary.totalTeamSales)} note={`${data.summary.totalTeamOrders} orders`} />
            <Fact label="Caller's share of the team" value={`${data.summary.totalSharePct}%`} />
            <Fact
              label={`Latest day, ${monthDay(data.summary.latestDate)}`}
              value={formatCurrencyINR(data.summary.latestAgentSales)}
              note={`${data.summary.latestSharePct}% of the team's ${formatCurrencyINR(data.summary.latestTeamSales)}`}
            />
          </dl>
        </div>
      )}

      {activeViewMode === 'comparison' && data && (
        <div className="panel">
          <div className="panel-head">
            <h3>Caller and team by day</h3>
            <DateRangeFilter from={from} to={to} min={minDate} max={maxDate} onChange={setRange} />
          </div>
          <div className="sheet-scroll sheet-tall">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={daySort} k="date">Date</SortTh>
                  <SortTh sort={daySort} k="sales" right>Caller sales</SortTh>
                  <SortTh sort={daySort} k="growth">Change</SortTh>
                  <SortTh sort={daySort} k="orders">Orders</SortTh>
                  <SortTh sort={daySort} k="connects">Connects</SortTh>
                  <SortTh sort={daySort} k="teamSales" right>Team sales</SortTh>
                  <SortTh sort={daySort} k="teamGrowth">Change</SortTh>
                  <SortTh sort={daySort} k="teamOrders">Team orders</SortTh>
                  <SortTh sort={daySort} k="share">Share of team</SortTh>
                  <SortTh sort={daySort} k="cum" right>Caller sales so far</SortTh>
                </tr>
              </thead>
              <tbody>
                {daySort.sorted.map((r) => (
                  <tr key={r.date}>
                    <td>
                      {r.date}
                      <small>Day {r.dayNumber}</small>
                    </td>
                    <td>
                      <strong>{formatCurrencyINR(r.agent.sales)}</strong>
                    </td>
                    <td>{change(r.date, r.agent.salesDelta, r.agent.salesGrowthPct)}</td>
                    <td>
                      {r.agent.orders}
                      {r.date !== baseDate && r.agent.ordersDelta !== 0 && ` (${r.agent.ordersDelta > 0 ? '+' : ''}${r.agent.ordersDelta})`}
                    </td>
                    <td>{r.agent.connects || '-'}</td>
                    <td>{formatCurrencyINR(r.team.sales)}</td>
                    <td>{change(r.date, r.team.salesDelta, r.team.salesGrowthPct)}</td>
                    <td>{r.team.orders}</td>
                    <td>{r.sharePct}%</td>
                    <td>
                      {formatCurrencyINR(r.cumulative.agentSales)}
                      <small>
                        {r.cumulative.sharePct}% of {formatCurrencyINR(r.cumulative.teamSales)}
                      </small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* The whole team side by side (staff only) */}
      {activeViewMode === 'matrix' && data && isStaff && (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>{data.team.location} callers by day</h3>
              <p>Every caller's daily sales and share of the branch</p>
            </div>
            <DateRangeFilter from={from} to={to} min={minDate} max={maxDate} onChange={setRange} />
          </div>
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={matrixSort} k="caller">Caller</SortTh>
                  <SortTh sort={matrixSort} k="cls">Class</SortTh>
                  {matrixDates.map((d) => (
                    <SortTh key={d} sort={matrixSort} k={`d:${d}`} right>
                      {d.slice(5)}
                    </SortTh>
                  ))}
                  <SortTh sort={matrixSort} k="total" right>Revenue</SortTh>
                  <SortTh sort={matrixSort} k="orders">Orders</SortTh>
                  <SortTh sort={matrixSort} k="share">Share of branch</SortTh>
                </tr>
              </thead>
              <tbody>
                {matrixSort.sorted.map((agent) => (
                  <tr key={agent.officialEmail}>
                    <td>
                      {agent.name}
                      <small>{agent.officialEmail}</small>
                    </td>
                    <td>{agent.className}</td>
                    {matrixDates.map((d) => (
                      <td key={d}>{agent.daySales[d] > 0 ? formatCurrencyINR(agent.daySales[d]) : '-'}</td>
                    ))}
                    <td>
                      <strong>{formatCurrencyINR(rangeOn ? matrixDates.reduce((sum, d) => sum + (agent.daySales[d] || 0), 0) : agent.totalSales)}</strong>
                    </td>
                    <td>{rangeOn ? '-' : agent.totalOrders}</td>
                    <td>{rangeOn ? '-' : `${agent.shareOfTeam}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
