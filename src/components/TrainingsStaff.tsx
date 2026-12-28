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

const input = 'border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-2.5 py-1.5 text-xs';
const label = 'block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1';
const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed';
const primary = `${btn} bg-brand-900 text-white dark:bg-accent dark:text-on-accent hover:bg-brand-800 dark:hover:bg-accent-hover`;
const outline = `${btn} border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover`;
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
    <div className="space-y-6">
      <div className={`${CARD} !p-4`}>
        <h2 className="text-base font-bold text-slate-950 dark:text-fg flex items-center gap-2">
          <GraduationCap className="w-4 h-4 text-accent" /> Trainings
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          {trainer ? 'Upload product knowledge tests (PKTs) and follow how each agent did.' : userRole === 'tl' ? 'How the agents of your team did in each PKT.' : 'How each agent did in each PKT.'}
        </p>
      </div>
      {error && <div className="rounded-lg px-4 py-2.5 text-xs font-semibold bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</div>}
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
    <div className="rounded-lg border border-slate-200 dark:border-line">
      <div className="flex flex-wrap items-center gap-2 p-2 border-b border-slate-200 dark:border-line">
        <input className={`${input} flex-1 min-w-[12rem]`} placeholder="Search by name, email, location or type" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search agents" />
        <span className="text-xs font-semibold text-slate-700 dark:text-fg">{selected.length} selected</span>
        {shown.length > 0 && <button type="button" className="text-[11px] text-accent hover:underline" onClick={() => onChange([...new Set([...selected, ...shown.map((a) => a.email)])])}>Select all shown</button>}
        {selected.length > 0 && <button type="button" className="text-[11px] text-slate-500 hover:underline" onClick={() => onChange([])}>Clear</button>}
      </div>
      <div className="max-h-56 overflow-y-auto p-2 grid sm:grid-cols-2 gap-x-4 gap-y-1">
        {shown.length === 0 && <p className="text-xs text-slate-500">No agent matches.</p>}
        {shown.map((a) => (
          <label key={a.email} className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={selected.includes(a.email)} onChange={(e) => toggle(a.email, e.target.checked)} />
            <span className="font-semibold text-slate-900 dark:text-fg">{a.name}</span>
            <span className="text-slate-500">{TYPE_NAME[a.agentType] || a.agentType} · {a.location}</span>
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
      <h3 className="text-sm font-bold text-slate-950 dark:text-fg flex items-center gap-2"><FileUp className="w-4 h-4 text-accent" /> 1. Upload a PKT</h3>

      <div className="mt-3 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-line p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-slate-900 dark:text-fg">How to make the file (3 steps)</p>
          <button className="text-[11px] text-slate-500 hover:underline" onClick={() => setShowGuide((v) => !v)}>{showGuide ? 'Hide' : 'Show'}</button>
        </div>
        {showGuide && (
          <div className="mt-2 space-y-3 text-xs text-slate-700 dark:text-slate-300">
            <ol className="list-decimal pl-5 space-y-1">
              <li>
                <button className="font-semibold text-accent hover:underline" onClick={() => download('PKT_template.csv', PKT_TEMPLATE_CSV)}>Download the template</button> and open it in Excel or Google Sheets. Keep the first row (the column names) exactly as it is.
              </li>
              <li>Write <strong>one question per row</strong>, using the rules below. Delete the example rows.</li>
              <li>
                Save it as <strong>CSV</strong>: Excel: File &gt; Save As &gt; "CSV UTF-8 (Comma delimited)". Google Sheets: File &gt; Download &gt; "Comma-separated values (.csv)". Then choose the file below.
              </li>
            </ol>
            <table className="w-full text-[11px] border border-slate-200 dark:border-line">
              <thead className="bg-white dark:bg-panel">
                <tr><th className="text-left px-2 py-1 border-b border-slate-200 dark:border-line">Column</th><th className="text-left px-2 py-1 border-b border-slate-200 dark:border-line">What to write</th><th className="text-left px-2 py-1 border-b border-slate-200 dark:border-line">Example</th></tr>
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
                  <tr key={c} className="border-t border-slate-200 dark:border-line">
                    <td className="px-2 py-1 font-mono font-semibold whitespace-nowrap">{c}</td>
                    <td className="px-2 py-1">{w}</td>
                    <td className="px-2 py-1 text-slate-500">{e}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[11px] text-slate-500">Commas inside a question are fine: Excel and Sheets handle them when they save the CSV. If something is wrong, the page lists every problem with its row number before anything is saved.</p>
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className={label} htmlFor="pkt-topic">PKT topic</label>
          <input id="pkt-topic" className={`${input} w-full`} value={topic} maxLength={120} placeholder="e.g. SmartGRID mattress range" onChange={(e) => setTopic(e.target.value)} />
        </div>
        <div>
          <label className={label} htmlFor="pkt-date">PKT date (opens)</label>
          <input id="pkt-date" type="date" className={`${input} w-full`} value={pktDate} onChange={(e) => setPktDate(e.target.value)} />
        </div>
        <div>
          <label className={label} htmlFor="pkt-due">Due date (last day)</label>
          <input id="pkt-due" type="date" className={`${input} w-full`} value={dueDate} min={pktDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div>
          <label className={label} htmlFor="pkt-duration">Duration (minutes)</label>
          <input id="pkt-duration" type="number" min={1} max={240} className={`${input} w-full`} value={duration} onChange={(e) => setDuration(e.target.value)} />
        </div>
        <div className="sm:col-span-2 lg:col-span-3">
          <span className={label}>Who takes it</span>
          <div className="flex flex-wrap gap-4 text-xs mb-2">
            <label className="flex items-center gap-1.5 font-semibold"><input type="radio" name="pkt-who" checked={mode === 'groups'} onChange={() => setMode('groups')} /> Groups of agents</label>
            <label className="flex items-center gap-1.5 font-semibold"><input type="radio" name="pkt-who" checked={mode === 'agents'} onChange={() => setMode('agents')} /> Selected agents only</label>
          </div>
          {mode === 'agents' ? (
            <AgentPicker agents={agents} selected={picked} onChange={setPicked} />
          ) : (
          <>
          <div className="flex flex-wrap gap-3 text-xs">
            {TYPES.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5">
                <input type="checkbox" checked={types.includes(t.id)} onChange={(e) => setTypes(e.target.checked ? [...types, t.id] : types.filter((x) => x !== t.id))} /> {t.label}
              </label>
            ))}
          </div>
          {locations.length > 1 && (
            <div className="mt-2 flex flex-wrap gap-3 text-xs">
              <span className="text-slate-500">Locations (none ticked = all):</span>
              {locations.map((l) => (
                <label key={l} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={locs.includes(l)} onChange={(e) => setLocs(e.target.checked ? [...locs, l] : locs.filter((x) => x !== l))} /> {l}
                </label>
              ))}
            </div>
          )}
          </>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className={`${outline} inline-flex items-center gap-1.5 cursor-pointer`}>
          <FileUp className="w-3.5 h-3.5" /> Choose the CSV file
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <span className="text-xs text-slate-500">{fileName || 'No file chosen'}</span>
      </div>

      {parsed && !parsed.ok && (
        <div className="mt-3 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-300" role="alert">
          <p className="font-bold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> The file has {parsed.errors.length} problem{parsed.errors.length === 1 ? '' : 's'}. Fix {parsed.errors.length === 1 ? 'it' : 'them'} in the spreadsheet, save as CSV again and choose the file again.</p>
          <ul className="mt-2 list-disc pl-5 space-y-0.5">{parsed.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      {parsed && parsed.ok && (
        <div className="mt-3 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-900 dark:text-emerald-300">
          <p className="font-bold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> The file looks right: {parsed.pkt.questions.length} questions ({parsed.pkt.questions.filter((q) => q.kind === 'MCQ').length} MCQ, {parsed.pkt.questions.filter((q) => q.kind === 'PARA').length} paragraph), {parsed.pkt.passingMarks} marks to pass.</p>
          <ol className="mt-2 list-decimal pl-5 space-y-0.5 text-emerald-900/80 dark:text-emerald-200/80">
            {parsed.pkt.questions.slice(0, 3).map((q) => <li key={q.qNo}>{q.question} <span className="text-[10px]">({q.kind === 'MCQ' ? `answer: ${q.options[(q.answer || 1) - 1]}` : `keywords: ${q.keywords.join(', ')}`})</span></li>)}
          </ol>
          {parsed.pkt.questions.length > 3 && <p className="mt-1 text-[11px]">...and {parsed.pkt.questions.length - 3} more.</p>}
        </div>
      )}
      {serverErrors && (
        <div className="mt-3 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-300" role="alert">
          <p className="font-bold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> {unsure ? 'The upload was not confirmed. Press Upload PKT again: if it was saved, it is not added twice.' : 'The upload failed. Nothing was saved.'}</p>
          <ul className="mt-2 list-disc pl-5 space-y-0.5">{serverErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      {csv && metaErrors.length > 0 && (
        <ul className="mt-3 text-xs text-amber-800 dark:text-amber-300 list-disc pl-5">{metaErrors.map((e) => <li key={e}>{e}</li>)}</ul>
      )}
      {done && <p className="mt-3 text-xs font-semibold text-emerald-700 dark:text-emerald-400" role="status">{done}</p>}

      <div className="mt-4">
        <button className={primary} disabled={busy || !parsed?.ok || metaErrors.length > 0} onClick={upload}>{busy ? 'Uploading...' : 'Upload PKT'}</button>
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
    <div className={`${CARD} !p-0 overflow-x-auto`}>
      <h3 className="text-sm font-bold text-slate-950 dark:text-fg px-4 pt-4 pb-2 flex items-center gap-2"><Users className="w-4 h-4 text-accent" /> 2. Results by PKT</h3>
      <table className="w-full text-xs">
        <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400">
          <tr>
            {['Sr. No.', 'Topic', 'Date', 'Due', 'Duration', 'Questions', 'Pass marks', 'For', 'Completed', 'Passed', ''].map((h) => (
              <th key={h} className="text-left font-bold uppercase tracking-wide text-[10px] px-3 py-2 whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && <tr><td colSpan={11} className="px-3 py-6 text-center text-slate-500">No PKTs yet.</td></tr>}
          {items.map((p) => (
            <tr key={p.id} className={`border-t border-slate-100 dark:border-line ${openId === p.id ? 'bg-accent/5' : ''} ${p.status === 'withdrawn' ? 'opacity-60' : ''}`}>
              <td className="px-3 py-2 font-mono">{p.id}</td>
              <td className="px-3 py-2 font-semibold text-slate-900 dark:text-fg">{p.topic}{p.status === 'withdrawn' && <span className="ml-1 text-[10px] text-slate-500">(withdrawn)</span>}</td>
              <td className="px-3 py-2 whitespace-nowrap">{fmtDate(p.pktDate)}</td>
              <td className="px-3 py-2 whitespace-nowrap">{fmtDate(p.dueDate)}</td>
              <td className="px-3 py-2 whitespace-nowrap">{p.durationMin} min</td>
              <td className="px-3 py-2">{p.questionCount}</td>
              <td className="px-3 py-2">{p.passingMarks}</td>
              <td className="px-3 py-2 whitespace-nowrap">
                {[p.audience.types.map((t) => TYPE_NAME[t]).join(', ') + (p.audience.locations.length ? ` · ${p.audience.locations.join(', ')}` : ''), (p.audience.agents || []).length ? `${p.audience.agents!.length} selected agent${p.audience.agents!.length === 1 ? '' : 's'}` : '']
                  .filter(Boolean)
                  .join(' + ')}
              </td>
              <td className="px-3 py-2 whitespace-nowrap">{p.completed} of {p.assigned}</td>
              <td className="px-3 py-2 whitespace-nowrap">{p.passed}{p.completed ? ` (${Math.round((p.passed / p.completed) * 100)}%)` : ''}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                <button className={openId === p.id ? primary : outline} onClick={() => onOpen(p.id)}>Agents</button>
                {trainer && p.status === 'active' && p.dueDate >= today && <button className={outline} onClick={() => { setAdding(p); setAddPicked([]); setAddMsg(null); }}>Add agents</button>}
                {trainer && p.status === 'active' && <button className={outline} onClick={() => withdraw(p)}>Withdraw</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {adding && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Add agents">
          <div className="bg-white dark:bg-panel rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-950 dark:text-fg">Give PKT {adding.id} "{adding.topic}" to more agents</h3>
              <button className="ml-auto text-xs text-slate-500 hover:underline" onClick={() => setAdding(null)}>Close</button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">They can take it until the due date ({fmtDate(adding.dueDate)}) and are reminded straight away. Agents who already have it are left as they are.</p>
            <AgentPicker agents={agents} selected={addPicked} onChange={setAddPicked} />
            {addMsg && <p className={`text-xs font-semibold ${addMsg.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`} role="status">{addMsg.text}</p>}
            <div className="flex justify-end gap-2">
              <button className={outline} onClick={() => setAdding(null)}>Done</button>
              <button className={primary} disabled={!addPicked.length} onClick={saveAdd}>Add {addPicked.length || ''} agent{addPicked.length === 1 ? '' : 's'}</button>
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

  if (error) return <div className={`${CARD} text-xs text-rose-700`}>{error}</div>;
  if (!data) return <div className={`${CARD} text-xs text-slate-500`}>Loading the agents...</div>;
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
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <h3 className="text-sm font-bold text-slate-950 dark:text-fg">PKT {data.pkt.id}: {data.pkt.topic}</h3>
        <span className="text-xs text-slate-500">
          {done.length} of {data.rows.length} completed · {done.filter((r) => r.passed).length} passed{avg !== null ? ` · average ${avg}%` : ''} · pass mark {data.pkt.passingMarks} of {data.pkt.questionCount} ({Math.round((data.pkt.passingMarks / data.pkt.questionCount) * 100)}%)
        </span>
        <span className="ml-auto flex items-center gap-2">
          <select className={input} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show">
            <option value="all">Everyone</option>
            <option value="completed">Completed</option>
            <option value="passed">Passed</option>
            <option value="failed">Not passed</option>
            <option value="open">Not started</option>
            <option value="missed">Missed</option>
          </select>
          <button className={`${outline} inline-flex items-center gap-1.5`} onClick={exportCsv}><Download className="w-3.5 h-3.5" /> Export CSV</button>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400">
            <tr>
              {['Agent', 'Type', 'Location', 'Status', 'Marks', '%', 'Result', 'Finished', 'How it ended', ''].map((h) => (
                <th key={h} className="text-left font-bold uppercase tracking-wide text-[10px] px-3 py-2 whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={10} className="px-3 py-6 text-center text-slate-500">No agents here.</td></tr>}
            {rows.map((r) => (
              <tr key={r.agentEmail} className="border-t border-slate-100 dark:border-line">
                <td className="px-3 py-2 font-semibold text-slate-900 dark:text-fg whitespace-nowrap">{r.agentName}</td>
                <td className="px-3 py-2">{TYPE_NAME[r.agentType] || r.agentType}</td>
                <td className="px-3 py-2">{r.location}</td>
                <td className="px-3 py-2 whitespace-nowrap">{PKT_STATUS_LABEL[r.status]}</td>
                <td className="px-3 py-2 font-mono">{r.score === null ? '-' : `${r.score} / ${r.total}`}</td>
                <td className="px-3 py-2 font-mono">{r.pct === null ? '-' : `${r.pct}%`}</td>
                <td className="px-3 py-2">{r.passed === null ? '-' : <span className={`px-2 py-0.5 rounded font-bold ${r.passed ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300'}`}>{r.passed ? 'Passed' : 'Not passed'}</span>}</td>
                <td className="px-3 py-2 whitespace-nowrap">{fmtTime(r.submittedAt)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{r.submitReason ? SUBMIT_REASON_LABEL[r.submitReason] : ''}</td>
                <td className="px-3 py-2 text-right">{r.status === 'completed' && <button className={outline} onClick={() => setAnswersOf(r)}>Answers</button>}</td>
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
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`Answers of ${row.agentName}`}>
      <div className="bg-white dark:bg-panel rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 shadow-2xl">
        <div className="flex items-center gap-2 mb-3">
          <h3 className="text-sm font-bold text-slate-950 dark:text-fg">{row.agentName}: {row.score} / {row.total} ({row.pct}%)</h3>
          <button className="ml-auto text-xs text-slate-500 hover:underline" onClick={onClose}>Close</button>
        </div>
        {!data && <p className="text-xs text-slate-500">Loading...</p>}
        {data?.items.map((q) => (
          <div key={q.qNo} className="border-t border-slate-100 dark:border-line py-2 text-xs">
            <p className="font-semibold text-slate-900 dark:text-fg">{q.qNo}. {q.question} <span className={q.mark ? 'text-emerald-600' : 'text-rose-600'}>({q.mark} mark)</span></p>
            {q.kind === 'MCQ' ? (
              <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                Answered: {q.given ? q.options[Number(q.given) - 1] ?? q.given : '(no answer)'} · Right answer: {q.options[q.answer - 1]}
              </p>
            ) : (
              <>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5 whitespace-pre-wrap">Answered: {q.given || '(no answer)'}</p>
                <p className="text-slate-500 mt-0.5">Keywords needed: {(q.keywords || []).join(', ')}</p>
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
      <h3 className="text-sm font-bold text-slate-950 dark:text-fg">Trainers (Super Admin)</h3>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-2">The Google emails of the people who upload PKTs, one per line. A trainer who has no other role sees only this Trainings page.</p>
      <textarea rows={3} className={`${input} w-full max-w-md font-mono`} value={text} onChange={(e) => setText(e.target.value)} placeholder="trainer@gmail.com" />
      <div className="mt-2 flex items-center gap-3">
        <button className={primary} onClick={save}>Save trainers</button>
        {msg && <span className={`text-xs font-semibold ${msg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
