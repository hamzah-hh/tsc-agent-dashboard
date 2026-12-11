import React, { useState } from 'react';
import { CalendarDays, Plus, Trash2 } from 'lucide-react';
import { AppConfig } from '../shared/types';
import { RosterApiError, rosterApi } from '../utils/rosterApi';

interface RosterSettingsProps {
  appConfig: AppConfig;
  getIdToken: () => Promise<string>;
  onConfigUpdated?: (newConfig: AppConfig) => void;
}

/** Super Admin: the rostering switch and the pilot teams (the TLs whose teams see it first; empty = everyone). */
export function RosterSettings({ appConfig, getIdToken, onConfigUpdated }: RosterSettingsProps) {
  const current = appConfig.roster || { enabled: false, pilotTeams: [] };
  const [enabled, setEnabled] = useState(current.enabled);
  const [pilot, setPilot] = useState(current.pilotTeams.join('\n'));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [holidays, setHolidays] = useState<Array<{ date: string; name: string }>>(() => (appConfig.optionalHolidays || []).map((h) => ({ ...h })));
  const [hMsg, setHMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const saveHolidays = async () => {
    setSaving(true);
    setHMsg(null);
    try {
      const list = holidays.filter((h) => h.date || h.name.trim()).map((h) => ({ date: h.date, name: h.name.trim() }));
      const out = await rosterApi<{ config: AppConfig }>(getIdToken, 'POST', '/api/admin/config', { optionalHolidays: list });
      onConfigUpdated?.(out.config);
      setHolidays((out.config.optionalHolidays || []).map((h) => ({ ...h })));
      setHMsg({ ok: true, text: `Saved ${list.length} optional holiday${list.length === 1 ? '' : 's'}.` });
    } catch (err: any) {
      setHMsg({ ok: false, text: err instanceof RosterApiError ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const pilotTeams = pilot.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
      const out = await rosterApi<{ config: AppConfig }>(getIdToken, 'POST', '/api/admin/config', { roster: { enabled, pilotTeams } });
      onConfigUpdated?.(out.config);
      setMsg({ ok: true, text: enabled ? (pilotTeams.length ? `On for ${pilotTeams.length} pilot team${pilotTeams.length === 1 ? '' : 's'}.` : 'On for every team.') : 'Switched off.' });
    } catch (err: any) {
      setMsg({ ok: false, text: err instanceof RosterApiError ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm">
      <div className="flex items-center gap-2 mb-1">
        <CalendarDays className="w-4 h-4 text-accent" />
        <h3 className="text-xs font-bold text-slate-800 dark:text-fg uppercase tracking-wider">Rostering (weekly offs and leave)</h3>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
        Off until you switch it on. With pilot teams listed, only the agents and TLs of those teams get the Roster tab; managers and Super Admins always do. Leave the list empty to open it to everyone.
      </p>
      <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-fg mb-3">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Rostering is on
      </label>
      <label htmlFor="roster-pilot" className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
        Pilot teams: the TL's official email, one per line
      </label>
      <textarea
        id="roster-pilot"
        rows={3}
        value={pilot}
        onChange={(e) => setPilot(e.target.value)}
        className="w-full max-w-md border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-3 py-2 text-xs font-mono"
        placeholder="tl.dighe@thesleepcompany.in"
      />
      <div className="mt-3 flex items-center gap-3">
        <button onClick={save} disabled={saving} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-900 text-white dark:bg-accent dark:text-on-accent disabled:opacity-50">
          {saving ? 'Saving...' : 'Save'}
        </button>
        {msg && <span className={`text-xs font-semibold ${msg.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{msg.text}</span>}
      </div>

      <div className="mt-6 border-t border-slate-200 dark:border-line pt-4">
        <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">Optional holidays (OH)</h4>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
          The only days an agent can ask for an optional holiday. Each agent may take 4 in a calendar year (nobody can add more); every request needs their TL's approval, and OH days do not use the team's daily places.
        </p>
        <div className="space-y-2 max-w-lg">
          {holidays.map((h, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="date"
                aria-label={`Holiday ${i + 1} date`}
                value={h.date}
                onChange={(e) => setHolidays(holidays.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))}
                className="border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-2 py-1 text-xs"
              />
              <input
                aria-label={`Holiday ${i + 1} name`}
                value={h.name}
                maxLength={60}
                placeholder="Name, e.g. Holi"
                onChange={(e) => setHolidays(holidays.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                className="flex-1 border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-2 py-1 text-xs"
              />
              <button type="button" aria-label={`Remove holiday ${i + 1}`} onClick={() => setHolidays(holidays.filter((_, j) => j !== i))} className="p-1 text-slate-400 hover:text-rose-600">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          {holidays.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">No optional holidays listed yet.</p>}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button type="button" onClick={() => setHolidays([...holidays, { date: '', name: '' }])} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-line text-slate-700 dark:text-fg-2">
            <Plus className="w-3.5 h-3.5" /> Add a holiday
          </button>
          <button onClick={saveHolidays} disabled={saving} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-900 text-white dark:bg-accent dark:text-on-accent disabled:opacity-50">
            Save holidays
          </button>
          {hMsg && <span className={`text-xs font-semibold ${hMsg.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{hMsg.text}</span>}
        </div>
      </div>
    </div>
  );
}
