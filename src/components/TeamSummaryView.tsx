import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Coffee, Gauge, RefreshCw, Target, X } from 'lucide-react';
import { formatCurrencyINR, formatNumberINR } from '../shared/incentive';
import { BusinessOverviewSection } from './BusinessOverviewSection';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';
import { SortTh } from './SortTh';
import { DateRangeFilter, mtdRange } from './DateRangeFilter';
import { useSort } from '../utils/useSort';
import {
  BREAK_COLUMNS,
  BreakDay,
  BreakMetric,
  PRODUCTIVITY_RULES,
  ProductivityDay,
  TeamSummaryAgent,
  TeamSummaryResponse,
  TargetRow,
  breakAverages,
  hms,
  idleAcwPct,
  lowConnects,
  lowTalk,
  nameFromEmail,
  overLimit,
  prodStats,
} from '../shared/teamOps';

interface TeamSummaryViewProps {
  userRole: 'superAdmin' | 'manager' | 'tl';
  getIdToken: () => Promise<string>;
}

// Headers wrap ("Avg Unique Connects / Agent / Day" on two lines) so the tables fit without scrolling

const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const dayLabel = (d: number) => (d === 1 ? 'Full Day' : d === 0.5 ? 'Half Day' : String(d));
const fmt1 = (n: number | null) => (n === null || !Number.isFinite(n) ? '-' : formatNumberINR(n, 1));

// ------------------------------------------------------------------ calculations

const breakText = (key: BreakMetric, value: number | null) => (key === 'idleAcwPct' ? (value === null ? '-' : `${value.toFixed(2)}%`) : hms(value));

function useExclusions() {
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const toggle = (email: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      next.has(email) ? next.delete(email) : next.add(email);
      return next;
    });
  return { excluded, toggle, reset: () => setExcluded(new Set()) };
}

function ExcludedNote({ count, onReset }: { count: number; onReset: () => void }) {
  return (
    <p className="note">
      {count > 0 ? (
        <>
          {count} agent{count > 1 ? 's' : ''} left out of the averages.{' '}
          <button onClick={onReset} className="link">
            Include everyone again
          </button>
        </>
      ) : (
        'Open a team and untick an agent to see the averages without them.'
      )}
    </p>
  );
}

function DrillSummary({ items }: { items: Array<{ label: string; value: string; red?: boolean }> }) {
  return (
    <div className="row rule-below">
      {items.map((i) => (
        <div key={i.label} className="panel">
          <p className="note">{i.label}</p>
          <p className={i.red ? 'is-missed-text' : 'strong'}>{i.value}</p>
        </div>
      ))}
    </div>
  );
}

function breakCell(key: BreakMetric, value: number | null) {
  const text = key === 'idleAcwPct' ? (value === null ? '-' : `${value.toFixed(2)}%`) : hms(value);
  return <td className={overLimit(key, value) ? 'is-missed-text' : undefined}>{text}</td>;
}

type DateRange = { from: string; to: string; min: string; max: string; onChange: (from: string, to: string) => void };

// ------------------------------------------------------------------ page

