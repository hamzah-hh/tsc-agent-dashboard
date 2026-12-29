import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileUp, GraduationCap, Users } from 'lucide-react';
import {
  PktDrillRow,
  PktSummaryDTO,
  PKT_STATUS_LABEL,
  PKT_TEMPLATE_CSV,
  SUBMIT_REASON_LABEL,
  checkPktMeta,
  parsePktCsv,
} from '../shared/trainings';
import { RosterApiError, rosterApi } from '../utils/rosterApi';
import { toCsv } from '../utils/csv';
import { CARD } from './MetricTile';

interface TrainingsStaffProps {
  getIdToken: () => Promise<string>;
  userRole: 'superAdmin' | 'manager' | 'tl' | 'trainer';
}

const fmtDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '');
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const TYPES: Array<{ id: 'HO' | 'STORE' | 'PRE_SALES'; label: string }> = [
  { id: 'HO', label: 'HO callers' },
  { id: 'STORE', label: 'Store callers' },
  { id: 'PRE_SALES', label: 'Pre Sales' },
];
const TYPE_NAME: Record<string, string> = { HO: 'HO', STORE: 'Store', PRE_SALES: 'Pre Sales' };

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Trainers: upload PKTs and see results. Managers: results for everyone. TLs: results for their team. */
export function TrainingsStaff({ getIdToken, userRole }: TrainingsStaffProps) {
  const [items, setItems] = useState<PktSummaryDTO[] | null>(null);
  const [trainer, setTrainer] = useState(false);
  const [locations, setLocations] = useState<string[]>([]);
  const [agents, setAgents] = useState<PickAgent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const out = await rosterApi<{ items: PktSummaryDTO[]; trainer: boolean; locations: string[]; agents: PickAgent[] }>(getIdToken, 'GET', '/api/trainings/pkts');
      setItems(out.items);
      setTrainer(out.trainer);
      setLocations(out.locations || []);
      setAgents(out.agents || []);
      setError(null);
    } catch (err: any) {
      setError(err instanceof RosterApiError ? err.message : 'Could not load the trainings.');
    }
  }, [getIdToken]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="stack">
      <div className={CARD}>
        <h2 className="row">
          <GraduationCap className="icon" /> Trainings
        </h2>
        <p className="note">
          {trainer ? 'Upload product knowledge tests (PKTs) and follow how each agent did.' : userRole === 'tl' ? 'How the agents of your team did in each PKT.' : 'How each agent did in each PKT.'}
        </p>
      </div>
      {error && <div className="notice notice-block notice-danger">{error}</div>}
      {trainer && <UploadPkt getIdToken={getIdToken} locations={locations} agents={agents} onUploaded={load} />}
      {items && <PktList items={items} openId={openId} onOpen={setOpenId} trainer={trainer} agents={agents} getIdToken={getIdToken} onChanged={load} />}
      {openId !== null && <Drilldown key={openId} pktId={openId} getIdToken={getIdToken} />}
      {userRole === 'superAdmin' && <TrainerList getIdToken={getIdToken} />}
    </div>
  );
}

// ------------------------------------------------------------------ choosing agents

interface PickAgent {
  email: string;
  name: string;
  agentType: string;
  location: string;
}

