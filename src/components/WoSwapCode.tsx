import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, KeyRound } from 'lucide-react';
import { RosterSwapDTO, RosterTotpResponse, SwapOptionDTO, dayLabel } from '../shared/roster';
import { newRequestId, rosterApi } from '../utils/rosterApi';
import { CARD } from './MetricTile';

const field = 'w-full border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-3 py-1.5 text-xs';
const label = 'block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1';
const primary = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-900 text-white dark:bg-accent dark:text-on-accent disabled:opacity-50 disabled:cursor-not-allowed';
const outline = 'px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover disabled:opacity-50';
const title = 'text-sm font-bold text-slate-950 dark:text-fg flex items-center gap-2';

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);

function CodeInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <input
      id={id}
      value={value}
      onChange={(e) => onChange(digits(e.target.value))}
      inputMode="numeric"
      autoComplete="off"
      placeholder="6 digits"
      className={`${field} !text-base font-mono tracking-[0.3em]`}
    />
  );
}

function Message({ message }: { message: { ok: boolean; text: string } | null }) {
  if (!message) return null;
  return (
    <p role="status" className={`mt-3 text-xs font-semibold ${message.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}`}>
      {message.text}
    </p>
  );
}

/** The setup QR code, drawn in the browser: the key in it is never sent to any other service. */
function SetupQr({ url }: { url: string }) {
  const [image, setImage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setImage(null);
    setFailed(false);
    import('qrcode')
      .then((m) => m.default.toDataURL(url, { width: 440, margin: 2, errorCorrectionLevel: 'M' }))
      .then((data) => live && setImage(data))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [url]);

  if (failed) return <p className="font-semibold text-rose-600 dark:text-rose-300">The QR code could not be shown. Use the setup key below.</p>;
  // white behind it in both themes, so the camera can read it
  return (
    <div className="w-[220px] h-[220px] mx-auto rounded-lg bg-white border border-slate-200 dark:border-line overflow-hidden">
      {image && <img src={image} alt="QR code to scan with Google Authenticator" width={220} height={220} />}
    </div>
  );
}

/** The key as text, for an agent who cannot scan (usually because the dashboard is open on the phone itself). */
function SetupKey({ secret }: { secret: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch (_err) {
      setCopied(false);
    }
  };
  return (
    <details className="rounded-lg border border-slate-200 dark:border-line px-3 py-2">
      <summary className="cursor-pointer font-semibold">Cannot scan, or using the dashboard on this phone?</summary>
      <ol className="list-decimal pl-4 mt-2 space-y-1">
        <li>Copy the key below.</li>
        <li>In Google Authenticator, tap <strong>+</strong>, then <strong>Enter a setup key</strong>.</li>
        <li>Account name: <strong>TSC Roster</strong>. Paste the key. Type of key: <strong>Time based</strong>. Tap <strong>Add</strong>.</li>
        <li>Come back here and enter the 6 digits in the box below.</li>
      </ol>
      <p className="mt-2 font-mono text-sm font-bold text-slate-950 dark:text-fg break-words select-all rounded-lg bg-slate-100 dark:bg-raised px-3 py-2">
        {secret.match(/.{1,4}/g)!.join(' ')}
      </p>
      <button type="button" onClick={copy} className={`${outline} mt-2`}>Copy key</button>
      {copied !== null && <span role="status" className="ml-2 font-semibold">{copied ? 'Copied.' : 'Could not copy. Select the key and copy it.'}</span>}
    </details>
  );
}