export function TeamSummaryView({ userRole, getIdToken }: TeamSummaryViewProps) {
  const [data, setData] = useState<TeamSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/team-summary', { headers: { Authorization: `Bearer ${await getIdToken()}` } });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setData(json);
    } catch (err: any) {
      setError(err?.message || 'Could not load the team summary.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The newest day with data: the default end of the range
  const latest = useMemo(() => {
    if (!data) return '';
    let max = '';
    for (const d of data.productivity) if (d.date > max) max = d.date;
    for (const b of data.breaks) if (b.date > max) max = b.date;
    return max || data.cycle.startDate;
  }, [data]);

  useEffect(() => {
    if (data && !from) {
      // Month to date by default
      const [f, t] = mtdRange(data.cycle.startDate, latest);
      setFrom(f);
      setTo(t);
    }
  }, [data, latest, from]);

  const agentsByEmail = useMemo(() => new Map((data?.agents || []).map((a) => [a.officialEmail.toLowerCase(), a])), [data]);
  const inRange = (date: string) => (!from || date >= from) && (!to || date <= to);
  const productivity = useMemo(() => (data?.productivity || []).filter((d) => inRange(d.date)), [data, from, to]);
  const breaks = useMemo(() => (data?.breaks || []).filter((b) => inRange(b.date)), [data, from, to]);

  if (loading) {
    return <div className="panel empty">Loading the team summary...</div>;
  }
  if (error || !data) {
    return (
      <div className="panel center">
        <p className="is-missed-text space-below">{error}</p>
        <button onClick={load} className="btn btn-primary">
          Retry
        </button>
      </div>
    );
  }

  const presets: Array<[string, string, string]> = [
    ['Month to date', ...mtdRange(data.cycle.startDate, latest)],
    ['Cycle to date', data.cycle.startDate, latest],
    ['Last 7 days', addDays(latest, -6) < data.cycle.startDate ? data.cycle.startDate : addDays(latest, -6), latest],
    ['Latest day', latest, latest],
  ];

  const range: DateRange = {
    from,
    to,
    min: data.cycle.startDate,
    max: latest,
    onChange: (f, t) => {
      setFrom(f);
      setTo(t);
    },
  };

  return (
    <div className="stack">
      <div className="panel row between">
        <div>
          <h2>Overall Team Summary and Targets</h2>
          <p className="note">
            {userRole === 'tl' ? 'Your team' : 'All teams'} · {data.cycle.name} · Dialer, Breaks and Targets tabs of the sheet
          </p>
        </div>
        <div className="row">
          {presets.map(([label, f, t]) => (
            <button
              key={label}
              onClick={() => {
                setFrom(f);
                setTo(t);
              }}
              className={`btn ${
                from === f && to === t
                  ? 'btn-primary'
                  : ''
              }`}
            >
              {label}
            </button>
          ))}
          <input type="date" value={from} min={data.cycle.startDate} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="input" aria-label="From" />
          <span className="muted">to</span>
          <input type="date" value={to} min={from || undefined} max={data.cycle.endDate} onChange={(e) => setTo(e.target.value)} className="input" aria-label="To" />
          <button onClick={load} className="btn" title="Reload">
            <RefreshCw className="icon" />
          </button>
        </div>
      </div>

      <BusinessOverviewSection rows={data.businessOverview || []} />
      <ProductivitySection agents={data.agents} days={productivity} agentsByEmail={agentsByEmail} range={range} />
      <BreaksSection rows={breaks} agentsByEmail={agentsByEmail} hasData={data.breaks.length > 0} range={range} />
      <TargetsSection targets={data.targets} agents={data.agents} cycle={data.cycle} />
    </div>
  );
}

// ------------------------------------------------------------------ 1. Average Productivity

export function ProductivitySection({
  agents,
  days,
  agentsByEmail,
  range,
}: {
  agents: TeamSummaryAgent[];
  days: ProductivityDay[];
  agentsByEmail: Map<string, TeamSummaryAgent>;
  range: DateRange;
}) {
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const [drillAgent, setDrillAgent] = useState<string | null>(null);
  const { excluded, toggle, reset } = useExclusions();

  // A team is a TL's agents (Pre Sales has no Dialer data)
  const teams = useMemo(() => {
    const m = new Map<string, { tl: string; location: string; emails: Set<string> }>();
    for (const a of agents) {
      if (a.agentType === 'PRE_SALES') continue;
      const tl = (a.tlOfficialEmail || '').toLowerCase() || `no-tl:${a.location}`;
      if (!m.has(tl)) m.set(tl, { tl, location: a.location, emails: new Set() });
      m.get(tl)!.emails.add(a.officialEmail.toLowerCase());
    }
    return [...m.values()].sort((x, y) => x.location.localeCompare(y.location));
  }, [agents]);
  // Teams with Dialer days in the chosen range, with their numbers
  const activeDays = days.filter((d) => !excluded.has(d.agentEmail.toLowerCase()));
  const shown = teams
    .filter((t) => days.some((d) => t.emails.has(d.agentEmail.toLowerCase())))
    .map((t) => ({ ...t, s: prodStats(activeDays.filter((d) => t.emails.has(d.agentEmail.toLowerCase()))) }));

  const overall = prodStats(activeDays);
  const drillDays = drillAgent ? days.filter((d) => d.agentEmail.toLowerCase() === drillAgent).sort((a, b) => b.date.localeCompare(a.date)) : [];
  const drillStats = prodStats(drillDays);
  const teamName = (t: { tl: string; location: string }) => `${t.location} · ${t.tl.startsWith('no-tl:') ? 'No TL' : nameFromEmail(t.tl)}`;
  const teamSort = useSort(shown, {
    team: (t) => teamName(t),
    agents: (t) => t.s.agents,
    agentDays: (t) => t.s.agentDays,
    connects: (t) => t.s.avgConnects,
    talk: (t) => t.s.avgTalk,
    lowC: (t) => t.s.daysLowConnects,
    lowT: (t) => t.s.daysLowTalk,
  });
  const drillSort = useSort(drillDays, { date: (d) => d.date, day: (d) => d.day, connects: (d) => d.connects, talk: (d) => d.talkSeconds });

  return (
    <section className="panel">
      <SectionHeader
        icon={<Gauge className="icon" />}
        title="Average Productivity"
        note={`Per agent per worked day, from the Dialer tab. Red: below ${PRODUCTIVITY_RULES.minUniqueConnectsPerDay} unique connects or below ${hms(PRODUCTIVITY_RULES.minTalkSecondsPerDay)} talk time (half for a half day).`}
        action={
          <div className="row end">
            <DateRangeFilter {...range} />
            <ExportCsvButton
            filename={csvName('productivity', csvStamp())}
            disabled={shown.length === 0}
            title="One row per agent for the range shown (agents left out of the averages are marked)"
            getRows={() => [
              ['Location', 'Team Leader', 'Agent', 'Official Email', 'Included In Averages', 'Days Worked', 'Avg Unique Connects / Day', 'Avg Talk Time / Day', 'Days Below Connects', 'Days Below Talk Time'],
              ...shown.flatMap((t) =>
                [...t.emails]
                  .filter((e) => days.some((d) => d.agentEmail.toLowerCase() === e))
                  .map((e) => {
                    const s = prodStats(days.filter((d) => d.agentEmail.toLowerCase() === e));
                    return [t.location, t.tl.startsWith('no-tl:') ? 'No TL' : nameFromEmail(t.tl), agentsByEmail.get(e)?.name || e, e, excluded.has(e) ? 'No' : 'Yes', s.agentDays, s.avgConnects === null ? '' : Number(s.avgConnects.toFixed(1)), s.avgTalk === null ? '' : hms(s.avgTalk), s.daysLowConnects, s.daysLowTalk];
                  })
              ),
            ]}
            />
          </div>
        }
      />
      <ExcludedNote count={excluded.size} onReset={reset} />
      <div className="sheet-scroll">
        <table className="sheet">
          <thead>
            <tr>
              <SortTh sort={teamSort} k="team">Team</SortTh>
              <SortTh sort={teamSort} k="agents" right>Agents</SortTh>
              <SortTh sort={teamSort} k="agentDays" right>Agent-days</SortTh>
              <SortTh sort={teamSort} k="connects" right>Avg Unique Connects / Agent / Day</SortTh>
              <SortTh sort={teamSort} k="talk" right>Avg Talk Time / Agent / Day</SortTh>
              <SortTh sort={teamSort} k="lowC" right>Days Below Connects</SortTh>
              <SortTh sort={teamSort} k="lowT" right>Days Below Talk Time</SortTh>
            </tr>
          </thead>
          <tbody>
            {teamSort.sorted.map((t) => {
              const s = t.s;
              const open = openTeam === t.tl;
              return (
                <React.Fragment key={t.tl}>
                  <tr className="is-link" onClick={() => setOpenTeam(open ? null : t.tl)}>
                    <td className="strong">
                      <span className="row">
                        {open ? <ChevronDown className="icon" /> : <ChevronRight className="icon" />}
                        {t.location} · {t.tl.startsWith('no-tl:') ? 'No TL' : nameFromEmail(t.tl)}
                      </span>
                    </td>
                    <td>{s.agents}</td>
                    <td>{fmt1(s.agentDays)}</td>
                    <td className={lowConnects(s.avgConnects) ? 'is-missed-text' : undefined}>{fmt1(s.avgConnects)}</td>
                    <td className={lowTalk(s.avgTalk) ? 'is-missed-text' : undefined}>{hms(s.avgTalk)}</td>
                    <td>{s.daysLowConnects}</td>
                    <td>{s.daysLowTalk}</td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={7}>
                        <AgentProductivityTable
                          emails={[...t.emails]}
                          days={days}
                          agentsByEmail={agentsByEmail}
                          excluded={excluded}
                          onToggle={toggle}
                          onOpen={(email) => setDrillAgent(email)}
                        />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {shown.length > 1 && (
              <tr className="is-total">
                <td>All teams</td>
                <td>{overall.agents}</td>
                <td>{fmt1(overall.agentDays)}</td>
                <td className={lowConnects(overall.avgConnects) ? 'is-missed-text' : undefined}>{fmt1(overall.avgConnects)}</td>
                <td className={lowTalk(overall.avgTalk) ? 'is-missed-text' : undefined}>{hms(overall.avgTalk)}</td>
                <td>{overall.daysLowConnects}</td>
                <td>{overall.daysLowTalk}</td>
              </tr>
            )}
            {shown.length === 0 && <EmptyRow cols={7} text="No Dialer data for this range." />}
          </tbody>
        </table>
      </div>

      {drillAgent && (
        <DrillDown title={agentsByEmail.get(drillAgent)?.name || drillAgent} subtitle="Daily Dialer data" onClose={() => setDrillAgent(null)}>
          <DrillSummary
            items={[
              { label: 'Days worked', value: fmt1(drillStats.agentDays) },
              { label: 'Avg Unique Connects / Day', value: fmt1(drillStats.avgConnects), red: lowConnects(drillStats.avgConnects) },
              { label: 'Avg Talk Time / Day', value: hms(drillStats.avgTalk), red: lowTalk(drillStats.avgTalk) },
              { label: 'Days Below Connects', value: String(drillStats.daysLowConnects) },
              { label: 'Days Below Talk Time', value: String(drillStats.daysLowTalk) },
            ]}
          />
          <div className="row end">
            <ExportCsvButton
              filename={csvName('dialer_days', agentsByEmail.get(drillAgent)?.name || drillAgent, csvStamp())}
              disabled={drillDays.length === 0}
              getRows={() => [['Date', 'Day Type', 'Unique Connects', 'Talk Time'], ...drillDays.map((d) => [d.date, dayLabel(d.day), d.connects, hms(d.talkSeconds)])]}
            />
          </div>
          <table className="sheet">
            <thead>
              <tr>
                <SortTh sort={drillSort} k="date">Date</SortTh>
                <SortTh sort={drillSort} k="day">Day Type</SortTh>
                <SortTh sort={drillSort} k="connects" right>Unique Connects</SortTh>
                <SortTh sort={drillSort} k="talk" right>Talk Time</SortTh>
              </tr>
            </thead>
            <tbody>
              {drillSort.sorted.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{dayLabel(d.day)}</td>
                  <td className={lowConnects(d.connects, d.day) ? 'is-missed-text' : undefined}>{d.connects}</td>
                  <td className={lowTalk(d.talkSeconds, d.day) ? 'is-missed-text' : undefined}>{hms(d.talkSeconds)}</td>
                </tr>
              ))}
              {drillDays.length === 0 && <EmptyRow cols={4} text="No Dialer days in this range." />}
            </tbody>
          </table>
        </DrillDown>
      )}
    </section>
  );
}

function AgentProductivityTable({
  emails,
  days,
  agentsByEmail,
  excluded,
  onToggle,
  onOpen,
}: {
  emails: string[];
  days: ProductivityDay[];
  agentsByEmail: Map<string, TeamSummaryAgent>;
  excluded: Set<string>;
  onToggle: (email: string) => void;
  onOpen: (email: string) => void;
}) {
  const rows = emails
    .map((e) => ({ email: e, name: agentsByEmail.get(e)?.name || e, s: prodStats(days.filter((d) => d.agentEmail.toLowerCase() === e)) }))
    .sort((a, b) => (a.s.avgConnects ?? Infinity) - (b.s.avgConnects ?? Infinity));
  const sort = useSort(rows, {
    name: (r) => r.name,
    days: (r) => r.s.agentDays,
    connects: (r) => r.s.avgConnects,
    talk: (r) => r.s.avgTalk,
    lowC: (r) => r.s.daysLowConnects,
    lowT: (r) => r.s.daysLowTalk,
  });
  return (
    <table className="sheet">
      <thead>
        <tr>
          <th title="Untick to leave an agent out of the averages">Include</th>
          <SortTh sort={sort} k="name">Agent (click for daily data)</SortTh>
          <SortTh sort={sort} k="days" right>Days</SortTh>
          <SortTh sort={sort} k="connects" right>Avg Unique Connects / Day</SortTh>
          <SortTh sort={sort} k="talk" right>Avg Talk Time / Day</SortTh>
          <SortTh sort={sort} k="lowC" right>Days Below Connects</SortTh>
          <SortTh sort={sort} k="lowT" right>Days Below Talk Time</SortTh>
        </tr>
      </thead>
      <tbody>
        {sort.sorted.map(({ email, name, s }) => (
          <tr key={email} className={`is-link ${excluded.has(email) ? 'faded' : ''}`} onClick={() => onOpen(email)}>
            <td onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={!excluded.has(email)} onChange={() => onToggle(email)} aria-label={`Include ${name} in the averages`} />
            </td>
            <td className="strong">{name}</td>
            <td>{fmt1(s.agentDays)}</td>
            <td className={lowConnects(s.avgConnects) ? 'is-missed-text' : undefined}>{fmt1(s.avgConnects)}</td>
            <td className={lowTalk(s.avgTalk) ? 'is-missed-text' : undefined}>{hms(s.avgTalk)}</td>
            <td>{s.daysLowConnects}</td>
            <td>{s.daysLowTalk}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BreaksAgentTable({
  locRows,
  agentsByEmail,
  excluded,
  onToggle,
  onOpen,
}: {
  locRows: BreakDay[];
  agentsByEmail: Map<string, TeamSummaryAgent>;
  excluded: Set<string>;
  onToggle: (email: string) => void;
  onOpen: (email: string) => void;
}) {
  const data = [...new Set(locRows.map((r) => r.agentEmail.toLowerCase()))]
    .map((email) => ({ email, name: agentsByEmail.get(email)?.name || email, avg: breakAverages(locRows.filter((r) => r.agentEmail.toLowerCase() === email)) }))
    .sort((x, y) => y.avg.daysOver - x.avg.daysOver);
  const sort = useSort(data, {
    name: (x) => x.name,
    days: (x) => x.avg.days,
    ...Object.fromEntries(BREAK_COLUMNS.map((c) => [c.key, (x: (typeof data)[number]) => x.avg[c.key]])),
    daysOver: (x) => x.avg.daysOver,
  });
  return (
    <table className="sheet">
      <thead>
        <tr>
          <th title="Untick to leave an agent out of the averages">Include</th>
          <SortTh sort={sort} k="name">Agent (click for daily data)</SortTh>
          <SortTh sort={sort} k="days" right>Days</SortTh>
          {BREAK_COLUMNS.map((c) => (
            <SortTh key={c.key} sort={sort} k={c.key} right>
              {c.label}
            </SortTh>
          ))}
          <SortTh sort={sort} k="daysOver" right>Days Over a Limit</SortTh>
        </tr>
      </thead>
      <tbody>
        {sort.sorted.map(({ email, name, avg }) => (
          <tr key={email} className={`is-link ${excluded.has(email) ? 'faded' : ''}`} onClick={() => onOpen(email)}>
            <td onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={!excluded.has(email)} onChange={() => onToggle(email)} aria-label={`Include ${name} in the averages`} />
            </td>
            <td className="strong">{name}</td>
            <td>{avg.days}</td>
            {BREAK_COLUMNS.map((c) => (
              <React.Fragment key={c.key}>{breakCell(c.key, avg[c.key])}</React.Fragment>
            ))}
            <td className={avg.daysOver > 0 ? 'is-missed-text' : ''}>{avg.daysOver}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ------------------------------------------------------------------ 2. Breaks

export function BreaksSection({
  rows,
  agentsByEmail,
  hasData,
  range,
}: {
  rows: BreakDay[];
  agentsByEmail: Map<string, TeamSummaryAgent>;
  hasData: boolean;
  range: DateRange;
}) {
  const [openLoc, setOpenLoc] = useState<string | null>(null);
  const [drillAgent, setDrillAgent] = useState<string | null>(null);
  const { excluded, toggle, reset } = useExclusions();

  const locationOf = (email: string) => agentsByEmail.get(email.toLowerCase())?.location || 'Unknown';
  const locations = useMemo(() => [...new Set(rows.map((r) => locationOf(r.agentEmail)))].sort(), [rows, agentsByEmail]);
  const activeRows = rows.filter((r) => !excluded.has(r.agentEmail.toLowerCase()));
  const drillRows = drillAgent ? rows.filter((r) => r.agentEmail.toLowerCase() === drillAgent).sort((a, b) => b.date.localeCompare(a.date)) : [];
  const locData = locations.map((loc) => {
    const locRows = rows.filter((r) => locationOf(r.agentEmail) === loc);
    return { loc, locRows, a: breakAverages(locRows.filter((r) => !excluded.has(r.agentEmail.toLowerCase()))) };
  });
  const locSort = useSort(locData, {
    loc: (x) => x.loc,
    agents: (x) => x.a.agents,
    days: (x) => x.a.days,
    ...Object.fromEntries(BREAK_COLUMNS.map((c) => [c.key, (x: (typeof locData)[number]) => x.a[c.key]])),
    daysOver: (x) => x.a.daysOver,
  });
  const drillSort = useSort(drillRows, {
    date: (r) => r.date,
    day: (r) => r.dayType,
    ...Object.fromEntries(BREAK_COLUMNS.map((c) => [c.key, (r: BreakDay) => (c.key === 'idleAcwPct' ? idleAcwPct(r.idleAcw, r.staffed) : (r as any)[c.key])])),
  });
  const limitNote = BREAK_COLUMNS.filter((c) => c.limitSec !== undefined || c.limitPct !== undefined)
    .map((c) => `${c.label} ${c.limitSec !== undefined ? hms(c.limitSec) : `${c.limitPct!.toFixed(2)}%`}`)
    .join(' · ');

  const header = (
    <tr>
      <SortTh sort={locSort} k="loc">Location</SortTh>
      <SortTh sort={locSort} k="agents" right>Agents</SortTh>
      <SortTh sort={locSort} k="days" right>Agent-days</SortTh>
      {BREAK_COLUMNS.map((c) => (
        <SortTh key={c.key} sort={locSort} k={c.key} right>
          {c.label}
        </SortTh>
      ))}
      <SortTh sort={locSort} k="daysOver" right>Days Over a Limit</SortTh>
    </tr>
  );

  return (
    <section className="panel">
      <SectionHeader
        icon={<Coffee className="icon" />}
        title="Breaks"
        note={`Per agent per day (hh:mm:ss), from the Breaks tab. Red above the daily limit: ${limitNote}.`}
        action={
          hasData ? (
            <div className="row end">
              <DateRangeFilter {...range} />
              <ExportCsvButton
              filename={csvName('breaks', csvStamp())}
              disabled={rows.length === 0}
              title="One row per agent for the range shown (agents left out of the averages are marked)"
              getRows={() => {
                const emails = [...new Set(rows.map((r) => r.agentEmail.toLowerCase()))];
                return [
                  ['Location', 'Agent', 'Official Email', 'Included In Averages', 'Days', ...BREAK_COLUMNS.map((c) => 'Avg ' + c.label), 'Days Over a Limit'],
                  ...emails
                    .sort((a, b) => locationOf(a).localeCompare(locationOf(b)) || a.localeCompare(b))
                    .map((e) => {
                      const a = breakAverages(rows.filter((r) => r.agentEmail.toLowerCase() === e));
                      return [locationOf(e), agentsByEmail.get(e)?.name || e, e, excluded.has(e) ? 'No' : 'Yes', a.days, ...BREAK_COLUMNS.map((c) => breakText(c.key, a[c.key])), a.daysOver];
                    }),
                ];
              }}
              />
            </div>
          ) : undefined
        }
      />
      {!hasData ? (
        <p className="note">
          No Breaks data yet. It arrives with the next sync after the updated Apps Script is pasted into the sheet.
        </p>
      ) : (
        <>
        <ExcludedNote count={excluded.size} onReset={reset} />
        <div className="sheet-scroll">
          <table className="sheet">
            <thead>{header}</thead>
            <tbody>
              {locSort.sorted.map(({ loc, locRows, a }) => {
                const open = openLoc === loc;
                return (
                  <React.Fragment key={loc}>
                    <tr className="is-link" onClick={() => setOpenLoc(open ? null : loc)}>
                      <td className="strong">
                        <span className="row">
                          {open ? <ChevronDown className="icon" /> : <ChevronRight className="icon" />}
                          {loc}
                        </span>
                      </td>
                      <td>{a.agents}</td>
                      <td>{a.days}</td>
                      {BREAK_COLUMNS.map((c) => (
                        <React.Fragment key={c.key}>{breakCell(c.key, a[c.key])}</React.Fragment>
                      ))}
                      <td>{a.daysOver}</td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={BREAK_COLUMNS.length + 5}>
                          <BreaksAgentTable
                            locRows={locRows}
                            agentsByEmail={agentsByEmail}
                            excluded={excluded}
                            onToggle={toggle}
                            onOpen={(email) => setDrillAgent(email)}
                          />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {locations.length > 1 &&
                (() => {
                  const a = breakAverages(activeRows);
                  return (
                    <tr className="is-total">
                      <td>All locations</td>
                      <td>{a.agents}</td>
                      <td>{a.days}</td>
                      {BREAK_COLUMNS.map((c) => (
                        <React.Fragment key={c.key}>{breakCell(c.key, a[c.key])}</React.Fragment>
                      ))}
                      <td>{a.daysOver}</td>
                    </tr>
                  );
                })()}
              {locations.length === 0 && <EmptyRow cols={BREAK_COLUMNS.length + 4} text="No Breaks data for this range." />}
            </tbody>
          </table>
        </div>
        </>
      )}

      {drillAgent && (
        <DrillDown title={agentsByEmail.get(drillAgent)?.name || drillAgent} subtitle="Daily Breaks data" onClose={() => setDrillAgent(null)}>
          <DrillSummary
            items={(() => {
              const a = breakAverages(drillRows);
              return [
                { label: 'Days', value: String(a.days) },
                ...BREAK_COLUMNS.map((c) => ({ label: `Avg ${c.label}`, value: breakText(c.key, a[c.key]), red: overLimit(c.key, a[c.key]) })),
                { label: 'Days Over a Limit', value: String(a.daysOver) },
              ];
            })()}
          />
          <div className="row end">
            <ExportCsvButton
              filename={csvName('breaks_days', agentsByEmail.get(drillAgent)?.name || drillAgent, csvStamp())}
              disabled={drillRows.length === 0}
              getRows={() => [
                ['Date', 'Day Type', ...BREAK_COLUMNS.map((c) => c.label)],
                ...drillRows.map((r) => [r.date, dayLabel(r.dayType), ...BREAK_COLUMNS.map((c) => breakText(c.key, c.key === 'idleAcwPct' ? idleAcwPct(r.idleAcw, r.staffed) : (r as any)[c.key]))]),
              ]}
            />
          </div>
          <table className="sheet">
            <thead>
              <tr>
                <SortTh sort={drillSort} k="date">Date</SortTh>
                <SortTh sort={drillSort} k="day">Day Type</SortTh>
                {BREAK_COLUMNS.map((c) => (
                  <SortTh key={c.key} sort={drillSort} k={c.key} right>
                    {c.label}
                  </SortTh>
                ))}
              </tr>
            </thead>
            <tbody>
              {drillSort.sorted.map((r) => (
                <tr key={r.date}>
                  <td>{r.date}</td>
                  <td>{dayLabel(r.dayType)}</td>
                  {BREAK_COLUMNS.map((c) => (
                    <React.Fragment key={c.key}>
                      {breakCell(c.key, c.key === 'idleAcwPct' ? idleAcwPct(r.idleAcw, r.staffed) : (r as any)[c.key])}
                    </React.Fragment>
                  ))}
                </tr>
              ))}
              {drillRows.length === 0 && <EmptyRow cols={BREAK_COLUMNS.length + 2} text="No Breaks days in this range." />}
            </tbody>
          </table>
        </DrillDown>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ 3. Period Targets and Achievement

export function TargetsSection({
  targets,
  agents,
  cycle,
}: {
  targets: TargetRow[];
  agents: TeamSummaryAgent[];
  cycle: TeamSummaryResponse['cycle'];
}) {
  const today = istToday();
  const totalDays = Math.round((Date.parse(cycle.endDate) - Date.parse(cycle.startDate)) / 86400000) + 1;
  const elapsed = Math.min(totalDays, Math.max(0, Math.round((Date.parse(today) - Date.parse(cycle.startDate)) / 86400000) + 1));
  const daysLeft = Math.max(0, totalDays - elapsed);
  const expectedPct = (elapsed / totalDays) * 100;

  // A TL's team location, from the agents who report to them; anyone else is an overall target
  const teamOf = (email: string) => {
    const locs = [...new Set(agents.filter((a) => (a.tlOfficialEmail || '').toLowerCase() === email.toLowerCase()).map((a) => a.location))];
    return locs.length ? locs.join(', ') : 'All teams';
  };

  return (
    <section className="panel">
      <SectionHeader
        icon={<Target className="icon" />}
        title="Period Targets and Achievement"
        note={`${cycle.name}: ${cycle.startDate} to ${cycle.endDate}. Day ${elapsed} of ${totalDays}, ${daysLeft} day(s) left; on pace means at least ${expectedPct.toFixed(1)}% achieved. From the Targets tab.`}
        action={
          <ExportCsvButton
            filename={csvName('targets', cycle.name, csvStamp())}
            disabled={targets.length === 0}
            getRows={() => [
              ['Manager / TL', 'Email', 'Team', 'Sales', 'Target', 'Achieved %', 'Remaining', 'Needed Per Day', 'Pace'],
              ...targets.map((t) => {
                const pct = t.target > 0 ? (t.sales / t.target) * 100 : 0;
                const remaining = Math.max(0, t.target - t.sales);
                return [nameFromEmail(t.managerEmail), t.managerEmail, teamOf(t.managerEmail), Math.round(t.sales), Math.round(t.target), Number(pct.toFixed(1)), Math.round(remaining), daysLeft > 0 ? Math.round(remaining / daysLeft) : '', pct >= expectedPct ? 'On pace' : 'Behind pace'];
              }),
            ]}
          />
        }
      />
      {targets.length === 0 ? (
        <p className="note">No target found for you in the Targets tab yet.</p>
      ) : (
        <div className="cols-3">
          {targets.map((t) => {
            const pct = t.target > 0 ? (t.sales / t.target) * 100 : 0;
            const remaining = Math.max(0, t.target - t.sales);
            const onPace = pct >= expectedPct;
            return (
              <div key={t.managerEmail} className="well">
                <div className="row between top">
                  <div>
                    <p className="strong">{nameFromEmail(t.managerEmail)}</p>
                    <p className="note">{teamOf(t.managerEmail)}</p>
                  </div>
                  <span className={`tag ${onPace ? 'tag-good' : 'tag-bad'}`}>
                    {onPace ? 'On pace' : 'Behind pace'}
                  </span>
                </div>
                <p className={`figure space-above ${onPace ? '' : 'is-missed-text'}`}>{pct.toFixed(1)}%</p>
                <div className={`pace ${onPace ? '' : 'is-behind'}`} title={`Expected by today: ${expectedPct.toFixed(1)}%`}>
                  <div style={{ width: `${Math.min(100, pct)}%` }} />
                  <span style={{ left: `${Math.min(100, expectedPct)}%` }} />
                </div>
                <dl className="rows">
                  <div><dt>Sales</dt><dd>{formatCurrencyINR(t.sales)}</dd></div>
                  <div><dt>Target</dt><dd>{formatCurrencyINR(t.target)}</dd></div>
                  <div><dt>Remaining</dt><dd>{formatCurrencyINR(remaining)}</dd></div>
                  <div><dt>Needed per day</dt><dd>{daysLeft > 0 ? formatCurrencyINR(remaining / daysLeft) : '-'}</dd></div>
                </dl>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ shared bits

function SectionHeader({ icon, title, note, action }: { icon: React.ReactNode; title: string; note: string; action?: React.ReactNode }) {
  return (
    <div className="panel-head">
      <div>
        <h3 className="row">
          {icon}
          {title}
        </h3>
        <p className="note">{note}</p>
      </div>
      {action}
    </div>
  );
}

function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className="muted">
        {text}
      </td>
    </tr>
  );
}

function DrillDown({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="dialog stack-tight"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`${title}: ${subtitle}`}
      >
        <div className="row between rule-below">
          <div>
            <p className="strong">{title}</p>
            <p className="note">{subtitle}</p>
          </div>
          <button onClick={onClose} className="btn btn-icon" aria-label="Close">
            <X className="icon" />
          </button>
        </div>
        <div className="sheet-scroll stack-tight">{children}</div>
      </div>
    </div>
  );
}
