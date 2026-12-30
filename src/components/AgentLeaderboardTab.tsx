import { SortTh } from './SortTh';
import { cachedGet } from '../utils/apiCache';
import { useSort } from '../utils/useSort';
import React, { useState, useEffect } from 'react';
import { round2 } from '../utils/format';
import { AgentLeaderboardRow, LocationRevenueData } from '../shared/types';
import { formatCurrencyINR, formatNumberINR } from '../shared/incentive';
import { RefreshCw } from 'lucide-react';
import { Fact } from './MetricTile';
import { soundFx } from '../utils/audio';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';

interface AgentLeaderboardTabProps {
  getIdToken: () => Promise<string>;
  currentAgentEmail: string;
  currentLocation: string;
  currentAgentType: string;
  /** False when this agent's group has no incentive in this cycle. */
  paid: boolean;
}

export function AgentLeaderboardTab({
  getIdToken,
  currentAgentEmail,
  currentLocation,
  currentAgentType,
  paid,
}: AgentLeaderboardTabProps) {
  // Normalize agent category
  const normalizedCategory: 'ho' | 'store' | 'preSales' =
    currentAgentType === 'PRE_SALES' || currentLocation.toLowerCase().includes('pre sales')
      ? 'preSales'
      : currentAgentType === 'STORE' ||
        currentLocation.toLowerCase().includes('andheri') ||
        currentLocation.toLowerCase().includes('bangalore')
      ? 'store'
      : 'ho';

  const [activeTab, setActiveTab] = useState<'ho' | 'store' | 'preSales'>(normalizedCategory);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [ownLocationRevenue, setLocationRevenue] = useState<LocationRevenueData | null>(null);
  const [storeRevenue, setStoreRevenue] = useState<LocationRevenueData | null>(null);
  const [showFullStructure, setShowFullStructure] = useState(false);
  const [data, setData] = useState<{
    ho: AgentLeaderboardRow[];
    store: AgentLeaderboardRow[];
    preSales: AgentLeaderboardRow[];
    allowedCategory?: 'HO' | 'STORE' | 'PRE_SALES' | 'ALL';
    userRole?: string;
  }>({
    ho: [],
    store: [],
    preSales: [],
    allowedCategory: undefined,
  });

  const fetchLeaderboards = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      // The location table is a bonus: if it cannot be loaded the leaderboard still shows
      const [json, locJson, storeJson] = await Promise.all([
        cachedGet<any>(getIdToken, '/api/agent-leaderboard', { force: isRefresh }),
        cachedGet<any>(getIdToken, `/api/location-revenue?location=${encodeURIComponent(currentLocation)}`, { force: isRefresh }).catch(() => null),
        cachedGet<any>(getIdToken, '/api/location-revenue?scope=store', { force: isRefresh }).catch(() => null),
      ]);
      const allowed = json.allowedCategory as 'HO' | 'STORE' | 'PRE_SALES' | 'ALL' | undefined;

      setData({
        ho: json.ho || [],
        store: json.store || [],
        preSales: json.preSales || [],
        allowedCategory: allowed,
        userRole: json.userRole,
      });

      if (locJson?.locationRevenue) {
        setLocationRevenue(locJson.locationRevenue);
      }
      if (storeJson?.locationRevenue) setStoreRevenue(storeJson.locationRevenue);

      // Automatically lock to the allowed category
      if (allowed === 'HO') setActiveTab('ho');
      else if (allowed === 'STORE') setActiveTab('store');
      else if (allowed === 'PRE_SALES') setActiveTab('preSales');
    } catch (err: any) {
      console.error('Failed to load agent leaderboard:', err);
      setError(err?.message || 'Could not load leaderboard.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchLeaderboards();
  }, []);

  const isStaff = data.allowedCategory === 'ALL' || data.userRole === 'superAdmin' || data.userRole === 'manager';

  // Determine which list to render
  const currentList =
    activeTab === 'preSales'
      ? data.preSales
      : activeTab === 'store'
      ? data.store
      : data.ho;

  const filteredList = currentList.filter(
    (row) =>
      row.name.toLowerCase().includes(search.toLowerCase()) ||
      row.location.toLowerCase().includes(search.toLowerCase()) ||
      row.officialEmail.toLowerCase().includes(search.toLowerCase())
  );

  const currentUserRow = currentList.find(
    (r) => r.isCurrentAgent || r.officialEmail.toLowerCase() === currentAgentEmail.toLowerCase()
  );

  const categoryTitle =
    activeTab === 'preSales'
      ? 'Pre Sales callers'
      : activeTab === 'store'
      ? 'Store callers'
      : 'HO callers';

  const categorySubtitle =
    activeTab === 'preSales'
      ? 'All Pre Sales callers in Dighe'
      : activeTab === 'store'
      ? 'All Store callers in Andheri and Bangalore'
      : 'All head office callers in Dighe';

  // Store Callers: the breakdown for all of them together (Andheri and Bangalore); HO Callers: their own location
  const locationRevenue = activeTab === 'store' ? storeRevenue : activeTab === 'ho' && ownLocationRevenue && !/andheri|bangalore/i.test(ownLocationRevenue.location) ? ownLocationRevenue : null;
  const locRows = locationRevenue?.rows ?? [];
  const locSort = useSort(locRows, {
    agent: (x) => x.agentEmail,
    shopOrd: (x) => x.shopifyOrders,
    shopRev: (x) => x.shopifyRevenue,
    altOrd: (x) => x.altOrders,
    altRev: (x) => x.altRevenue,
    mpOrd: (x) => x.mpOrders,
    mpRev: (x) => x.mpRevenue,
    posOrd: (x) => x.posOrders,
    posRev: (x) => x.posRevenue,
    totOrd: (x) => x.totalOrders,
    totRev: (x) => x.totalRevenue,
    aov: (x) => x.aov,
  });
  const preSort = useSort(filteredList, {
    rank: (x) => x.rank,
    name: (x) => x.name,
    location: (x) => x.location,
    days: (x) => x.activeDays,
    calls: (x) => x.avgCalls ?? 0,
    talk: (x) => x.avgTalkSeconds ?? 0,
    quality: (x) => x.qualityScore,
  });
  const hoSort = useSort(filteredList, {
    rank: (x) => x.rank,
    name: (x) => x.name,
    location: (x) => x.location,
    orders: (x) => x.orders,
    sales: (x) => x.sales,
    ach: (x) => x.achievementPct,
    cls: (x) => x.className,
    aov: (x) => x.aov,
    days: (x) => x.activeDays,
    connects: (x) => x.avgConnects,
    talk: (x) => x.avgTalkMinutes,
    quality: (x) => x.qualityScore,
    visits: (x) => x.visitsAttributed,
  });

  // The tiers and the quality gate only mean something while Pre Sales is paid an incentive
  const showTiers = paid || currentAgentType !== 'PRE_SALES';
  const youMark = <span className="tag tag-now">You</span>;
  const isMe = (row: AgentLeaderboardRow) => row.isCurrentAgent || row.officialEmail.toLowerCase() === currentAgentEmail.toLowerCase();
  const talk = (sec: number) => `${Math.floor(sec / 60)}m ${sec % 60}s`;
  const quality = (score: number | null) => (score !== null ? `${round2(score)}%` : '-');
  const rankCell = (rank: number) => <span className={`rank rank-${rank}`}>{rank}</span>;
  const nameCell = (row: AgentLeaderboardRow) => (
    <td>
      {row.name} {isMe(row) && youMark}
      <small>{row.officialEmail}</small>
    </td>
  );
  const tierCell = (value: string, tier: number) => (
    <td>
      {value}
      {showTiers && <small>{tier > 0 ? `Tier ${tier}` : 'Below tier 1'}</small>}
    </td>
  );

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <h2 className="section-title">{categoryTitle}</h2>
          <p>{categorySubtitle}</p>
        </div>
        <div className="actions">
          {/* Staff may look at every group; an agent only sees their own */}
          {isStaff && (
            <div className="segments">
              {([['ho', 'HO', data.ho], ['store', 'Store', data.store], ['preSales', 'Pre Sales', data.preSales]] as const).map(([id, label, list]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={activeTab === id}
                  onClick={() => {
                    soundFx.playPop();
                    setActiveTab(id);
                  }}
                >
                  {label} ({list.length})
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              soundFx.playPop();
              fetchLeaderboards(true);
            }}
            disabled={refreshing}
            className="btn"
            aria-label="Refresh leaderboard"
          >
            <RefreshCw className={`icon ${refreshing ? 'icon-spin' : ''}`} aria-hidden />
            <span className="btn-label">Refresh</span>
          </button>
        </div>
      </div>

      {currentUserRow && (
        <div className="hero">
          <dl className="facts facts-hero">
            <Fact label="Your rank" value={`${currentUserRow.rank} of ${currentList.length}`} />
            {activeTab === 'preSales' ? (
              <>
                <Fact label="Calls a day" value={currentUserRow.avgCalls ?? 0} />
                <Fact label="Talk time a call" value={talk(currentUserRow.avgTalkSeconds ?? 0)} />
                <Fact label="Quality" value={quality(currentUserRow.qualityScore)} />
                <Fact label="Worked days" value={currentUserRow.activeDays} />
              </>
            ) : (
              <>
                <Fact label="Revenue" value={formatCurrencyINR(currentUserRow.sales)} />
                <Fact label="Of target" value={`${formatNumberINR(currentUserRow.achievementPct, 1)}%`} />
                {paid && <Fact label="Class" value={currentUserRow.className === 'NQ' ? 'None yet' : currentUserRow.className} />}
                <Fact label="Orders" value={currentUserRow.orders} />
              </>
            )}
          </dl>
        </div>
      )}

      {locationRevenue && activeTab !== 'preSales' && (
        <div className="panel">
          <div className="panel-head">
            <h3>{locationRevenue.location} revenue</h3>
            <button type="button" onClick={() => setShowFullStructure(!showFullStructure)} className="btn" aria-expanded={showFullStructure}>
              {showFullStructure ? 'Hide revenue by caller' : 'Show revenue by caller'}
            </button>
          </div>
          <dl className="facts">
            <Fact label="Revenue" value={formatCurrencyINR(locationRevenue.totalRevenue)} />
            <Fact label="Orders" value={locationRevenue.totalOrders} />
            <Fact label="Average order value" value={formatCurrencyINR(locationRevenue.aov)} />
            <Fact label="Callers" value={locationRevenue.rows.length} />
          </dl>
          <dl className="facts">
            {([['Shopify', 'shopify'], ['Alternate number', 'bfan'], ['Marketplace', 'bfmp'], ['POS OC', 'posoc']] as const).map(([label, key]) => (
              <Fact key={key} label={label} value={formatCurrencyINR(locationRevenue.categories[key].sales)} note={`${locationRevenue.categories[key].orders} orders`} />
            ))}
          </dl>

          {showFullStructure && (
            <div className="sheet-scroll">
              <div className="panel-head">
                <p>As in the sheet's Revenue_Table_Structure</p>
                <ExportCsvButton
                    filename={csvName('revenue_table', locationRevenue.location, csvStamp())}
                    getRows={() => [
                      ['Agent', 'Shopify Orders', 'Shopify Revenue', 'Alt No. Orders', 'Alt No. Revenue', 'Marketplace Orders', 'Marketplace Revenue', 'POS OC Orders', 'POS OC Revenue', 'Total Orders', 'Total Revenue', 'AOV'],
                      ...locationRevenue.rows.map((r) => [r.agentEmail, r.shopifyOrders, Math.round(r.shopifyRevenue), r.altOrders, Math.round(r.altRevenue), r.mpOrders, Math.round(r.mpRevenue), r.posOrders, Math.round(r.posRevenue), r.totalOrders, Math.round(r.totalRevenue), Math.round(r.aov)]),
                      ['Total (' + locationRevenue.location + ')', locationRevenue.categories.shopify.orders, Math.round(locationRevenue.categories.shopify.sales), locationRevenue.categories.bfan.orders, Math.round(locationRevenue.categories.bfan.sales), locationRevenue.categories.bfmp.orders, Math.round(locationRevenue.categories.bfmp.sales), locationRevenue.categories.posoc.orders, Math.round(locationRevenue.categories.posoc.sales), locationRevenue.totalOrders, Math.round(locationRevenue.totalRevenue), Math.round(locationRevenue.aov)],
                    ]}
                  />
              </div>
              <table className="sheet">
                <thead>
                  <tr>
                    <SortTh sort={locSort} k="agent">Agent</SortTh>
                    <SortTh sort={locSort} k="shopOrd" right>Shopify orders</SortTh>
                    <SortTh sort={locSort} k="shopRev" right>Shopify revenue</SortTh>
                    <SortTh sort={locSort} k="altOrd" right>Alt no. orders</SortTh>
                    <SortTh sort={locSort} k="altRev" right>Alt no. revenue</SortTh>
                    <SortTh sort={locSort} k="mpOrd" right>Marketplace orders</SortTh>
                    <SortTh sort={locSort} k="mpRev" right>Marketplace revenue</SortTh>
                    <SortTh sort={locSort} k="posOrd" right>POS OC orders</SortTh>
                    <SortTh sort={locSort} k="posRev" right>POS OC revenue</SortTh>
                    <SortTh sort={locSort} k="totOrd" right>Total orders</SortTh>
                    <SortTh sort={locSort} k="totRev" right>Total revenue</SortTh>
                    <SortTh sort={locSort} k="aov" right>AOV</SortTh>
                  </tr>
                </thead>
                <tbody>
                  {locSort.sorted.map((r) => {
                    const me = r.agentEmail.toLowerCase() === currentAgentEmail.toLowerCase();
                    return (
                    <tr key={r.agentEmail} className={me ? 'is-now' : undefined}>
                      <td>
                        {r.agentEmail} {me && youMark}
                      </td>
                      <td>{r.shopifyOrders}</td>
                      <td>{formatCurrencyINR(r.shopifyRevenue)}</td>
                      <td>{r.altOrders}</td>
                      <td>{formatCurrencyINR(r.altRevenue)}</td>
                      <td>{r.mpOrders}</td>
                      <td>{formatCurrencyINR(r.mpRevenue)}</td>
                      <td>{r.posOrders}</td>
                      <td>{formatCurrencyINR(r.posRevenue)}</td>
                      <td>{r.totalOrders}</td>
                      <td>{formatCurrencyINR(r.totalRevenue)}</td>
                      <td>{formatCurrencyINR(r.aov)}</td>
                    </tr>
                    );
                  })}
                  <tr className="is-total">
                    <td>Total ({locationRevenue.location})</td>
                    {(['shopify', 'bfan', 'bfmp', 'posoc'] as const).map((key) => (
                      <React.Fragment key={key}>
                        <td>{locationRevenue.categories[key].orders}</td>
                        <td>{formatCurrencyINR(locationRevenue.categories[key].sales)}</td>
                      </React.Fragment>
                    ))}
                    <td>{locationRevenue.totalOrders}</td>
                    <td>{formatCurrencyINR(locationRevenue.totalRevenue)}</td>
                    <td>{formatCurrencyINR(locationRevenue.aov)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Standings</h3>
            <p>{activeTab !== 'preSales' ? 'Ranked by revenue.' : showTiers ? 'Ranked by incentive payout. The payout itself is not shown to colleagues.' : 'Ranked by calls a day.'}</p>
          </div>
          <div className="actions">
            <input type="search" className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search callers" aria-label={`Search ${categoryTitle}`} />
            <ExportCsvButton
              filename={csvName('leaderboard', categoryTitle, csvStamp())}
              disabled={filteredList.length === 0}
              getRows={() =>
                activeTab === 'preSales'
                  ? [
                      ['Rank', 'Caller', 'Official Email', 'Location', 'Worked Days', 'Inbound Calls / Day', 'Average Talk Time (sec)', 'Quality Score %', 'Quality Gate (>=85) Met'],
                      ...filteredList.map((r) => [r.rank, r.name, r.officialEmail, r.location, r.activeDays, r.avgCalls ?? 0, Math.round(r.avgTalkSeconds || 0), r.qualityScore ?? '', (r.qualityScore ?? 0) >= 85 ? 'Yes' : 'No']),
                    ]
                  : [
                      ['Rank', 'Caller', 'Official Email', 'Location', 'Orders', 'Net Revenue', 'Target Achieved %', 'Class', 'AOV', 'Worked Days', 'Daily Connects', 'Daily Talk Time (min)', 'Quality Score %', 'Store Footfalls'],
                      ...filteredList.map((r) => [r.rank, r.name, r.officialEmail, r.location, r.orders, Math.round(r.sales), Number((r.achievementPct || 0).toFixed(1)), r.className, Math.round(r.aov || 0), r.activeDays, r.avgConnects, r.avgTalkMinutes, r.qualityScore ?? '', r.visitsAttributed]),
                    ]
              }
            />
          </div>
        </div>
        {loading ? (
          <div className="empty">Loading standings...</div>
        ) : error ? (
          <div className="empty">
            <p>{error}</p>
            <div className="actions">
              <button type="button" onClick={() => fetchLeaderboards()} className="btn btn-primary">
                Try again
              </button>
            </div>
          </div>
        ) : filteredList.length === 0 ? (
          <div className="empty">
            <h3>No callers found</h3>
            <p>{search ? 'Try a shorter search' : 'No data recorded yet for this group'}</p>
          </div>
        ) : activeTab === 'preSales' ? (
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={preSort} k="rank">Rank</SortTh>
                  <SortTh sort={preSort} k="name">Caller</SortTh>
                  <SortTh sort={preSort} k="location">Location</SortTh>
                  <SortTh sort={preSort} k="days">Worked days</SortTh>
                  <SortTh sort={preSort} k="calls" right>Calls a day</SortTh>
                  <SortTh sort={preSort} k="talk" right>Talk time a call</SortTh>
                  <SortTh sort={preSort} k="quality">Quality</SortTh>
                  {showTiers && <SortTh sort={preSort} k="quality">Quality gate (85%)</SortTh>}
                </tr>
              </thead>
              <tbody>
                {preSort.sorted.map((row) => (
                  <tr key={row.officialEmail} className={isMe(row) ? 'is-now' : undefined}>
                    <td>{rankCell(row.rank)}</td>
                    {nameCell(row)}
                    <td>{row.location}</td>
                    <td>{row.activeDays}</td>
                    {tierCell(String(row.avgCalls ?? 0), row.callsTier ?? 0)}
                    {tierCell(`${row.avgTalkSeconds ?? 0}s`, row.talkTier ?? 0)}
                    <td className={row.qualityScore === null ? undefined : row.qualityScore >= 85 ? 'is-good-text' : 'is-missed-text'}>{quality(row.qualityScore)}</td>
                    {showTiers && (
                      <td>
                        <span className={`tag ${(row.qualityScore ?? 0) >= 85 ? 'tag-good' : ''}`}>{(row.qualityScore ?? 0) >= 85 ? 'Met' : 'Locked'}</span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={hoSort} k="rank">Rank</SortTh>
                  <SortTh sort={hoSort} k="name">Caller</SortTh>
                  <SortTh sort={hoSort} k="location">Location</SortTh>
                  <SortTh sort={hoSort} k="orders" right>Orders</SortTh>
                  <SortTh sort={hoSort} k="sales" right>Revenue</SortTh>
                  <SortTh sort={hoSort} k="ach" right>Of target</SortTh>
                  <SortTh sort={hoSort} k="cls">Class</SortTh>
                  <SortTh sort={hoSort} k="aov" right>AOV</SortTh>
                  <SortTh sort={hoSort} k="days">Worked days</SortTh>
                  <SortTh sort={hoSort} k="connects" right>Connects a day</SortTh>
                  <SortTh sort={hoSort} k="talk" right>Talk time a day</SortTh>
                  <SortTh sort={hoSort} k="quality">Quality</SortTh>
                  <SortTh sort={hoSort} k="visits" right>Store visits</SortTh>
                </tr>
              </thead>
              <tbody>
                {hoSort.sorted.map((row) => (
                  <tr key={row.officialEmail} className={isMe(row) ? 'is-now' : undefined}>
                    <td>{rankCell(row.rank)}</td>
                    {nameCell(row)}
                    <td>{row.location}</td>
                    <td>{row.orders}</td>
                    <td>{formatCurrencyINR(row.sales)}</td>
                    <td className={row.achievementPct >= 100 ? 'is-good-text' : undefined}>{formatNumberINR(row.achievementPct, 1)}%</td>
                    <td>
                      <span className={`tag ${row.className === 'NQ' ? '' : 'tag-good'}`}>{row.className === 'NQ' ? 'None yet' : row.className}</span>
                    </td>
                    <td>{formatCurrencyINR(row.aov)}</td>
                    <td>{row.activeDays}</td>
                    <td>{row.avgConnects}</td>
                    <td>{row.avgTalkMinutes}m</td>
                    <td className={(row.qualityScore ?? 0) >= 85 ? 'is-good-text' : undefined}>{quality(row.qualityScore)}</td>
                    <td>{row.visitsAttributed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
