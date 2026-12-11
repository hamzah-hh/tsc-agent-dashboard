import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, GraduationCap, XCircle } from 'lucide-react';
import { AgentPktDTO, PktAttemptDTO, PKT_STATUS_LABEL, SUBMIT_REASON_LABEL } from '../shared/trainings';
import { RosterApiError, rosterApi } from '../utils/rosterApi';
import { CARD } from './MetricTile';

interface TrainingsTabProps {
  getIdToken: () => Promise<string>;
  /** called when a PKT is finished, so the tab badge can refresh */
  onChanged?: () => void;
}

const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed';
const primary = `${btn} bg-brand-900 text-white dark:bg-accent dark:text-on-accent hover:bg-brand-800 dark:hover:bg-accent-hover`;
const outline = `${btn} border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover`;
const fmtDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const STATUS_CLASS: Record<string, string> = {
  open: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  upcoming: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
  in_progress: 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  missed: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300',
  withdrawn: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
};

/**
 * Agents: their PKTs. A PKT is taken once, timed; leaving the page (another tab, another window, minimising,
 * closing or reloading) submits it with the answers given so far. Answers are saved on the server as they are
 * given, so a sudden end loses nothing.
 */
export function TrainingsTab({ getIdToken, onChanged }: TrainingsTabProps) {
  const [items, setItems] = useState<AgentPktDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<AgentPktDTO | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [attempt, setAttempt] = useState<PktAttemptDTO | null>(null);
  const [result, setResult] = useState<{ topic: string; score: number; total: number; passingMarks: number; passed: boolean; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await rosterApi<{ items: AgentPktDTO[] }>(getIdToken, 'GET', '/api/trainings/me');
      setItems(out.items);
      setError(null);
    } catch (err: any) {
      setError(err instanceof RosterApiError ? err.message : 'Could not load your PKTs.');
    }
  }, [getIdToken]);

  useEffect(() => {
    load();
  }, [load]);

  const start = async () => {
    if (!confirming) return;
    setBusy(true);
    try {
      const a = await rosterApi<PktAttemptDTO>(getIdToken, 'POST', `/api/trainings/${confirming.id}/start`, {});
      setConfirming(null);
      setAgreed(false);
      setAttempt(a);
    } catch (err: any) {
      setError(err instanceof RosterApiError ? err.message : 'Could not start the PKT.');
      setConfirming(null);
    } finally {
      setBusy(false);
    }
  };

  if (attempt) {
    return (
      <PktAttempt
        attempt={attempt}
        getIdToken={getIdToken}
        onDone={(r) => {
          setAttempt(null);
          setResult({ topic: attempt.pkt.topic, ...r });
          load();
          onChanged?.();
        }}
      />
    );
  }

  const pending = (items || []).filter((p) => p.status === 'open');
  return (
    <div className="space-y-6">
      <div className={`${CARD} !p-4`}>
        <h2 className="text-base font-bold text-slate-950 dark:text-fg flex items-center gap-2">
          <GraduationCap className="w-4 h-4 text-accent" /> Trainings
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Product knowledge tests (PKTs) from your trainers. Each PKT can be taken once, and is timed.</p>
        {pending.length > 0 && (
          <p className="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
            {pending.length === 1 ? '1 PKT is' : `${pending.length} PKTs are`} waiting for you. Complete {pending.length === 1 ? 'it' : 'them'} before the due date.
          </p>
        )}
      </div>

      {result && (
        <div className={`${CARD} border-2 ${result.passed ? 'border-emerald-300 dark:border-emerald-500/40' : 'border-rose-300 dark:border-rose-500/40'}`} role="status">
          <div className="flex items-start gap-3">
            {result.passed ? <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" /> : <XCircle className="w-6 h-6 text-rose-600 shrink-0" />}
            <div>
              <p className="text-sm font-bold text-slate-950 dark:text-fg">
                {result.topic}: {result.score} of {result.total} ({Math.round((result.score / result.total) * 1000) / 10}%) · {result.passed ? 'Passed' : 'Not passed'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Passing marks: {result.passingMarks}. {SUBMIT_REASON_LABEL[result.reason] || ''}
              </p>
            </div>
            <button onClick={() => setResult(null)} className="ml-auto text-xs text-slate-500 hover:underline">Close</button>
          </div>
        </div>
      )}

      {error && <div className="rounded-lg px-4 py-2.5 text-xs font-semibold bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</div>}
      {!items && !error && <div className={`${CARD} text-xs text-slate-500`}>Loading your PKTs...</div>}

      {items && (
        <div className={`${CARD} !p-0 overflow-x-auto`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-white/5 text-slate-500 dark:text-slate-400">
              <tr>
                {['PKT Sr. No.', 'PKT Topic', 'PKT Date', 'PKT Due Date', 'PKT Duration', 'Questions', 'Passing Marks', 'Status', ''].map((h) => (
                  <th key={h} className="text-left font-bold uppercase tracking-wide text-[10px] px-3 py-2 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && (
                <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">No PKTs yet. They appear here when a trainer adds one for you.</td></tr>
              )}
              {items.map((p) => (
                <tr key={p.id} className="border-t border-slate-100 dark:border-line">
                  <td className="px-3 py-2 font-mono">{p.id}</td>
                  <td className="px-3 py-2 font-semibold text-slate-900 dark:text-fg">{p.topic}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(p.pktDate)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(p.dueDate)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{p.durationMin} min</td>
                  <td className="px-3 py-2">{p.questionCount}</td>
                  <td className="px-3 py-2">{p.passingMarks}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded font-bold ${STATUS_CLASS[p.status] || ''}`}>
                      {p.status === 'completed' ? `${p.score} / ${p.questionCount} · ${p.passed ? 'Passed' : 'Not passed'}` : p.status === 'upcoming' ? `Opens ${fmtDate(p.pktDate)}` : PKT_STATUS_LABEL[p.status]}
                    </span>
                    {p.status === 'completed' && p.submitReason && p.submitReason !== 'submitted' && (
                      <span className="block text-[10px] text-slate-500 mt-0.5">{SUBMIT_REASON_LABEL[p.submitReason]}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {p.status === 'open' && (
                      <button className={primary} onClick={() => { setConfirming(p); setAgreed(false); setResult(null); }}>Start PKT</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {confirming && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Before you start">
          <div className="bg-white dark:bg-panel rounded-2xl max-w-lg w-full p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-950 dark:text-fg flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-amber-500" /> Before you start PKT {confirming.id}</h3>
            <p className="text-sm font-semibold text-slate-800 dark:text-fg mt-2">{confirming.topic}</p>
            <ul className="mt-3 space-y-2 text-xs text-slate-700 dark:text-slate-300 list-disc pl-5">
              <li>You have <strong>{confirming.durationMin} minutes</strong> for {confirming.questionCount} questions. The timer starts as soon as you press Start and does not stop.</li>
              <li><strong>Do not leave this page.</strong> Switching to another tab or window, minimising, reloading or closing the page <strong>submits the PKT at once</strong> with the answers you have given.</li>
              <li>You can take this PKT <strong>only once</strong>. It cannot be taken again.</li>
              <li>When the time runs out, your answers are submitted automatically.</li>
              <li>You need <strong>{confirming.passingMarks} of {confirming.questionCount}</strong> marks to pass (1 mark per question).</li>
            </ul>
            <label className="mt-4 flex items-start gap-2 text-xs font-semibold text-slate-800 dark:text-fg">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5" />
              I have read this. I have {confirming.durationMin} minutes and will stay on this page until I submit.
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button className={outline} onClick={() => setConfirming(null)} disabled={busy}>Not now</button>
              <button className={primary} onClick={start} disabled={!agreed || busy}>{busy ? 'Starting...' : 'Start PKT'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The PKT itself: questions, the countdown, and the rule that leaving the page submits it. */
function PktAttempt({ attempt, getIdToken, onDone }: { attempt: PktAttemptDTO; getIdToken: () => Promise<string>; onDone: (r: { score: number; total: number; passingMarks: number; passed: boolean; reason: string }) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>(attempt.answers || {});
  const [left, setLeft] = useState(() => Math.max(0, Math.round((Date.parse(attempt.endsAt) - Date.now()) / 1000)));
  const [sending, setSending] = useState(false);
  // An in-page "are you sure" (a browser dialog would take the focus away and count as leaving the page)
  const [askSubmit, setAskSubmit] = useState(false);
  const answersRef = useRef(answers);
  const doneRef = useRef(false);
  const saveTimer = useRef<number | null>(null);
  answersRef.current = answers;

  const send = useCallback(
    async (reason: 'submitted' | 'left_page' | 'time_up') => {
      if (doneRef.current) return;
      doneRef.current = true;
      setSending(true);
      const token = await getIdToken().catch(() => '');
      try {
        // keepalive: the request still goes when the page is being closed
        const res = await fetch(`/api/trainings/${attempt.pkt.id}/submit`, {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ answers: answersRef.current, reason }),
        });
        const out = await res.json().catch(() => ({}));
        onDone({ score: out.score ?? 0, total: out.total ?? attempt.questions.length, passingMarks: out.passingMarks ?? attempt.pkt.passingMarks, passed: Boolean(out.passed), reason: out.reason || reason });
      } catch {
        onDone({ score: 0, total: attempt.questions.length, passingMarks: attempt.pkt.passingMarks, passed: false, reason });
      }
    },
    [attempt, getIdToken, onDone]
  );

  // The countdown; at zero the PKT is submitted
  useEffect(() => {
    const t = window.setInterval(() => {
      const s = Math.max(0, Math.round((Date.parse(attempt.endsAt) - Date.now()) / 1000));
      setLeft(s);
      if (s <= 0) send('time_up');
    }, 500);
    return () => window.clearInterval(t);
  }, [attempt.endsAt, send]);

  // Leaving the page submits the PKT: another tab or minimised (hidden), another window (focus lost for over a second), closed or reloaded
  useEffect(() => {
    let blurTimer: number | null = null;
    const onHidden = () => {
      if (document.visibilityState === 'hidden') send('left_page');
    };
    const onBlur = () => {
      blurTimer = window.setTimeout(() => {
        if (!document.hasFocus()) send('left_page');
      }, 1000);
    };
    const onFocus = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
    };
    const onLeave = () => send('left_page');
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', warn);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', warn);
      if (blurTimer) window.clearTimeout(blurTimer);
    };
  }, [send]);

  // Moving to another tab of the dashboard also leaves the PKT: it is submitted
  const sendRef = useRef(send);
  sendRef.current = send;
  // (checked a moment later: React's development mode unmounts and mounts again once, which is not leaving)
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.setTimeout(() => {
        if (!mountedRef.current && !doneRef.current) sendRef.current('left_page');
      }, 0);
    };
  }, []);

  // Answers are saved a moment after each change
  const setAnswer = (qNo: number, v: string) => {
    setAnswers((a) => ({ ...a, [String(qNo)]: v }));
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      rosterApi(getIdToken, 'PUT', `/api/trainings/${attempt.pkt.id}/answers`, { answers: answersRef.current }).catch(() => undefined);
    }, 800);
  };

  const answered = attempt.questions.filter((q) => (answers[String(q.qNo)] || '').trim()).length;
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');
  return (
    <div className="space-y-4">
      <div className={`${CARD} !p-4 sticky top-2 z-30 flex flex-wrap items-center gap-3 border-2 border-accent`}>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">PKT {attempt.pkt.id}</p>
          <p className="text-sm font-bold text-slate-950 dark:text-fg">{attempt.pkt.topic}</p>
        </div>
        <span className="text-xs text-slate-500">{answered} of {attempt.questions.length} answered</span>
        <span className={`ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-base font-bold ${left <= 60 ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' : 'bg-slate-100 text-slate-800 dark:bg-white/10 dark:text-fg'}`} aria-label="Time left">
          <Clock className="w-4 h-4" /> {mm}:{ss}
        </span>
        {askSubmit ? (
          <span className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-fg">
              {attempt.questions.length - answered ? `${attempt.questions.length - answered} not answered. ` : ''}Submit now? Answers cannot be changed after this.
            </span>
            <button className={primary} disabled={sending} onClick={() => send('submitted')}>{sending ? 'Submitting...' : 'Yes, submit'}</button>
            <button className={outline} disabled={sending} onClick={() => setAskSubmit(false)}>Keep going</button>
          </span>
        ) : (
          <button className={primary} disabled={sending} onClick={() => setAskSubmit(true)}>
            Submit
          </button>
        )}
        <p className="w-full text-[11px] font-semibold text-amber-700 dark:text-amber-300">Stay on this page. Leaving it submits the PKT straight away.</p>
      </div>

      {attempt.questions.map((q) => (
        <div key={q.qNo} className={CARD}>
          <p className="text-sm font-semibold text-slate-950 dark:text-fg">
            <span className="text-slate-500 mr-2">{q.qNo}.</span>
            {q.question}
          </p>
          {q.kind === 'MCQ' ? (
            <div className="mt-3 grid sm:grid-cols-2 gap-2">
              {q.options.map((o, i) => {
                const v = String(i + 1);
                const on = answers[String(q.qNo)] === v;
                return (
                  <label key={i} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer ${on ? 'border-accent bg-accent/10' : 'border-slate-200 dark:border-line hover:bg-slate-50 dark:hover:bg-hover'}`}>
                    <input type="radio" name={`q${q.qNo}`} checked={on} onChange={() => setAnswer(q.qNo, v)} />
                    <span>{o}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <textarea
              className="mt-3 w-full min-h-[110px] rounded-lg border border-slate-300 dark:border-line bg-white dark:bg-panel text-sm p-3"
              placeholder="Write your answer here"
              value={answers[String(q.qNo)] || ''}
              maxLength={5000}
              onChange={(e) => setAnswer(q.qNo, e.target.value)}
              aria-label={`Answer to question ${q.qNo}`}
            />
          )}
        </div>
      ))}
    </div>
  );
}
