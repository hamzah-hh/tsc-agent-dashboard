import { SortTh } from './SortTh';
import { cachedGet } from '../utils/apiCache';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import { useSort } from '../utils/useSort';
import { useState, useEffect } from 'react';
import { TeamRevenueDoc } from '../shared/types';
import { formatCurrencyINR } from '../shared/incentive';
import { AlertCircle, Download, RefreshCw } from 'lucide-react';
import { soundFx } from '../utils/audio';
import { Fact } from './MetricTile';
import { RevenueDiscrepancyForm } from './RevenueDiscrepancyForm';

interface TeamRevenueTabProps {
  getIdToken: () => Promise<string>;
  agentLocation: string;
}

const CHANNELS = [
  { key: 'shopify', label: 'Shopify' },
  { key: 'bfan', label: 'BFAN' },
  { key: 'bfmp', label: 'BFMP' },
  { key: 'posoc', label: 'POSOC' },
] as const;

export function TeamRevenueTab({ getIdToken, agentLocation }: TeamRevenueTabProps) {
  const [data, setData] = useState<TeamRevenueDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchRevenue = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const json = await cachedGet<any>(getIdToken, `/api/team-revenue?location=${encodeURIComponent(agentLocation)}`, { force: isRefresh });
      setData(json.teamRevenue);
    } catch (err: any) {
      console.error('Failed to load team revenue:', err);
      setError(err?.message || 'Could not load team revenue data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchRevenue();
  }, [agentLocation]);

  const dailyList = data?.daily || [];
  const firstDay = dailyList.reduce((m, d) => (!m || d.date < m ? d.date : m), '');
  const lastDay = dailyList.reduce((m, d) => (d.date > m ? d.date : m), '');
  const { from, to, set: setRange } = useDateRange(firstDay, lastDay);
  const filteredDaily = dailyList.filter((d) => inDateRange(d.date, from, to));

  const categories = data?.categories || {
    shopify: { orders: 0, sales: 0, pctOfSales: 0 },
    bfan: { orders: 0, sales: 0, pctOfSales: 0 },
    bfmp: { orders: 0, sales: 0, pctOfSales: 0 },
    posoc: { orders: 0, sales: 0, pctOfSales: 0 },
  };

  const exportCSV = () => {
    if (!data || dailyList.length === 0) return;
    const headers = [
      'Date',
      'Day',
      'Shopify_Orders',
      'Shopify_Revenue',
      'BFAN_Orders',
      'BFAN_Revenue',
      'BFMP_Orders',
      'BFMP_Revenue',
      'POSOC_Orders',
      'POSOC_Revenue',
      'Total_Orders',
      'Total_Revenue',
    ];
    const rows = dailyList.map((d) => [
      d.date,
      d.day,
      d.shopify.orders,
      d.shopify.sales,
      d.bfan.orders,
      d.bfan.sales,
      d.bfmp.orders,
      d.bfmp.sales,
      d.posoc.orders,
      d.posoc.sales,
      d.totalOrders,
      d.totalSales,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `${data.location}_Team_Revenue_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const sort = useSort(filteredDaily, {
    date: (d) => d.date,
    day: (d) => d.day,
    shopify: (d) => d.shopify.sales,
    bfan: (d) => d.bfan.sales,
    bfmp: (d) => d.bfmp.sales,
    posoc: (d) => d.posoc.sales,
    orders: (d) => d.totalOrders,
    total: (d) => d.totalSales,
  });

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <h2 className="section-title">{agentLocation} team revenue</h2>
          <p>Orders and revenue by channel, as in the main sheet</p>
        </div>
        <div className="actions">
          <button
            type="button"
            onClick={() => document.getElementById('revenue-discrepancy-section')?.scrollIntoView({ behavior: 'smooth' })}
            className="btn"
          >
            Report a discrepancy
          </button>
          <button type="button" onClick={exportCSV} disabled={dailyList.length === 0} className="btn">
            <Download className="icon" aria-hidden />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              soundFx.playPop();
              fetchRevenue(true);
            }}
            disabled={refreshing}
            className="btn"
            aria-label="Refresh team revenue"
          >
            <RefreshCw className={`icon ${refreshing ? 'icon-spin' : ''}`} aria-hidden />
            <span className="btn-label">Refresh</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="section-loading">Loading {agentLocation} team revenue...</div>
      ) : error ? (
        <div className="panel empty">
          <h3>Could not load team revenue</h3>
          <p>{error}</p>
          <div className="actions">
            <button type="button" onClick={() => fetchRevenue()} className="btn btn-primary">
              Try again
            </button>
          </div>
        </div>
      ) : !data ? (
        <div className="panel empty">No revenue recorded yet for {agentLocation}</div>
      ) : (
        <>
          <div className="panel">
            <dl className="facts">
              <Fact label="Team revenue" value={formatCurrencyINR(data.totalSales)} note="This cycle" />
              <Fact label="Orders closed" value={data.totalOrders} note="All channels" />
              <Fact label="Average order value" value={formatCurrencyINR(data.aov)} />
              <Fact label="Days with sales" value={dailyList.length} />
            </dl>
            <dl className="facts">
              {CHANNELS.map(({ key, label }) => {
                const c = categories[key];
                return (
                  <Fact
                    key={key}
                    label={label}
                    value={formatCurrencyINR(c.sales)}
                    note={`${c.pctOfSales || 0}%, ${c.orders} orders${c.orders > 0 ? ` at ${formatCurrencyINR(Math.round(c.sales / c.orders))}` : ''}`}
                  />
                );
              })}
            </dl>
          </div>

          {!data.hasDoDSplit && data.totalSales > 0 && (
            <div className="notice notice-warning">
              <AlertCircle className="icon" aria-hidden />
              <p>
                <strong>No channel split in the sheet.</strong> The totals come from the main sheet. The channels show ₹0 because the sheet has no split by Shopify, BFAN, BFMP and POSOC.
              </p>
            </div>
          )}

          <div className="panel">
            <div className="panel-head">
              <div>
                <h3>Day by day</h3>
                <p>The four channels add up to the day's orders and revenue</p>
              </div>
              <DateRangeFilter from={from} to={to} min={firstDay} max={lastDay} onChange={setRange} />
            </div>
            <div className="sheet-scroll sheet-tall">
              <table className="sheet">
                <thead>
                  <tr>
                    <SortTh sort={sort} k="date">Date</SortTh>
                    <SortTh sort={sort} k="day">Day</SortTh>
                    {CHANNELS.map(({ key, label }) => (
                      <SortTh key={key} sort={sort} k={key} right>{label}</SortTh>
                    ))}
                    <SortTh sort={sort} k="orders" right>Orders</SortTh>
                    <SortTh sort={sort} k="total" right>Revenue</SortTh>
                  </tr>
                </thead>
                <tbody>
                  {sort.sorted.map((row) => (
                    <tr key={row.date}>
                      <td>{row.date}</td>
                      <td>{row.day}</td>
                      {CHANNELS.map(({ key }) => (
                        <td key={key}>
                          {formatCurrencyINR(row[key].sales)}
                          <small>{row[key].orders} orders</small>
                        </td>
                      ))}
                      <td>{row.totalOrders}</td>
                      <td>
                        <strong>{formatCurrencyINR(row.totalSales)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <RevenueDiscrepancyForm />
        </>
      )}
    </div>
  );
}