/** A searchable list of agents with tick boxes (selected agents get the PKT whatever their group). */
function AgentPicker({ agents, selected, onChange }: { agents: PickAgent[]; selected: string[]; onChange: (s: string[]) => void }) {
  const [q, setQ] = useState('');
  const shown = agents.filter((a) => !q.trim() || `${a.name} ${a.email} ${a.location} ${TYPE_NAME[a.agentType] || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (e: string, on: boolean) => onChange(on ? [...selected, e] : selected.filter((x) => x !== e));
  return (
    <div>
      <div className="row rule-below">
        <input className="input input-wide" placeholder="Search by name, email, location or type" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search agents" />
        <span className="strong">{selected.length} selected</span>
        {shown.length > 0 && <button type="button" className="link" onClick={() => onChange([...new Set([...selected, ...shown.map((a) => a.email)])])}>Select all shown</button>}
        {selected.length > 0 && <button type="button" className="link" onClick={() => onChange([])}>Clear</button>}
      </div>
      <div className="cols-2 scroll-y">
        {shown.length === 0 && <p className="note">No agent matches.</p>}
        {shown.map((a) => (
          <label key={a.email} className="row">
            <input type="checkbox" checked={selected.includes(a.email)} onChange={(e) => toggle(a.email, e.target.checked)} />
            <span className="strong">{a.name}</span>
            <span className="muted">{TYPE_NAME[a.agentType] || a.agentType} · {a.location}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ section 1: upload

function UploadPkt({ getIdToken, locations, agents, onUploaded }: { getIdToken: () => Promise<string>; locations: string[]; agents: PickAgent[]; onUploaded: () => void }) {
  const today = todayIst();
  const [topic, setTopic] = useState('');
  const [pktDate, setPktDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [duration, setDuration] = useState('15');
  const [types, setTypes] = useState<Array<'HO' | 'STORE' | 'PRE_SALES'>>(['HO', 'STORE', 'PRE_SALES']);
  const [locs, setLocs] = useState<string[]>([]);
  const [mode, setMode] = useState<'groups' | 'agents'>('groups');
  const [picked, setPicked] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<string[] | null>(null);
  const [unsure, setUnsure] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(true);

  const parsed = useMemo(() => (csv ? parsePktCsv(csv) : null), [csv]);
  const meta = {
    topic,
    pktDate,
    dueDate,
    durationMin: Number(duration),
    audience: mode === 'groups' ? { types, locations: locs, agents: [] } : { types: [], locations: [], agents: picked },
  };
  const metaErrors = checkPktMeta(meta, today);

  const pick = async (f: File | undefined) => {
    setServerErrors(null);
    setDone(null);
    if (!f) return;
    setUnsure(false);
    setFileName(f.name);
    if (!/\.csv$/i.test(f.name)) {
      setCsv('');
      setServerErrors([`"${f.name}" is not a CSV file. In Excel use File > Save As > "CSV UTF-8 (Comma delimited)"; in Google Sheets use File > Download > Comma-separated values (.csv). Then choose that file.`]);
      return;
    }
    setCsv(await f.text());
  };

  const upload = async () => {
    setBusy(true);
    setServerErrors(null);
    try {
      const out = await rosterApi<{ pkt: { id: number; topic: string; questionCount: number; passingMarks: number }; mcq: number; paragraph: number; already?: boolean }>(getIdToken, 'POST', '/api/trainings/pkts', { ...meta, csv });
      setDone(`${out.already ? 'This PKT was already uploaded, so it was not added again. ' : ''}PKT ${out.pkt.id} "${out.pkt.topic}" is live: ${out.pkt.questionCount} question${out.pkt.questionCount === 1 ? '' : 's'} (${out.mcq} MCQ, ${out.paragraph} paragraph), ${out.pkt.passingMarks} needed to pass. The agents are reminded every 6 hours until they complete it.`);
      setCsv('');
      setFileName('');
      setTopic('');
      setPicked([]);
      onUploaded();
    } catch (err: any) {
      const body = err?.body || {};
      // No answer, or a server error: the PKT may or may not have been saved. Uploading it again never adds it twice
      setUnsure(!(err instanceof RosterApiError) || err.status >= 500);
      setServerErrors(Array.isArray(body.errors) && body.errors.length ? body.errors : [err instanceof RosterApiError ? err.message : 'The server could not be reached.']);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={CARD}>
      <h3 className="row"><FileUp className="icon" /> 1. Upload a PKT</h3>

      <div className="well space-above">
        <div className="row between">
          <p className="strong">How to make the file (3 steps)</p>
          <button className="link" onClick={() => setShowGuide((v) => !v)}>{showGuide ? 'Hide' : 'Show'}</button>
        </div>
        {showGuide && (
          <div className="stack-tight space-above">
            <ol className="stack-tight bullets">
              <li>
                <button className="link" onClick={() => download('PKT_template.csv', PKT_TEMPLATE_CSV)}>Download the template</button> and open it in Excel or Google Sheets. Keep the first row (the column names) exactly as it is.
              </li>
              <li>Write <strong>one question per row</strong>, using the rules below. Delete the example rows.</li>
              <li>
                Save it as <strong>CSV</strong>: Excel: File &gt; Save As &gt; "CSV UTF-8 (Comma delimited)". Google Sheets: File &gt; Download &gt; "Comma-separated values (.csv)". Then choose the file below.
              </li>
            </ol>
            <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr><th>Column</th><th>What to write</th><th>Example</th></tr>
              </thead>
              <tbody>
                {[
                  ['Question_Number', 'The question number: 1, 2, 3...', '1'],
                  ['Question', 'The question', 'What is the trial period?'],
                  ['Question_Type', 'MCQ or Paragraph', 'MCQ'],
                  ['MCQ_O1 to MCQ_O4', 'MCQ only: the 4 options. Leave empty for Paragraph.', '30 nights'],
                  ['MCQ_Ans', 'MCQ only: the right option number (1, 2, 3 or 4), or its exact text', '3'],
                  ['PG_ANS_Keywords', 'Paragraph only: the words the answer must contain, separated by commas. All must be there for the mark.', 'grid, pressure, support'],
                  ['Passing_Marks', 'Marks needed to pass (1 mark per question). Write it once, on the first row.', '7'],
                ].map(([c, w, e]) => (
                  <tr key={c}>
                    <td className="strong">{c}</td>
                    <td>{w}</td>
                    <td className="muted">{e}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <p className="note">Commas inside a question are fine: Excel and Sheets handle them when they save the CSV. If something is wrong, the page lists every problem with its row number before anything is saved.</p>
          </div>
        )}
      </div>

      <div className="cols-4 space-above">
        <div>
          <label className="field-label" htmlFor="pkt-topic">PKT topic</label>
          <input id="pkt-topic" className="input input-wide" value={topic} maxLength={120} placeholder="e.g. SmartGRID mattress range" onChange={(e) => setTopic(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="pkt-date">PKT date (opens)</label>
          <input id="pkt-date" type="date" className="input input-wide" value={pktDate} onChange={(e) => setPktDate(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="pkt-due">Due date (last day)</label>
          <input id="pkt-due" type="date" className="input input-wide" value={dueDate} min={pktDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="pkt-duration">Duration (minutes)</label>
          <input id="pkt-duration" type="number" min={1} max={240} className="input input-wide" value={duration} onChange={(e) => setDuration(e.target.value)} />
        </div>
        <div className="full">
          <span className="field-label">Who takes it</span>
          <div className="row space-below">
            <label className="row"><input type="radio" name="pkt-who" checked={mode === 'groups'} onChange={() => setMode('groups')} /> Groups of agents</label>
            <label className="row"><input type="radio" name="pkt-who" checked={mode === 'agents'} onChange={() => setMode('agents')} /> Selected agents only</label>
          </div>
          {mode === 'agents' ? (
            <AgentPicker agents={agents} selected={picked} onChange={setPicked} />
          ) : (
          <>
          <div className="row">
            {TYPES.map((t) => (
              <label key={t.id} className="row">
                <input type="checkbox" checked={types.includes(t.id)} onChange={(e) => setTypes(e.target.checked ? [...types, t.id] : types.filter((x) => x !== t.id))} /> {t.label}
              </label>
            ))}
          </div>
          {locations.length > 1 && (
            <div className="row space-above">
              <span className="muted">Locations (none ticked = all):</span>
              {locations.map((l) => (
                <label key={l} className="row">
                  <input type="checkbox" checked={locs.includes(l)} onChange={(e) => setLocs(e.target.checked ? [...locs, l] : locs.filter((x) => x !== l))} /> {l}
                </label>
              ))}
            </div>
          )}
          </>
          )}
        </div>
      </div>

      <div className="row space-above">
        <label className="btn row">
          <FileUp className="icon" /> Choose the CSV file
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <span className="note">{fileName || 'No file chosen'}</span>
      </div>

      {parsed && !parsed.ok && (
        <div className="notice notice-block notice-danger space-above" role="alert">
          <p className="row strong"><AlertTriangle className="icon" /> The file has {parsed.errors.length} problem{parsed.errors.length === 1 ? '' : 's'}. Fix {parsed.errors.length === 1 ? 'it' : 'them'} in the spreadsheet, save as CSV again and choose the file again.</p>
          <ul className="stack-tight bullets space-above">{parsed.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      {parsed && parsed.ok && (
        <div className="notice notice-block notice-good space-above">
          <p className="row strong"><CheckCircle2 className="icon" /> The file looks right: {parsed.pkt.questions.length} questions ({parsed.pkt.questions.filter((q) => q.kind === 'MCQ').length} MCQ, {parsed.pkt.questions.filter((q) => q.kind === 'PARA').length} paragraph), {parsed.pkt.passingMarks} marks to pass.</p>
          <ol className="stack-tight bullets is-good-text space-above">
            {parsed.pkt.questions.slice(0, 3).map((q) => <li key={q.qNo}>{q.question} <span className="note">({q.kind === 'MCQ' ? `answer: ${q.options[(q.answer || 1) - 1]}` : `keywords: ${q.keywords.join(', ')}`})</span></li>)}
          </ol>
          {parsed.pkt.questions.length > 3 && <p className="note">...and {parsed.pkt.questions.length - 3} more.</p>}
        </div>
      )}
      {serverErrors && (
        <div className="notice notice-block notice-danger space-above" role="alert">
          <p className="row strong"><AlertTriangle className="icon" /> {unsure ? 'The upload was not confirmed. Press Upload PKT again: if it was saved, it is not added twice.' : 'The upload failed. Nothing was saved.'}</p>
          <ul className="stack-tight bullets space-above">{serverErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      {csv && metaErrors.length > 0 && (
        <ul className="bullets is-warn-text space-above">{metaErrors.map((e) => <li key={e}>{e}</li>)}</ul>
      )}
      {done && <p className="is-good-text space-above" role="status">{done}</p>}

      <div className="space-above">
        <button className="btn btn-primary" disabled={busy || !parsed?.ok || metaErrors.length > 0} onClick={upload}>{busy ? 'Uploading...' : 'Upload PKT'}</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the PKTs

function PktList({ items, openId, onOpen, trainer, agents, getIdToken, onChanged }: { items: PktSummaryDTO[]; openId: number | null; onOpen: (id: number) => void; trainer: boolean; agents: PickAgent[]; getIdToken: () => Promise<string>; onChanged: () => void }) {
  const [adding, setAdding] = useState<PktSummaryDTO | null>(null);
  const [addPicked, setAddPicked] = useState<string[]>([]);
  const [addMsg, setAddMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const today = todayIst();
  const saveAdd = async () => {
    if (!adding) return;
    setAddMsg(null);
    try {
      const out = await rosterApi<{ added: number; already: number }>(getIdToken, 'POST', `/api/trainings/pkts/${adding.id}/agents`, { agents: addPicked });
      setAddMsg({ ok: true, text: `Added ${out.added} agent${out.added === 1 ? '' : 's'}${out.already ? ` (${out.already} already had it)` : ''}. They are reminded straight away.` });
      setAddPicked([]);
      onChanged();
    } catch (err: any) {
      setAddMsg({ ok: false, text: err?.message || 'Could not add the agents.' });
    }
  };
  const withdraw = async (p: PktSummaryDTO) => {
    if (!window.confirm(`Withdraw PKT ${p.id} "${p.topic}"? Agents who have not taken it will no longer see it. Results already in stay.`)) return;
    await rosterApi(getIdToken, 'POST', `/api/trainings/pkts/${p.id}/withdraw`, {}).catch(() => undefined);
    onChanged();
  };
  return (
    <div className="panel sheet-scroll">
      <h3 className="row"><Users className="icon" /> 2. Results by PKT</h3>
      <table className="sheet">
        <thead>
          <tr>
            {['Sr. No.', 'Topic', 'Date', 'Due', 'Duration', 'Questions', 'Pass marks', 'For', 'Completed', 'Passed', ''].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && <tr><td colSpan={11} className="muted">No PKTs yet.</td></tr>}
          {items.map((p) => (
            <tr key={p.id} className={p.status === 'withdrawn' ? 'faded' : ''}>
              <td>{p.id}</td>
              <td className="strong">{p.topic}{p.status === 'withdrawn' &&  <span className="tag">withdrawn</span>}</td>
              <td>{fmtDate(p.pktDate)}</td>
              <td>{fmtDate(p.dueDate)}</td>
              <td>{p.durationMin} min</td>
              <td>{p.questionCount}</td>
              <td>{p.passingMarks}</td>
              <td>
                {[p.audience.types.map((t) => TYPE_NAME[t]).join(', ') + (p.audience.locations.length ? ` · ${p.audience.locations.join(', ')}` : ''), (p.audience.agents || []).length ? `${p.audience.agents!.length} selected agent${p.audience.agents!.length === 1 ? '' : 's'}` : '']
                  .filter(Boolean)
                  .join(' + ')}
              </td>
              <td>{p.completed} of {p.assigned}</td>
              <td>{p.passed}{p.completed ? ` (${Math.round((p.passed / p.completed) * 100)}%)` : ''}</td>
              <td>
                <button className={openId === p.id ? 'btn btn-primary' : 'btn'} onClick={() => onOpen(p.id)}>Agents</button>
                {trainer && p.status === 'active' && p.dueDate >= today && <button className="btn" onClick={() => { setAdding(p); setAddPicked([]); setAddMsg(null); }}>Add agents</button>}
                {trainer && p.status === 'active' && <button className="btn" onClick={() => withdraw(p)}>Withdraw</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {adding && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Add agents">
          <div className="dialog stack-tight">
            <div className="row">
              <h3>Give PKT {adding.id} "{adding.topic}" to more agents</h3>
              <button className="link push" onClick={() => setAdding(null)}>Close</button>
            </div>
            <p className="note">They can take it until the due date ({fmtDate(adding.dueDate)}) and are reminded straight away. Agents who already have it are left as they are.</p>
            <AgentPicker agents={agents} selected={addPicked} onChange={setAddPicked} />
            {addMsg && <p className={addMsg.ok ? 'is-good-text' : 'is-missed-text'} role="status">{addMsg.text}</p>}
            <div className="row end">
              <button className="btn" onClick={() => setAdding(null)}>Done</button>
              <button className="btn btn-primary" disabled={!addPicked.length} onClick={saveAdd}>Add {addPicked.length || ''} agent{addPicked.length === 1 ? '' : 's'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ section 2: agent drilldown per PKT

function Drilldown({ pktId, getIdToken }: { pktId: number; getIdToken: () => Promise<string> }) {
  const [data, setData] = useState<{ pkt: any; rows: PktDrillRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const [answersOf, setAnswersOf] = useState<PktDrillRow | null>(null);

  useEffect(() => {
    rosterApi<{ pkt: any; rows: PktDrillRow[] }>(getIdToken, 'GET', `/api/trainings/pkts/${pktId}/drilldown`)
      .then(setData)
      .catch((err: any) => setError(err instanceof RosterApiError ? err.message : 'Could not load the agents.'));
  }, [pktId, getIdToken]);

  if (error) return <div className="panel is-missed-text">{error}</div>;
  if (!data) return <div className="panel note">Loading the agents...</div>;
  const rows = data.rows.filter((r) => filter === 'all' || (filter === 'passed' ? r.passed === true : filter === 'failed' ? r.passed === false : r.status === filter));
  const done = data.rows.filter((r) => r.status === 'completed');
  const avg = done.length ? Math.round((done.reduce((s, r) => s + (r.pct || 0), 0) / done.length) * 10) / 10 : null;
  const exportCsv = () =>
    download(
      `PKT_${pktId}_agents.csv`,
      toCsv([
        ['Agent', 'Email', 'Type', 'Location', 'TL', 'Status', 'Marks', 'Out of', 'Percent', 'Result', 'Started', 'Finished', 'How it ended'],
        ...data.rows.map((r) => [r.agentName, r.agentEmail, TYPE_NAME[r.agentType] || r.agentType, r.location, r.tl, PKT_STATUS_LABEL[r.status], r.score ?? '', r.total, r.pct ?? '', r.passed === null ? '' : r.passed ? 'Passed' : 'Not passed', fmtTime(r.startedAt), fmtTime(r.submittedAt), r.submitReason ? SUBMIT_REASON_LABEL[r.submitReason] : '']),
      ])
    );

  return (
    <div className={CARD}>
      <div className="row space-below">
        <h3>PKT {data.pkt.id}: {data.pkt.topic}</h3>
        <span className="note">
          {done.length} of {data.rows.length} completed · {done.filter((r) => r.passed).length} passed{avg !== null ? ` · average ${avg}%` : ''} · pass mark {data.pkt.passingMarks} of {data.pkt.questionCount} ({Math.round((data.pkt.passingMarks / data.pkt.questionCount) * 100)}%)
        </span>
        <span className="row push">
          <select className="input" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show">
            <option value="all">Everyone</option>
            <option value="completed">Completed</option>
            <option value="passed">Passed</option>
            <option value="failed">Not passed</option>
            <option value="open">Not started</option>
            <option value="missed">Missed</option>
          </select>
          <button className="btn" onClick={exportCsv}><Download className="icon" /> Export CSV</button>
        </span>
      </div>
      <div className="sheet-scroll">
        <table className="sheet">
          <thead>
            <tr>
              {['Agent', 'Type', 'Location', 'Status', 'Marks', '%', 'Result', 'Finished', 'How it ended', ''].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={10} className="muted">No agents here.</td></tr>}
            {rows.map((r) => (
              <tr key={r.agentEmail}>
                <td className="strong">{r.agentName}</td>
                <td>{TYPE_NAME[r.agentType] || r.agentType}</td>
                <td>{r.location}</td>
                <td>{PKT_STATUS_LABEL[r.status]}</td>
                <td>{r.score === null ? '-' : `${r.score} / ${r.total}`}</td>
                <td>{r.pct === null ? '-' : `${r.pct}%`}</td>
                <td>{r.passed === null ? '-' : <span className={`tag ${r.passed ? 'tag-good' : 'tag-bad'}`}>{r.passed ? 'Passed' : 'Not passed'}</span>}</td>
                <td>{fmtTime(r.submittedAt)}</td>
                <td>{r.submitReason ? SUBMIT_REASON_LABEL[r.submitReason] : ''}</td>
                <td>{r.status === 'completed' && <button className="btn" onClick={() => setAnswersOf(r)}>Answers</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {answersOf && <AnswersDialog pktId={pktId} row={answersOf} getIdToken={getIdToken} onClose={() => setAnswersOf(null)} />}
    </div>
  );
}

function AnswersDialog({ pktId, row, getIdToken, onClose }: { pktId: number; row: PktDrillRow; getIdToken: () => Promise<string>; onClose: () => void }) {
  const [data, setData] = useState<{ items: any[] } | null>(null);
  useEffect(() => {
    rosterApi<{ items: any[] }>(getIdToken, 'GET', `/api/trainings/pkts/${pktId}/answers?agent=${encodeURIComponent(row.agentEmail)}`).then(setData).catch(() => setData({ items: [] }));
  }, [pktId, row.agentEmail, getIdToken]);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={`Answers of ${row.agentName}`}>
      <div className="dialog">
        <div className="row space-below">
          <h3>{row.agentName}: {row.score} / {row.total} ({row.pct}%)</h3>
          <button className="link push" onClick={onClose}>Close</button>
        </div>
        {!data && <p className="note">Loading...</p>}
        {data?.items.map((q) => (
          <div key={q.qNo} className="rule-above">
            <p className="strong">{q.qNo}. {q.question} <span className={q.mark ? 'is-good-text' : 'is-missed-text'}>({q.mark} mark)</span></p>
            {q.kind === 'MCQ' ? (
              <p>
                Answered: {q.given ? q.options[Number(q.given) - 1] ?? q.given : '(no answer)'} · Right answer: {q.options[q.answer - 1]}
              </p>
            ) : (
              <>
                <p className="pre-wrap">Answered: {q.given || '(no answer)'}</p>
                <p className="muted">Keywords needed: {(q.keywords || []).join(', ')}</p>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Super Admin: who the trainers are

function TrainerList({ getIdToken }: { getIdToken: () => Promise<string> }) {
  const [text, setText] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    rosterApi<{ config: { trainers?: string[] } }>(getIdToken, 'GET', '/api/admin/config')
      .then((r) => setText((r.config.trainers || []).join('\n')))
      .catch(() => setText(''));
  }, [getIdToken]);
  const save = async () => {
    setMsg(null);
    try {
      const trainers = (text || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
      const out = await rosterApi<{ config: { trainers?: string[] } }>(getIdToken, 'POST', '/api/admin/config', { trainers });
      setText((out.config.trainers || []).join('\n'));
      setMsg({ ok: true, text: `Saved: ${out.config.trainers?.length || 0} trainer(s).` });
    } catch (err: any) {
      setMsg({ ok: false, text: err?.message || 'Could not save.' });
    }
  };
  if (text === null) return null;
  return (
    <div className={CARD}>
      <h3>Trainers (Super Admin)</h3>
      <p className="note space-below">The Google emails of the people who upload PKTs, one per line. A trainer who has no other role sees only this Trainings page.</p>
      <textarea rows={3} className="input input-wide input-area" value={text} onChange={(e) => setText(e.target.value)} placeholder="trainer@gmail.com" />
      <div className="row space-above">
        <button className="btn btn-primary" onClick={save}>Save trainers</button>
        {msg && <span className={msg.ok ? 'is-good-text' : 'is-missed-text'}>{msg.text}</span>}
      </div>
    </div>
  );
}
