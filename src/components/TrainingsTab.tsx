import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, GraduationCap, XCircle } from 'lucide-react';
import { AgentPktDTO, PktAttemptDTO, PKT_STATUS_LABEL, SUBMIT_REASON_LABEL } from '../shared/trainings';
import { PktEndReason, PktResult, SavedPkt, clearSavedPkt, savePkt, savedPkt, sendPkt } from '../utils/pktSubmit';
import { RosterApiError, rosterApi } from '../utils/rosterApi';
import { CARD } from './MetricTile';

interface TrainingsTabProps {
  getIdToken: () => Promise<string>;
  /** called when a PKT is finished, so the tab badge can refresh */
  onChanged?: () => void;
}

const fmtDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const STATUS_CLASS: Record<string, string> = {
  open: 'tag tag-warn',
  upcoming: 'tag',
  in_progress: 'tag tag-info',
  completed: 'tag tag-good',
  missed: 'tag tag-bad',
  withdrawn: 'tag',
};

/**
 * Agents: their PKTs. A PKT is taken once, timed; leaving the page (another tab, another window, minimising,
 * closing or reloading) submits it with the answers given so far. Answers are saved on the server as they are
 * given and kept in this browser until the server confirms the submit, so a sudden end or a lost connection loses
 * nothing.
 */
