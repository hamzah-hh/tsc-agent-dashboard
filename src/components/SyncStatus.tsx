import { useState, useEffect } from 'react';
import { SyncLogRecord } from '../shared/types';
import { formatNumberINR } from '../shared/incentive';
import { SortTh } from './SortTh';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import { useSort } from '../utils/useSort';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';
import { RefreshCw, CheckCircle, XCircle, ExternalLink } from 'lucide-react';

const istDay = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

interface SyncStatusProps {
  getIdToken: () => Promise<string>;
}

export function SyncStatus({ getIdToken }: SyncStatusProps) {
  const [logs, setLogs] = useState<SyncLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchLogs = async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/sync-logs', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }

      const data = await res.json();
      setLogs(data.logs || []);
    } catch (err: any) {
      console.error('Error fetching sync logs:', err);
      setError(err?.message || 'Failed to load sync status');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  // Compute status dot based on latest record:
  // green = ok and lastDataDate within 2 days (in IST)
  // yellow = ok but older
  // red = error (or no logs)
  let latestTone = '';
  let latestText = 'No logs available';

  if (logs.length > 0) {
    const latest = logs[0];
    if (latest.result === 'error') {
      latestTone = 'is-missed-text';
      latestText = 'Last sync failed';
    } else {
      // Check lastDataDate within 2 days in IST
      const nowIST = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
      const todayISTStr = nowIST.toISOString().split('T')[0];
      const todayMs = new Date(todayISTStr + 'T00:00:00Z').getTime();

      if (latest.lastDataDate) {
        const lastDateMs = new Date(latest.lastDataDate + 'T00:00:00Z').getTime();
        const daysDiff = Math.round((todayMs - lastDateMs) / (1000 * 60 * 60 * 24));
        if (daysDiff <= 2) {
          latestTone = 'is-good-text';
          latestText = `Healthy (up to ${latest.lastDataDate})`;
        } else {
          latestTone = 'is-missed-text';
          latestText = `Delayed (last date ${latest.lastDataDate}, >2 days ago)`;
        }
      } else {
        latestTone = 'is-good-text';
        latestText = 'Sync successful';
      }
    }
  }

  // Sync-day range (IST)
  const logDays = logs.map((l) => istDay(l.time));
  const minDay = logDays.reduce((m, d) => (!m || d < m ? d : m), '');
  const maxDay = logDays.reduce((m, d) => (d > m ? d : m), '');
  const { from, to, set: setRange } = useDateRange(minDay, maxDay);
  const shownLogs = logs.filter((l) => inDateRange(istDay(l.time), from, to));

  const sort = useSort(shownLogs, {
    time: (l) => new Date(l.time).getTime(),
    source: (l) => l.source,
    result: (l) => l.result,
    rows: (l) => l.rows,
    agents: (l) => l.agents,
    date: (l) => l.lastDataDate,
  });

  return (
    <div className="space-y-6">
      <div className="pagehead">
        <div>
          <h2 className="section-title">Sync status</h2>
          <p><span className={latestTone}>{latestText}</span>. The last 30 syncs from the sheet, Excel imports and test runs.</p>
        </div>
        <div className="actions">
          <DateRangeFilter from={from} to={to} min={minDay} max={maxDay} onChange={setRange} />
          <ExportCsvButton
            filename={csvName('sync_log', csvStamp())}
            disabled={logs.length === 0}
            getRows={() => [
              ['Time (IST)', 'Source', 'Result', 'Rows', 'Agents', 'Last Data Date', 'AI OK', 'AI Failed', 'Error', 'Warnings'],
              ...shownLogs.map((l) => [
                new Date(l.time).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }),
                l.source === 'apps-script' ? 'Apps Script (Daily)' : l.source === 'import' ? 'Excel Manual Import' : 'Test Suite',
                l.result === 'ok' ? 'OK' : 'Error',
                l.rows,
                l.agents,
                l.lastDataDate || '',
                l.aiOk,
                l.aiFailed,
                l.error || '',
                (l.warnings || []).join(' | '),
              ]),
            ]}
          />
          <button type="button" onClick={() => fetchLogs(true)} disabled={refreshing} className="btn">
            <RefreshCw className={`icon ${refreshing ? 'icon-spin' : ''}`} aria-hidden />
            Refresh
          </button>
        </div>
      </div>

      <div className="panel panel-row">
        <div>
          <strong>Main Google Sheet</strong> <span className="tag tag-good">Connected</span>
          <p className="sheet-id">1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk</p>
        </div>
        <a
          href="https://docs.google.com/spreadsheets/d/1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk/edit?usp=sharing"
          target="_blank"
          rel="noopener noreferrer"
          className="btn"
        >
          Open the sheet
          <ExternalLink className="icon" aria-hidden />
        </a>
      </div>

      {/* Table of Sync Records */}
      <div className="bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto text-amber-500 mb-2" />
            Loading sync records...
          </div>
        ) : error ? (
          <div className="p-8 text-center text-xs text-rose-600 dark:text-rose-400">
            {error}
          </div>
        ) : logs.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
            No sync operations recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300 border-collapse">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase font-semibold text-[10px] tracking-wider font-mono">
                <tr>
                  <SortTh sort={sort} k="time" className="py-3 px-4">Time</SortTh>
                  <SortTh sort={sort} k="source" className="py-3 px-4">Source</SortTh>
                  <SortTh sort={sort} k="result" className="py-3 px-4 text-center">Result</SortTh>
                  <SortTh sort={sort} k="rows" right className="py-3 px-4 text-right">Rows</SortTh>
                  <SortTh sort={sort} k="agents" right className="py-3 px-4 text-right">Agents</SortTh>
                  <SortTh sort={sort} k="date" className="py-3 px-4">Last Data Date</SortTh>
                  <th className="py-3 px-4">Warnings / Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sort.sorted.map((log, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60 transition">
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {new Date(log.time).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </td>
                    <td className="py-3 px-4">
                      <span className="capitalize font-semibold text-slate-800 dark:text-slate-200 font-mono">
                        {log.source === 'apps-script'
                          ? 'Apps Script (Daily)'
                          : log.source === 'import'
                          ? 'Excel Manual Import'
                          : 'Test Suite'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      {log.result === 'ok' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60 font-mono">
                          <CheckCircle className="w-3 h-3" />
                          OK
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 font-mono">
                          <XCircle className="w-3 h-3" />
                          Error
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-medium text-slate-800 dark:text-slate-200 font-mono">
                      {log.rows !== undefined ? formatNumberINR(log.rows) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-medium text-slate-800 dark:text-slate-200 font-mono">
                      {log.agents !== undefined ? formatNumberINR(log.agents) : '—'}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-700 dark:text-slate-300 font-mono">
                      {log.lastDataDate || '—'}
                    </td>
                    <td className="py-3 px-4 text-[11px]">
                      {log.aiOk !== undefined && (
                        <div className="mb-1">
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800/60 font-mono">
                            AI: {log.aiOk} OK{log.aiFailed ? `, ${log.aiFailed} failed` : ''}
                          </span>
                        </div>
                      )}
                      {log.error ? (
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">{log.error}</span>
                      ) : log.warnings && log.warnings.length > 0 ? (
                        <div className="space-y-0.5 text-amber-700 dark:text-amber-400 max-w-md truncate font-mono">
                          {log.warnings.join(' • ')}
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">None</span>
                      )}
                    </td>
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