/** An agent's WO Swap section (the colleague types or reads out their code here) and their own code setup. */
export function WoSwapCards({ getIdToken, version, needsTl, onSwapped }: { getIdToken: () => Promise<string>; version: unknown; needsTl?: boolean; onSwapped: () => void }) {
  const [options, setOptions] = useState<SwapOptionDTO[] | null>(null);
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  const [day, setDay] = useState('');
  const [partner, setPartner] = useState('');
  const [give, setGive] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [setup, setSetup] = useState<{ secret: string; url: string } | null>(null);
  const [setupCode, setSetupCode] = useState('');
  const [setupMessage, setSetupMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, t] = await Promise.all([
        rosterApi<{ options: SwapOptionDTO[] }>(getIdToken, 'GET', '/api/roster/swap-options'),
        rosterApi<RosterTotpResponse>(getIdToken, 'GET', '/api/roster/totp'),
      ]);
      setOptions(o.options);
      setEnrolled(Boolean(t.enrolled));
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Could not load the swap options.' });
    }
  }, [getIdToken]);

  // `version` changes whenever the roster is reloaded, so a new or cancelled weekly off shows up here
  useEffect(() => {
    load();
  }, [load, version]);

  const days = [...new Set((options || []).map((o) => o.day))].sort();
  const onDay = (options || []).filter((o) => o.day === day);
  const colleagues = [...new Map(onDay.map((o) => [o.entryId, o])).values()];
  const mine = onDay.filter((o) => o.entryId === partner);
  const chosen = mine.find((o) => o.myEntryId === give) || (mine.length === 1 ? mine[0] : undefined);

  const pickDay = (d: string) => {
    setDay(d);
    setPartner('');
    setGive('');
    setCode('');
    setMessage(null);
  };

  const confirmSwap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true);
    setMessage(null);
    try {
      const { swap } = await rosterApi<{ swap: RosterSwapDTO }>(getIdToken, 'POST', '/api/roster/swaps/with-code', { myEntryId: chosen.myEntryId, partnerEntryId: chosen.entryId, code, requestId: newRequestId() });
      pickDay('');
      setMessage({
        ok: true,
        text: swap.status === 'awaiting_tl'
          ? `Sent to your TL. Your weekly off stays on ${dayLabel(chosen.myDay)} until they approve.`
          : `Swapped. Your weekly off is now on ${dayLabel(chosen.day)}, and ${chosen.agentName} has ${dayLabel(chosen.myDay)}.`,
      });
      onSwapped();
    } catch (err: any) {
      setCode('');
      setMessage({ ok: false, text: err?.message || 'The swap did not go through.' });
    } finally {
      setBusy(false);
    }
  };

  const startSetup = async () => {
    setSetupMessage(null);
    try {
      setSetup(await rosterApi<{ secret: string; url: string }>(getIdToken, 'POST', '/api/roster/totp/setup', {}));
      setSetupCode('');
    } catch (err: any) {
      setSetupMessage({ ok: false, text: err?.message || 'Could not start the setup.' });
    }
  };

  const finishSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetupMessage(null);
    try {
      await rosterApi(getIdToken, 'POST', '/api/roster/totp/confirm', { code: setupCode });
      setSetup(null);
      setEnrolled(true);
      setSetupMessage({ ok: true, text: 'Your code is set up.' });
    } catch (err: any) {
      setSetupCode('');
      setSetupMessage({ ok: false, text: err?.message || 'That code did not work.' });
    }
  };

  return (
    <>
      <div className={CARD}>
        <h3 className={`${title} mb-1`}>
          <ArrowLeftRight className="w-4 h-4" /> WO Swap
        </h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">
          Agree it with your colleague first. Pick their day and name, then enter the code from their Google Authenticator. {needsTl ? 'Your TL then approves the swap.' : 'The swap happens at once.'}
        </p>
        {options === null ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Loading...</p>
        ) : days.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Nothing to swap right now. You need a confirmed weekly off, and a colleague of your caller type, location and TL with one on another day of the same week.
          </p>
        ) : (
          <form onSubmit={confirmSwap} className="space-y-3">
            <div>
              <label htmlFor="swap-day" className={label}>1. Day you want off</label>
              <select id="swap-day" value={day} onChange={(e) => pickDay(e.target.value)} className={field}>
                <option value="">Select a day</option>
                {days.map((d) => (
                  <option key={d} value={d}>{dayLabel(d)}</option>
                ))}
              </select>
            </div>
            {day && (
              <div>
                <label htmlFor="swap-agent" className={label}>2. Colleague who has it</label>
                <select id="swap-agent" value={partner} onChange={(e) => { setPartner(e.target.value); setGive(''); setCode(''); setMessage(null); }} className={field}>
                  <option value="">Select a colleague</option>
                  {colleagues.map((c) => (
                    <option key={c.entryId} value={c.entryId} disabled={!c.ready}>
                      {c.agentName}{c.ready ? '' : ' (code not set up)'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {mine.length > 1 && (
              <div>
                <label htmlFor="swap-give" className={label}>Which of your weekly offs do you give them?</label>
                <select id="swap-give" value={give} onChange={(e) => setGive(e.target.value)} className={field}>
                  <option value="">Select your day</option>
                  {mine.map((m) => (
                    <option key={m.myEntryId} value={m.myEntryId}>{dayLabel(m.myDay)}</option>
                  ))}
                </select>
              </div>
            )}
            {chosen && (
              <div className="rounded-lg border border-slate-200 dark:border-line p-3 space-y-2">
                <p className="text-xs text-slate-800 dark:text-fg">
                  You get <strong>{dayLabel(chosen.day)}</strong>. {chosen.agentName} gets <strong>{dayLabel(chosen.myDay)}</strong>.
                </p>
                <label htmlFor="swap-code" className={label}>3. {chosen.agentName}'s code</label>
                <CodeInput id="swap-code" value={code} onChange={setCode} />
                <button type="submit" disabled={busy || code.length !== 6} className={primary}>
                  Confirm swap
                </button>
              </div>
            )}
          </form>
        )}
        <Message message={message} />
      </div>

      {enrolled !== null && (
        <div className={CARD}>
          <h3 className={`${title} mb-1`}>
            <KeyRound className="w-4 h-4" /> My swap code
          </h3>
          {enrolled ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Set up. When you agree to a swap, give your colleague the 6 digits showing under TSC Roster in Google Authenticator. Only share them for a swap you agreed to. Changed phones? Ask your TL to reset it.
            </p>
          ) : !setup ? (
            <>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                Set this up once so colleagues can swap with you. It takes about two minutes. You need your phone with Google Authenticator.
              </p>
              <button type="button" onClick={startSetup} className={primary}>Set up my code</button>
            </>
          ) : (
            <form onSubmit={finishSetup} className="space-y-3 text-xs text-slate-700 dark:text-slate-300">
              <ol className="list-decimal pl-4 space-y-1">
                <li>On your phone, install <strong>Google Authenticator</strong> (by Google LLC) from the Play Store or the App Store.</li>
                <li>Open it and tap <strong>+</strong>, then <strong>Scan a QR code</strong>. Allow the camera if asked.</li>
                <li>Point the phone at this code. An entry named <strong>TSC Roster</strong> appears with 6 digits.</li>
              </ol>
              <SetupQr url={setup.url} />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Do not photograph or share this code or key. Started again? Delete the older TSC Roster entry in Google Authenticator first.
              </p>
              <SetupKey secret={setup.secret} />
              <label htmlFor="setup-code" className={label}>4. Enter the 6 digits showing under TSC Roster now</label>
              <CodeInput id="setup-code" value={setupCode} onChange={setSetupCode} />
              <div className="flex gap-2">
                <button type="submit" disabled={setupCode.length !== 6} className={primary}>Confirm</button>
                <button type="button" onClick={() => setSetup(null)} className={outline}>Close</button>
              </div>
            </form>
          )}
          <Message message={setupMessage} />
        </div>
      )}
    </>
  );
}

/** For a TL or manager: who has set up a code, with a reset for a changed or lost phone. */
export function SwapCodeResetCard({ getIdToken }: { getIdToken: () => Promise<string> }) {
  const [data, setData] = useState<RosterTotpResponse | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await rosterApi<RosterTotpResponse>(getIdToken, 'GET', '/api/roster/totp'));
    } catch (_err) {
      setData(null); // the card is simply not shown
    }
  }, [getIdToken]);

  useEffect(() => {
    load();
  }, [load]);

  const reset = async (email: string, name: string) => {
    setMessage(null);
    try {
      await rosterApi(getIdToken, 'POST', '/api/roster/totp/reset', { agentEmail: email });
      setMessage({ ok: true, text: `Reset. ${name} can set up a new code now.` });
      setAsking(null);
      await load();
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Could not reset the code.' });
    }
  };

  if (!data?.available) return null;
  return (
    <div className={CARD}>
      <h3 className={`${title} mb-1`}>
        <KeyRound className="w-4 h-4" /> Swap codes
      </h3>
      <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">Agents who have set up their code. Reset one if they changed or lost their phone.</p>
      {!data.agents?.length ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">Nobody has set one up yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-line max-h-64 overflow-y-auto">
          {data.agents.map((a) => (
            <li key={a.email} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-fg">{a.name}</span>
              {asking === a.email ? (
                <span className="flex gap-2">
                  <button type="button" onClick={() => reset(a.email, a.name)} className={primary}>Yes, reset</button>
                  <button type="button" onClick={() => setAsking(null)} className={outline}>Keep</button>
                </span>
              ) : (
                <button type="button" onClick={() => setAsking(a.email)} className={outline}>Reset</button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Message message={message} />
    </div>
  );
}