export function TrainingsTab({ getIdToken, onChanged }: TrainingsTabProps) {
  const [items, setItems] = useState<AgentPktDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<AgentPktDTO | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [attempt, setAttempt] = useState<PktAttemptDTO | null>(null);
  const [result, setResult] = useState<({ topic: string } & PktResult) | null>(null);
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  /** true while a test is open on this screen: its kept answers are then its own to send */
  const running = useRef(false);
  /** a finished test from earlier that the server has not confirmed yet */
  const [unsent, setUnsent] = useState<SavedPkt | null>(null);

  const load = useCallback(async () => {
    try {
      const out = await rosterApi<{ agent: string; items: AgentPktDTO[] }>(getIdToken, 'GET', '/api/trainings/me');
      setItems(out.items);
      setError(null);
      // A test left in this browser (reload, crash, no connection at the end): it ends now, with the answers given
      const kept = running.current ? null : savedPkt(out.agent);
      if (kept && out.items.find((p) => p.id === kept.pktId)?.status === 'in_progress') setUnsent(kept);
      else if (kept) clearSavedPkt(kept.agent, kept.pktId);
    } catch (err: any) {
      setError(err instanceof RosterApiError ? err.message : 'Could not load your PKTs.');
    }
  }, [getIdToken]);

  useEffect(() => {
    load();
  }, [load]);

  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  useEffect(() => {
    if (!unsent) return;
    let stopped = false;
    let timer = 0;
    const go = async () => {
      const out = await sendPkt(getIdToken, unsent);
      if (stopped) return;
      if (out.kind === 'retry') {
        timer = window.setTimeout(go, 5000);
        return;
      }
      clearSavedPkt(unsent.agent, unsent.pktId);
      setUnsent(null);
      if (out.kind === 'done') setResult({ topic: unsent.topic, ...out.result });
      await load();
      if (out.kind === 'refused') setError(out.message);
      onChangedRef.current?.();
    };
    go();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [unsent, getIdToken, load]);

  const start = async () => {
    if (!confirming) return;
    setBusy(true);
    setStartError(null);
    try {
      let a: PktAttemptDTO | null = null;
      // The attempt may have started although its answer was lost: asking again gives the same attempt, not a second one
      for (let tries = 1; !a; tries++) {
        try {
          a = await rosterApi<PktAttemptDTO>(getIdToken, 'POST', `/api/trainings/${confirming.id}/start`, {});
        } catch (err: any) {
          if ((err instanceof RosterApiError && err.status < 500) || tries >= 3) throw err;
          await new Promise((r) => window.setTimeout(r, tries * 1000));
        }
      }
      running.current = true;
      savePkt({ agent: a.agent, pktId: a.pkt.id, topic: a.pkt.topic, answers: a.answers, reason: null });
      setConfirming(null);
      setAgreed(false);
      setAttempt(a);
    } catch (err: any) {
      if (err instanceof RosterApiError && err.status < 500) {
        setConfirming(null);
        await load();
        setError(err.message);
      } else {
        setStartError('The server could not be reached. Press Start PKT again now: if the test had already started, it opens with the time that is left.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (attempt) {
    return (
      <PktAttempt
        attempt={attempt}
        getIdToken={getIdToken}
        onDone={async (r, message) => {
          running.current = false;
          setAttempt(null);
          if (r) setResult({ topic: attempt.pkt.topic, ...r });
          await load();
          if (message) setError(message);
          onChanged?.();
        }}
      />
    );
  }

  const pending = (items || []).filter((p) => p.status === 'open');
  return (
    <div className="stack">
      <div className={CARD}>
        <h2 className="row">
          <GraduationCap className="icon" /> Trainings
        </h2>
        <p className="note">Product knowledge tests (PKTs) from your trainers. Each PKT can be taken once, and is timed.</p>
        {pending.length > 0 && (
          <p className="is-warn-text space-above">
            {pending.length === 1 ? '1 PKT is' : `${pending.length} PKTs are`} waiting for you. Complete {pending.length === 1 ? 'it' : 'them'} before the due date.
          </p>
        )}
      </div>

      {result && (
        <div className={`panel ${result.passed ? 'panel-good' : 'panel-bad'}`} role="status">
          <div className="row top">
            {result.passed ? <CheckCircle2 className="icon is-good-text" /> : <XCircle className="icon is-missed-text" />}
            <div>
              <p className="strong">
                {result.topic}: {result.score} of {result.total} ({Math.round((result.score / result.total) * 1000) / 10}%) · {result.passed ? 'Passed' : 'Not passed'}
              </p>
              <p className="note">
                Passing marks: {result.passingMarks}. {SUBMIT_REASON_LABEL[result.reason] || ''}
              </p>
            </div>
            <button onClick={() => setResult(null)} className="link push">Close</button>
          </div>
        </div>
      )}

      {unsent && (
        <div className="notice notice-block notice-warning" role="status">
          Sending your answers for "{unsent.topic}". They are kept on this device until the server has them. Keep this page open.
        </div>
      )}
      {error && <div className="notice notice-block notice-danger">{error}</div>}
      {!items && !error && <div className="panel note">Loading your PKTs...</div>}

      {items && (
        <div className="panel sheet-scroll">
          <table className="sheet">
            <thead>
              <tr>
                {['PKT Sr. No.', 'PKT Topic', 'PKT Date', 'PKT Due Date', 'PKT Duration', 'Questions', 'Passing Marks', 'Status', ''].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && (
                <tr><td colSpan={9} className="muted">No PKTs yet. They appear here when a trainer adds one for you.</td></tr>
              )}
              {items.map((p) => (
                <tr key={p.id}>
                  <td>{p.id}</td>
                  <td className="strong">{p.topic}</td>
                  <td>{fmtDate(p.pktDate)}</td>
                  <td>{fmtDate(p.dueDate)}</td>
                  <td>{p.durationMin} min</td>
                  <td>{p.questionCount}</td>
                  <td>{p.passingMarks}</td>
                  <td>
                    <span className={p.status === 'completed' && !p.passed ? 'tag tag-bad' : STATUS_CLASS[p.status] || 'tag'}>
                      {p.status === 'completed' ? `${p.score} / ${p.questionCount} · ${p.passed ? 'Passed' : 'Not passed'}` : p.status === 'upcoming' ? `Opens ${fmtDate(p.pktDate)}` : PKT_STATUS_LABEL[p.status]}
                    </span>
                    {p.status === 'in_progress' && unsent?.pktId !== p.id && <span className="note line">Open on another screen; ends when its time is up</span>}
                    {p.status === 'completed' && p.submitReason && p.submitReason !== 'submitted' && (
                      <span className="note line">{SUBMIT_REASON_LABEL[p.submitReason]}</span>
                    )}
                  </td>
                  <td>
                    {p.status === 'open' && (
                      <button className="btn btn-primary" onClick={() => { setConfirming(p); setAgreed(false); setResult(null); setStartError(null); }}>Start PKT</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {confirming && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Before you start">
          <div className="dialog">
            <h3 className="row"><AlertTriangle className="icon is-warn-text" /> Before you start PKT {confirming.id}</h3>
            <p className="strong space-above">{confirming.topic}</p>
            <ul className="stack-tight bullets space-above">
              <li>You have <strong>{confirming.durationMin} minutes</strong> for {confirming.questionCount} questions. The timer starts as soon as you press Start and does not stop.</li>
              <li><strong>Do not leave this page.</strong> Switching to another tab or window, minimising, reloading or closing the page <strong>submits the PKT at once</strong> with the answers you have given.</li>
              <li>You can take this PKT <strong>only once</strong>. It cannot be taken again.</li>
              <li>When the time runs out, your answers are submitted automatically.</li>
              <li>You need <strong>{confirming.passingMarks} of {confirming.questionCount}</strong> marks to pass (1 mark per question).</li>
            </ul>
            <label className="row top space-above">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="input" />
              I have read this. I have {confirming.durationMin} minutes and will stay on this page until I submit.
            </label>
            {startError && <p className="is-missed-text space-above" role="alert">{startError}</p>}
            <div className="row end space-above">
              <button className="btn" onClick={() => setConfirming(null)} disabled={busy}>Not now</button>
              <button className="btn btn-primary" onClick={start} disabled={!agreed || busy}>{busy ? 'Starting...' : 'Start PKT'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The PKT itself: questions, the countdown, and the rule that leaving the page submits it. */
function PktAttempt({ attempt, getIdToken, onDone }: { attempt: PktAttemptDTO; getIdToken: () => Promise<string>; onDone: (r: PktResult | null, message?: string) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>(attempt.answers || {});
  const [left, setLeft] = useState(() => Math.max(0, Math.round((Date.parse(attempt.endsAt) - Date.now()) / 1000)));
  const [sending, setSending] = useState(false);
  // An in-page "are you sure" (a browser dialog would take the focus away and count as leaving the page)
  const [askSubmit, setAskSubmit] = useState(false);
  const answersRef = useRef(answers);
  const doneRef = useRef(false);
  const saveTimer = useRef<number | null>(null);
  answersRef.current = answers;
  const mountedRef = useRef(false);
  /** The submit has failed at least once and is being tried again */
  const [waiting, setWaiting] = useState(false);
  const tryNow = useRef<(() => void) | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  // The test ends here, once: the answers are fixed, kept in this browser, and sent until the server confirms them
  const send = useCallback(
    async (reason: PktEndReason) => {
      if (doneRef.current) return;
      doneRef.current = true;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      setSending(true);
      const kept: SavedPkt = { agent: attempt.agent, pktId: attempt.pkt.id, topic: attempt.pkt.topic, answers: answersRef.current, reason };
      savePkt(kept);
      for (let tries = 1; ; tries++) {
        const out = await sendPkt(getIdToken, kept);
        if (out.kind !== 'retry') {
          // 403: someone else is signed in by now. The answers stay here for the agent who gave them
          if (out.kind === 'done' || out.status !== 403) clearSavedPkt(kept.agent, kept.pktId);
          onDoneRef.current(out.kind === 'done' ? out.result : null, out.kind === 'refused' ? out.message : undefined);
          return;
        }
        // Left the Trainings tab: the kept answers are sent when it is opened again
        if (!mountedRef.current && tries >= 3) return;
        setWaiting(true);
        await new Promise<void>((next) => {
          const t = window.setTimeout(next, Math.min(8000, 1000 * 2 ** (tries - 1)));
          tryNow.current = () => {
            window.clearTimeout(t);
            next();
          };
        });
      }
    },
    [attempt, getIdToken]
  );
  useEffect(() => {
    const online = () => tryNow.current?.();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, []);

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
    if (doneRef.current) return;
    const next = { ...answersRef.current, [String(qNo)]: v };
    answersRef.current = next;
    setAnswers(next);
    savePkt({ agent: attempt.agent, pktId: attempt.pkt.id, topic: attempt.pkt.topic, answers: next, reason: null });
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      rosterApi(getIdToken, 'PUT', `/api/trainings/${attempt.pkt.id}/answers`, { answers: answersRef.current }).catch(() => undefined);
    }, 800);
  };

  const answered = attempt.questions.filter((q) => (answers[String(q.qNo)] || '').trim()).length;
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');
  return (
    <div className="stack">
      <div className="panel pkt-bar row">
        <div>
          <p className="note">PKT {attempt.pkt.id}</p>
          <p className="strong">{attempt.pkt.topic}</p>
        </div>
        <span className="note">{answered} of {attempt.questions.length} answered</span>
        <span className={`tag timer push ${left <= 60 ? 'tag-bad' : ''}`} aria-label="Time left">
          <Clock className="icon" /> {mm}:{ss}
        </span>
        {sending ? (
          <span className="strong">Submitting...</span>
        ) : askSubmit ? (
          <span className="row">
            <span className="strong">
              {attempt.questions.length - answered ? `${attempt.questions.length - answered} not answered. ` : ''}Submit now? Answers cannot be changed after this.
            </span>
            <button className="btn btn-primary" onClick={() => send('submitted')}>Yes, submit</button>
            <button className="btn" onClick={() => setAskSubmit(false)}>Keep going</button>
          </span>
        ) : (
          <button className="btn btn-primary" onClick={() => setAskSubmit(true)}>
            Submit
          </button>
        )}
        {waiting ? (
          <div className="notice notice-block notice-warning row" role="alert">
            <span>Your answers have not reached the server yet. They are kept on this device and sent again by themselves. Keep this page open and check your connection.</span>
            <button className="btn" onClick={() => tryNow.current?.()}>Try now</button>
          </div>
        ) : (
          <p className="is-warn-text">Stay on this page. Leaving it submits the PKT straight away.</p>
        )}
      </div>
      <fieldset disabled={sending} className="stack">

      {attempt.questions.map((q) => (
        <div key={q.qNo} className={CARD}>
          <p className="strong">
            <span className="muted">{q.qNo}.</span>{' '}
            {q.question}
          </p>
          {q.kind === 'MCQ' ? (
            <div className="cols-2 space-above">
              {q.options.map((o, i) => {
                const v = String(i + 1);
                const on = answers[String(q.qNo)] === v;
                return (
                  <label key={i} className="choice">
                    <input type="radio" name={`q${q.qNo}`} checked={on} onChange={() => setAnswer(q.qNo, v)} />
                    <span>{o}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <textarea
              className="input input-wide input-area space-above"
              placeholder="Write your answer here"
              value={answers[String(q.qNo)] || ''}
              maxLength={5000}
              onChange={(e) => setAnswer(q.qNo, e.target.value)}
              aria-label={`Answer to question ${q.qNo}`}
            />
          )}
        </div>
      ))}
      </fieldset>
    </div>
  );
}
