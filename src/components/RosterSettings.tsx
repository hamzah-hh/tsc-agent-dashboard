import { useState } from 'react';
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
    <div className="panel">
      <div className="row">
        <CalendarDays className="icon" />
        <h3>Rostering (weekly offs and leave)</h3>
      </div>
      <p className="note space-below">
        Off until you switch it on. With pilot teams listed, only the agents and TLs of those teams get the Roster tab; managers and Super Admins always do. Leave the list empty to open it to everyone.
      </p>
      <label className="row space-below">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Rostering is on
      </label>
      <label htmlFor="roster-pilot" className="field-label">
        Pilot teams: the TL's official email, one per line
      </label>
      <textarea
        id="roster-pilot"
        rows={3}
        value={pilot}
        onChange={(e) => setPilot(e.target.value)}
        className="input input-wide input-area"
        placeholder="tl.dighe@thesleepcompany.in"
      />
      <div className="row space-above">
        <button onClick={save} disabled={saving} className="btn btn-primary">
          {saving ? 'Saving...' : 'Save'}
        </button>
        {msg && <span className={msg.ok ? 'is-good-text' : 'is-missed-text'}>{msg.text}</span>}
      </div>

      <div className="rule-above space-above">
        <h4>Optional holidays (OH)</h4>
        <p className="note space-below">
          The only days an agent can ask for an optional holiday. Each agent may take 4 in a calendar year (nobody can add more); every request needs their TL's approval, and OH days do not use the team's daily places.
        </p>
        <div className="stack-tight">
          {holidays.map((h, i) => (
            <div key={i} className="row">
              <input
                type="date"
                aria-label={`Holiday ${i + 1} date`}
                value={h.date}
                onChange={(e) => setHolidays(holidays.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))}
                className="input"
              />
              <input
                aria-label={`Holiday ${i + 1} name`}
                value={h.name}
                maxLength={60}
                placeholder="Name, e.g. Holi"
                onChange={(e) => setHolidays(holidays.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                className="input input-wide"
              />
              <button type="button" aria-label={`Remove holiday ${i + 1}`} onClick={() => setHolidays(holidays.filter((_, j) => j !== i))} className="btn btn-icon">
                <Trash2 className="icon" />
              </button>
            </div>
          ))}
          {holidays.length === 0 && <p className="note">No optional holidays listed yet.</p>}
        </div>
        <div className="row space-above">
          <button type="button" onClick={() => setHolidays([...holidays, { date: '', name: '' }])} className="btn">
            <Plus className="icon" /> Add a holiday
          </button>
          <button onClick={saveHolidays} disabled={saving} className="btn btn-primary">
            Save holidays
          </button>
          {hMsg && <span className={hMsg.ok ? 'is-good-text' : 'is-missed-text'}>{hMsg.text}</span>}
        </div>
      </div>
    </div>
  );
}
