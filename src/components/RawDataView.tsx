import React, { useState, useEffect, useMemo } from 'react';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import { SortTh } from './SortTh';
import { useSort } from '../utils/useSort';
import { RawOrderRecord, RawVisitRecord } from '../shared/types';
import { formatCurrencyINR } from '../shared/incentive';
import { AlertCircle, Download, RefreshCw } from 'lucide-react';
import { Fact } from './MetricTile';
import { soundFx } from '../utils/audio';

interface RawDataViewProps {
  userRole: 'superAdmin' | 'manager' | 'tl' | 'agent';
  getIdToken: () => Promise<string>;
  defaultTab?: 'orders' | 'visits';
  targetAgentEmail?: string;
  targetAgentName?: string;
  lockAgent?: boolean;
}

export function RawDataView({
  userRole,
  getIdToken,
  defaultTab = 'orders',
  targetAgentEmail,
  targetAgentName,
  lockAgent = false,
}: RawDataViewProps) {
  const [activeTab, setActiveTab] = useState<'orders' | 'visits'>(defaultTab);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<{ ok: boolean; at: string; error?: string } | null>(null);

  const [allOrders, setOrders] = useState<RawOrderRecord[]>([]);
  const [allVisits, setVisits] = useState<RawVisitRecord[]>([]);
  const [allowedAgents, setAllowedAgents] = useState<
    Array<{ officialEmail: string; name: string; location: string }>
  >([]);
  const [summary, setSummary] = useState<{
    totalOrders: number;
    totalRevenue: number;
    totalVisits: number;
    aov: number;
  }>({
    totalOrders: 0,
    totalRevenue: 0,
    totalVisits: 0,
    aov: 0,
  });

  // Filters
  const [search, setSearch] = useState('');
  const [selectedLocation, setSelectedLocation] = useState<string>('all');
  const [selectedAgent, setSelectedAgent] = useState<string>(targetAgentEmail || 'all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  // Data-date range: applied to the rows already loaded, so changing it needs no new request
  const { minDate, maxDate } = useMemo(() => {
    let lo = '';
    let hi = '';
    for (const d of [...allOrders.map((o) => o.date), ...allVisits.map((v) => v.date)]) {
      const day = (d || '').slice(0, 10);
      if (!day) continue;
      if (!lo || day < lo) lo = day;
      if (!hi || day > hi) hi = day;
    }
    return { minDate: lo, maxDate: hi };
  }, [allOrders, allVisits]);
  const { from, to, set: setRange } = useDateRange(minDate, maxDate);
  const orders = useMemo(() => allOrders.filter((o) => inDateRange(o.date, from, to)), [allOrders, from, to]);
  const visits = useMemo(() => allVisits.filter((v) => inDateRange(v.date, from, to)), [allVisits, from, to]);
  const rangeOn = Boolean(from || to) && !(from === minDate && to === maxDate);

  useEffect(() => {
    if (targetAgentEmail) {
      setSelectedAgent(targetAgentEmail);
    }
  }, [targetAgentEmail]);

  const fetchData = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const token = await getIdToken();
      const params = new URLSearchParams();
      const effectiveAgent = targetAgentEmail || (selectedAgent !== 'all' ? selectedAgent : '');

      if (selectedLocation !== 'all' && !effectiveAgent) params.set('location', selectedLocation);
      if (effectiveAgent) params.set('agentEmail', effectiveAgent);
      if (selectedCategory !== 'all') params.set('category', selectedCategory);
      if (search.trim()) params.set('search', search.trim());

      const res = await fetch(`/api/raw-data?${params.toString()}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `HTTP ${res.status}`);
      }

      const json = await res.json();
      setOrders(json.orders || []);
      setVisits(json.visits || []);
      setSyncStatus(json.syncStatus || null);
      setSummary(
        json.summary || {
          totalOrders: 0,
          totalRevenue: 0,
          totalVisits: 0,
          aov: 0,
        }
      );
      if (Array.isArray(json.allowedAgents)) {
        setAllowedAgents(json.allowedAgents);
      }
    } catch (err: any) {
      console.error('Failed to load raw data:', err);
      setError(err?.message || 'Failed to load transaction data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [selectedLocation, selectedAgent, selectedCategory]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchData();
  };

  const exportCSV = () => {
    soundFx.playPop();
    let csvContent = '';
    let filename = '';

    if (activeTab === 'orders') {
      const headers = [
        'Order_ID',
        'Date',
        'Order_Time',
        'Agent_Email',
        'Location',
        'Category',
        'Channel',
        'Order_Phone',
        'Talk_Time_Cohort',
        'Order_Value',
      ];
      const rows = orders.map((o) => [
        `"${o.orderId}"`,
        `"${o.date}"`,
        `"${o.orderTime}"`,
        `"${o.agentEmail}"`,
        `"${o.location}"`,
        `"${o.category}"`,
        `"${o.channel}"`,
        `"${o.orderPhone}"`,
        `"${o.talkTimeCohort}"`,
        o.orderValue,
      ]);
      csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      filename = `raw_orders_${userRole}_${new Date().toISOString().slice(0, 10)}.csv`;
    } else {
      const headers = [
        'Visit_ID',
        'Type',
        'Date',
        'Visit_Date_Time',
        'Agent_Name',
        'Agent_Email',
        'Location',
        'Phone_Number',
        'Talk_Time_Seconds',
        'Visit_Source',
        'Interested_Sub_Status',
      ];
      const rows = visits.map((v) => [
        `"${v.id}"`,
        `"${v.type}"`,
        `"${v.date}"`,
        `"${v.visitDateTime}"`,
        `"${v.agentName || ''}"`,
        `"${v.agentEmail}"`,
        `"${v.location}"`,
        `"${v.phoneNumber}"`,
        v.talkTimeSeconds,
        `"${v.visitSource}"`,
        `"${v.interestedSubStatus || ''}"`,
      ]);
      csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      filename = `raw_visits_${userRole}_${new Date().toISOString().slice(0, 10)}.csv`;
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

  // Rows are shown 100 at a time: thousands of table rows at once make a phone slow
  const PAGE = 100;
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    setShown(PAGE);
  }, [activeTab, selectedLocation, selectedAgent, selectedCategory, from, to, allOrders, allVisits]);

  const orderSort = useSort(orders, {
    orderId: (o) => o.orderId,
    date: (o) => o.orderTime || o.date,
    caller: (o) => o.agentName || o.agentEmail,
    location: (o) => o.location,
    category: (o) => o.category,
    channel: (o) => o.channel,
    phone: (o) => o.orderPhone,
    cohort: (o) => o.talkTimeCohort,
    value: (o) => o.orderValue,
  });
  const visitSort = useSort(visits, {
    when: (v) => v.visitDateTime || v.date,
    caller: (v) => v.agentName || v.agentEmail,
    type: (v) => v.type,
    location: (v) => v.location,
    phone: (v) => v.phoneNumber,
    talk: (v) => v.talkTimeSeconds,
    source: (v) => v.visitSource,
  });
  const isStaff = userRole === 'superAdmin' || userRole === 'manager' || userRole === 'tl';

  const orderTotal = orders.reduce((a, o) => a + (o.orderValue || 0), 0);
  const total = activeTab === 'orders' ? orders.length : visits.length;
  const caller = (name: string | undefined, email: string, fallback?: string) => (
    <td>
      {name || email}
      {name ? <small>{email}</small> : fallback && <small>{fallback}</small>}
    </td>
  );

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <h2 className="section-title">Raw orders and visits</h2>
          <p>
            {targetAgentEmail
              ? `Orders and store visits credited to ${targetAgentName || targetAgentEmail}`
              : userRole === 'agent'
              ? 'Every order and store visit credited to you'
              : userRole === 'tl'
              ? 'Every order and store visit credited to your team'
              : 'Every order and store visit, all locations and callers'}
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={exportCSV} className="btn">
            <Download className="icon" aria-hidden />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              soundFx.playPop();
              fetchData(true);
            }}
            disabled={refreshing}
            className="btn"
            aria-label="Refresh raw data"
          >
            <RefreshCw className={`icon ${refreshing ? 'icon-spin' : ''}`} aria-hidden />
            <span className="btn-label">Refresh</span>
          </button>
        </div>
      </div>

      {/* The last raw-data fill failed: say so instead of showing zeros as if there were no orders. */}
      {syncStatus && !syncStatus.ok && (
        <div className="notice notice-danger">
          <AlertCircle className="icon" aria-hidden />
          <p>
            <strong>Raw orders and visits could not be loaded from the Google Sheet.</strong>{' '}
            {syncStatus.error || 'Ask the Super Admin to check the Raw_Revenue and Raw_Visit sync.'}
            {syncStatus.at && ` Last attempt: ${new Date(syncStatus.at).toLocaleString('en-IN')}`}
          </p>
        </div>
      )}

      <div className="panel">
        <dl className="facts">
          <Fact label="Orders" value={rangeOn ? orders.length : summary.totalOrders} />
          <Fact label="Order value" value={formatCurrencyINR(rangeOn ? orderTotal : summary.totalRevenue)} />
          <Fact label="Average order value" value={formatCurrencyINR(rangeOn ? (orders.length ? orderTotal / orders.length : 0) : summary.aov)} />
          <Fact label="Store visits" value={rangeOn ? visits.length : summary.totalVisits} />
        </dl>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div className="segments">
            {([['orders', 'Orders', rangeOn ? orders.length : summary.totalOrders], ['visits', 'Visits', rangeOn ? visits.length : summary.totalVisits]] as const).map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                aria-pressed={activeTab === id}
                onClick={() => {
                  soundFx.playPop();
                  setActiveTab(id);
                }}
              >
                {label} ({n})
              </button>
            ))}
          </div>
          <DateRangeFilter from={from} to={to} min={minDate} max={maxDate} onChange={setRange} />
        </div>
        <div className="actions filters">
          {(userRole === 'superAdmin' || userRole === 'manager') && (
            <select className="input" aria-label="Location" value={selectedLocation} onChange={(e) => setSelectedLocation(e.target.value)}>
              <option value="all">All locations</option>
              <option value="Dighe">Dighe</option>
              <option value="Andheri">Andheri</option>
              <option value="Bangalore">Bangalore</option>
            </select>
          )}
          {isStaff && !lockAgent && allowedAgents.length > 0 && (
            <select className="input" aria-label="Caller" value={selectedAgent} onChange={(e) => setSelectedAgent(e.target.value)}>
              <option value="all">{userRole === 'tl' ? 'All my callers' : 'All callers'}</option>
              {allowedAgents.map((a) => (
                <option key={a.officialEmail} value={a.officialEmail}>
                  {a.name || a.officialEmail}
                </option>
              ))}
            </select>
          )}
          {activeTab === 'orders' && (
            <select className="input" aria-label="Channel" value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)}>
              <option value="all">All channels</option>
              <option value="Shopify">Shopify</option>
              <option value="Another Number">Alternate number</option>
              <option value="Marketplace">Marketplace</option>
              <option value="POS">POS OC</option>
            </select>
          )}
          <form onSubmit={handleSearchSubmit}>
            <input
              type="search"
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={activeTab === 'orders' ? 'Order ID, phone or caller' : 'Phone, caller or location'}
              aria-label="Search"
            />
          </form>
        </div>

        {loading ? (
          <div className="empty">Loading orders and visits...</div>
        ) : error ? (
          <div className="empty">
            <p>{error}</p>
            <div className="actions">
              <button type="button" onClick={() => fetchData()} className="btn btn-primary">
                Try again
              </button>
            </div>
          </div>
        ) : total === 0 ? (
          <div className="empty">
            <h3>{activeTab === 'orders' ? 'No orders found' : 'No visits found'}</h3>
            <p>Try other filters, dates or search words</p>
          </div>
        ) : (
          <>
            <div className="sheet-scroll">
              {activeTab === 'orders' ? (
                <table className="sheet">
                  <thead>
                    <tr>
                      <SortTh sort={orderSort} k="orderId">Order ID</SortTh>
                      <SortTh sort={orderSort} k="date">Date</SortTh>
                      <SortTh sort={orderSort} k="caller">Caller</SortTh>
                      <SortTh sort={orderSort} k="location">Location</SortTh>
                      <SortTh sort={orderSort} k="category">Category</SortTh>
                      <SortTh sort={orderSort} k="channel">Channel</SortTh>
                      <SortTh sort={orderSort} k="phone">Phone</SortTh>
                      <SortTh sort={orderSort} k="cohort">Talk cohort</SortTh>
                      <SortTh sort={orderSort} k="value" right>Order value</SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {orderSort.sorted.slice(0, shown).map((o, i) => (
                      // One order can be credited to several agents, so the Order ID alone is not a unique key
                      <tr key={`${o.orderId}|${o.agentEmail}|${i}`}>
                        <td>{o.orderId}</td>
                        <td>
                          {o.date}
                          {o.orderTime && o.orderTime !== o.date && <small>{o.orderTime.split(' ')[1] || ''}</small>}
                        </td>
                        {caller(o.agentName, o.agentEmail, o.agentCategory)}
                        <td>{o.location}</td>
                        <td>{o.category}</td>
                        <td>{o.channel}</td>
                        <td>{o.orderPhone}</td>
                        <td>{o.talkTimeCohort}</td>
                        <td>
                          <strong>{formatCurrencyINR(o.orderValue)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="sheet">
                  <thead>
                    <tr>
                      <SortTh sort={visitSort} k="when">Date</SortTh>
                      <SortTh sort={visitSort} k="caller">Caller</SortTh>
                      <SortTh sort={visitSort} k="type">Type</SortTh>
                      <SortTh sort={visitSort} k="location">Location</SortTh>
                      <SortTh sort={visitSort} k="phone">Customer phone</SortTh>
                      <SortTh sort={visitSort} k="talk" right>Talk before visit</SortTh>
                      <SortTh sort={visitSort} k="source">Source</SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {visitSort.sorted.slice(0, shown).map((v, i) => {
                      const [visitDay, visitTime] = (v.visitDateTime || v.date).split(' ');
                      return (
                        <tr key={`${v.id}|${i}`}>
                          <td>
                            {visitDay}
                            {visitTime && <small>{visitTime}</small>}
                          </td>
                          {caller(v.agentName, v.agentEmail)}
                          <td>{v.type === 'HO' ? 'HO caller' : 'Store caller'}</td>
                          <td>{v.location}</td>
                          <td>{v.phoneNumber}</td>
                          <td>
                            {Math.floor(v.talkTimeSeconds / 60)}m {v.talkTimeSeconds % 60}s
                          </td>
                          <td>{v.visitSource}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            {total > shown && (
              <div className="panel-foot actions">
                <span>
                  Showing {shown} of {total}
                </span>
                <button type="button" onClick={() => setShown((n) => n + PAGE)} className="link">
                  Show 100 more
                </button>
                <button type="button" onClick={() => setShown(total)} className="link">
                  Show all
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
