import { SortTh } from './SortTh';
import { useSort } from '../utils/useSort';
import { useState, useEffect } from 'react';
import { round2 } from '../utils/format';
import { LeaderboardRecord, LeaderboardRow } from '../shared/types';
import { formatCurrencyINR, formatNumberINR } from '../shared/incentive';
import { RefreshCw } from 'lucide-react';
import { soundFx } from '../utils/audio';
import { fireMilestoneBurst } from '../utils/confetti';
import { AnimatedCounter } from './AnimatedCounter';
import { StaleBanner } from './StaleBanner';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';

interface LeaderboardsProps {
  userRole: 'superAdmin' | 'manager' | 'tl';
  userLocation?: string;
  activeCycleId: string;
  cycleName?: string;
  getIdToken?: () => Promise<string>;
}

const ALL_LOCATIONS = ['Dighe (Pre Sales)', 'Dighe', 'Andheri', 'Bangalore'];

export function Leaderboards({ userRole, userLocation, activeCycleId, cycleName, getIdToken }: LeaderboardsProps) {
  const allowedLocations =
    userRole === 'tl' && userLocation
      ? [userLocation]
      : ALL_LOCATIONS;

  const [activeLocation, setActiveLocation] = useState<string>(
    allowedLocations[0] || 'Dighe'
  );
  const [currentBoard, setCurrentBoard] = useState<LeaderboardRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  const fetchBoard = async (loc: string) => {
    setLoading(true);
    setError(null);
    try {
      if (getIdToken) {
        const token = await getIdToken();
        const res = await fetch(
          `/api/leaderboard?cycleId=${encodeURIComponent(activeCycleId)}&location=${encodeURIComponent(loc)}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );
        if (res.ok) {
          const data = await res.json();
          setCurrentBoard(data.leaderboard);
          return;
        }
      }
      setCurrentBoard({
        location: loc,
        updatedAt: new Date().toISOString(),
        rows: [],
      });
    } catch (err: any) {
      console.error(`Error loading leaderboard for ${loc}:`, err);
      setError(err?.message || `Failed to load ${loc} leaderboard`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBoard(activeLocation);
  }, [activeLocation, activeCycleId]);

  const rows = currentBoard?.rows || [];
  const isPreSales = activeLocation.toLowerCase().includes('pre sales');

  const filteredRows = rows.filter((r) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      r.name.toLowerCase().includes(term) ||
      r.officialEmail.toLowerCase().includes(term) ||
      r.className.toLowerCase().includes(term)
    );
  });

  const sort = useSort(filteredRows, {
    rank: (x) => x.rank,
    name: (x) => x.name,
    calls: (x) => x.avgCalls ?? 0,
    talk: (x) => x.avgTalkSeconds ?? 0,
    quality: (x) => x.qualityScore,
    sales: (x) => x.sales,
    ach: (x) => x.achievementPct,
    cls: (x) => x.className,
    incentive: (x) => x.totalIncentive,
  });

  const podium = rows.filter((r) => r.rank <= 3).sort((a, b) => a.rank - b.rank).slice(0, 3);
  const tier = (value: string | number, t: number) => (
    <td>
      {value}
      <small>{t > 0 ? `Tier ${t}` : 'Below tier 1'}</small>
    </td>
  );

  return (
    <div className="stack">
      {/* The board is rewritten by every sync, so an old update time means the sync is not running */}
      {rows.length > 0 && <StaleBanner date={currentBoard?.updatedAt} label="Leaderboard last updated on" />}

      <div className="pagehead">
        <div>
          <h2 className="section-title">{cycleName ? `${cycleName} leaderboards` : 'Sales leaderboards'}</h2>
          <p>
            {currentBoard?.updatedAt
              ? `Updated ${new Date(currentBoard.updatedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST`
              : 'Not updated yet'}
          </p>
        </div>
        <div className="actions">
          {allowedLocations.length > 1 && (
            <div className="segments">
              {allowedLocations.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  aria-pressed={activeLocation === loc}
                  onClick={() => {
                    soundFx.playPop();
                    setActiveLocation(loc);
                  }}
                >
                  {loc}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              soundFx.playPop();
              fetchBoard(activeLocation);
            }}
            disabled={loading}
            className="btn"
            aria-label="Refresh leaderboard"
          >
            <RefreshCw className={`icon ${loading ? 'icon-spin' : ''}`} aria-hidden />
            <span className="btn-label">Refresh</span>
          </button>
        </div>
      </div>

      {podium.length > 0 && (
        <div className="hero">
          <ol className="podium">
            {podium.map((r) => (
              <li key={r.officialEmail}>
                <span className={`rank rank-${r.rank}`}>{r.rank}</span>
                <div>
                  <p className="podium-name">{r.name}</p>
                  <p className="podium-pay">
                    <AnimatedCounter value={r.totalIncentive} />
                  </p>
                  <p>
                    {isPreSales
                      ? `${r.avgCalls || 0} calls a day, ${Math.round(r.avgTalkSeconds || 0)}s a call, quality ${r.qualityScore != null ? `${round2(r.qualityScore)}%` : 'not audited'}`
                      : `${formatCurrencyINR(r.sales)}, ${formatNumberINR(r.achievementPct, 1)}% of target, ${r.className === 'NQ' ? 'no class yet' : `class ${r.className}`}`}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>{activeLocation} rankings</h3>
            <p>
              {filteredRows.length} {filteredRows.length === 1 ? 'caller' : 'callers'}, by total incentive
            </p>
          </div>
          <div className="actions">
            <input type="search" className="input" placeholder="Search callers" aria-label="Search callers" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
            <ExportCsvButton
              filename={csvName('leaderboard', activeLocation, csvStamp())}
              disabled={filteredRows.length === 0}
              getRows={() =>
                isPreSales
                  ? [
                      ['Rank', 'Caller', 'Official Email', 'Avg Calls / Day', 'Calls Tier', 'Avg Talk Time (sec)', 'Talk Tier', 'Quality Score %', 'Total Incentive'],
                      ...filteredRows.map((r) => [r.rank, r.name, r.officialEmail, r.avgCalls ?? 0, r.callsTier ?? 0, Math.round(r.avgTalkSeconds || 0), r.talkTier ?? 0, r.qualityScore ?? '', Math.round(r.totalIncentive)]),
                    ]
                  : [
                      ['Rank', 'Caller', 'Official Email', 'Revenue', 'Target %', 'Class', 'Total Incentive'],
                      ...filteredRows.map((r) => [r.rank, r.name, r.officialEmail, Math.round(r.sales), Number((r.achievementPct || 0).toFixed(1)), r.className, Math.round(r.totalIncentive)]),
                    ]
              }
            />
          </div>
        </div>

        {loading && !currentBoard ? (
          <div className="empty">Loading {activeLocation} rankings...</div>
        ) : error ? (
          <div className="empty">{error}</div>
        ) : filteredRows.length === 0 ? (
          <div className="empty">
            {searchTerm ? `No callers match "${searchTerm}" in ${activeLocation}` : `No rankings recorded for ${activeLocation} yet`}
          </div>
        ) : (
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={sort} k="rank">Rank</SortTh>
                  <SortTh sort={sort} k="name">Caller</SortTh>
                  {isPreSales ? (
                    <>
                      <SortTh sort={sort} k="calls">Calls a day</SortTh>
                      <SortTh sort={sort} k="talk">Talk time a call</SortTh>
                      <SortTh sort={sort} k="quality">Quality (gate 85%)</SortTh>
                    </>
                  ) : (
                    <>
                      <SortTh sort={sort} k="sales" right>Revenue</SortTh>
                      <SortTh sort={sort} k="ach" right>Of target</SortTh>
                      <SortTh sort={sort} k="cls">Class</SortTh>
                    </>
                  )}
                  <SortTh sort={sort} k="incentive" right>Total incentive</SortTh>
                </tr>
              </thead>
              <tbody>
                {sort.sorted.map((row: LeaderboardRow) => (
                  <tr key={row.officialEmail} onClick={() => (row.rank === 1 ? fireMilestoneBurst() : soundFx.playPop())}>
                    <td>
                      <span className={`rank rank-${row.rank}`}>{row.rank}</span>
                    </td>
                    <td>
                      {row.name}
                      <small>{row.officialEmail}</small>
                    </td>
                    {isPreSales ? (
                      <>
                        {tier(row.avgCalls || 0, row.callsTier ?? 0)}
                        {tier(`${Math.round(row.avgTalkSeconds || 0)}s`, row.talkTier ?? 0)}
                        <td className={row.qualityScore == null ? undefined : row.qualityScore >= 85 ? 'is-good-text' : 'is-missed-text'}>
                          {row.qualityScore == null ? 'Not audited' : `${round2(row.qualityScore)}%`}
                        </td>
                      </>
                    ) : (
                      <>
                        <td>{formatCurrencyINR(row.sales)}</td>
                        <td className={row.achievementPct >= 100 ? 'is-good-text' : undefined}>{formatNumberINR(row.achievementPct, 1)}%</td>
                        <td>
                          <span className={`tag ${row.className === 'NQ' ? '' : 'tag-good'}`}>{row.className === 'NQ' ? 'None yet' : row.className}</span>
                        </td>
                      </>
                    )}
                    <td>
                      <strong>
                        <AnimatedCounter value={row.totalIncentive} />
                      </strong>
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
