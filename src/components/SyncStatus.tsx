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
    <div className="stack">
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
      <div className="panel">
        {loading ? (
          <div className="center note">
            <RefreshCw className="icon icon-spin is-warn-text" />
            Loading sync records...
          </div>
        ) : error ? (
          <div className="center is-missed-text">
            {error}
          </div>
        ) : logs.length === 0 ? (
          <div className="center note">
            No sync operations recorded yet.
          </div>
        ) : (
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={sort} k="time">Time</SortTh>
                  <SortTh sort={sort} k="source">Source</SortTh>
                  <SortTh sort={sort} k="result">Result</SortTh>
                  <SortTh sort={sort} k="rows" right>Rows</SortTh>
                  <SortTh sort={sort} k="agents" right>Agents</SortTh>
                  <SortTh sort={sort} k="date">Last Data Date</SortTh>
                  <th>Warnings / Notes</th>
                </tr>
              </thead>
              <tbody>
                {sort.sorted.map((log, idx) => (
                  <tr key={idx}>
                    <td>
                      {new Date(log.time).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </td>
                    <td>
                      <span className="strong">
                        {log.source === 'apps-script'
                          ? 'Apps Script (Daily)'
                          : log.source === 'import'
                          ? 'Excel Manual Import'
                          : 'Test Suite'}
                      </span>
                    </td>
                    <td>
                      {log.result === 'ok' ? (
                        <span className="tag tag-good">
                          <CheckCircle className="icon" />
                          OK
                        </span>
                      ) : (
                        <span className="tag tag-bad">
                          <XCircle className="icon" />
                          Error
                        </span>
                      )}
                    </td>
                    <td>
                      {log.rows !== undefined ? formatNumberINR(log.rows) : '—'}
                    </td>
                    <td>
                      {log.agents !== undefined ? formatNumberINR(log.agents) : '—'}
                    </td>
                    <td>
                      {log.lastDataDate || '—'}
                    </td>
                    <td>
                      {log.aiOk !== undefined && (
                        <div>
                          <span className="tag tag-info">
                            AI: {log.aiOk} OK{log.aiFailed ? `, ${log.aiFailed} failed` : ''}
                          </span>
                        </div>
                      )}
                      {log.error ? (
                        <span className="is-missed-text">{log.error}</span>
                      ) : log.warnings && log.warnings.length > 0 ? (
                        <div className="stack-tight truncate is-warn-text">
                          {log.warnings.join(' • ')}
                        </div>
                      ) : (
                        <span className="muted">None</span>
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
