import { SortTh } from './SortTh';
import { useSort } from '../utils/useSort';
import { useState, useEffect } from 'react';
import {
  Clock,
  RotateCcw,
  Check,
  Users,
  Timer,
  Settings2,
  AlertCircle,
} from 'lucide-react';
import { AppConfig } from '../shared/types';
import { soundFx } from '../utils/audio';
import { ExportCsvButton } from './ExportCsvButton';
import { csvName, csvStamp } from '../utils/csv';

interface LoginTrackerSettingsProps {
  appConfig?: AppConfig;
  getIdToken: () => Promise<string>;
  onConfigUpdated?: (newConfig: AppConfig) => void;
}

interface ActivityItem {
  agentEmail: string;
  date: string;
  amSecondsUsed: number;
  pmSecondsUsed: number;
  lastHeartbeatTime?: number;
  lastWindow?: 'AM' | 'PM';
  updatedAt: string;
}

export function LoginTrackerSettings({
  appConfig,
  getIdToken,
  onConfigUpdated,
}: LoginTrackerSettingsProps) {
  const currentTracker = appConfig?.loginTracker || {
    enabled: true,
    amWindowMinutes: 30,
    pmWindowMinutes: 30,
    timezone: 'Asia/Kolkata',
  };

  const [enabled, setEnabled] = useState<boolean>(currentTracker.enabled !== false);
  const [amMinutes, setAmMinutes] = useState<number>(currentTracker.amWindowMinutes || 30);
  const [pmMinutes, setPmMinutes] = useState<number>(currentTracker.pmWindowMinutes || 30);

  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [resettingEmail, setResettingEmail] = useState<string | null>(null);

  useEffect(() => {
    if (appConfig?.loginTracker) {
      setEnabled(appConfig.loginTracker.enabled !== false);
      setAmMinutes(appConfig.loginTracker.amWindowMinutes || 30);
      setPmMinutes(appConfig.loginTracker.pmWindowMinutes || 30);
    }
  }, [appConfig]);

  const fetchActivities = async () => {
    setLoadingActivity(true);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/login-tracker/activity', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = await res.json();
        setActivities(json.activities || []);
      }
    } catch (e) {
      console.error('Failed to load login activity:', e);
    } finally {
      setLoadingActivity(false);
    }
  };

  useEffect(() => {
    fetchActivities();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setSaveMsg(null);
    try {
      soundFx.playPop();
      const token = await getIdToken();
      const res = await fetch('/api/admin/login-tracker', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          enabled,
          amWindowMinutes: Math.max(1, Math.round(amMinutes)),
          pmWindowMinutes: Math.max(1, Math.round(pmMinutes)),
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `HTTP ${res.status}`);
      }

      const json = await res.json();
      setSaveMsg({ type: 'ok', text: 'Login limits saved' });
      if (onConfigUpdated && json.config) {
        onConfigUpdated(json.config);
      }
    } catch (e: any) {
      setSaveMsg({ type: 'error', text: e?.message || 'Failed to update login limits.' });
    } finally {
      setSaving(false);
    }
  };

  const handleResetAgent = async (agentEmail: string) => {
    if (!confirm(`Reset today's recorded usage for ${agentEmail}? They will regain their full access window.`)) {
      return;
    }
    setResettingEmail(agentEmail);
    try {
      soundFx.playPop();
      const token = await getIdToken();
      const res = await fetch('/api/admin/login-tracker/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ agentEmail }),
      });
      if (res.ok) {
        await fetchActivities();
      }
    } catch (e) {
      console.error('Failed to reset usage:', e);
    } finally {
      setResettingEmail(null);
    }
  };

  const sort = useSort(activities, {
    email: (a) => a.agentEmail,
    am: (a) => a.amSecondsUsed || 0,
    pm: (a) => a.pmSecondsUsed || 0,
    beat: (a) => a.updatedAt,
  });

  return (
    <div className="panel">
      <div className="row between rule-below space-below">
        <div>
          <div className="row">
            <Timer className="icon" />
            <h2>
              Agent Login Tracker & Time-Boxed Access
            </h2>
          </div>
          <p className="note">
            Controls daily active login limits for Agents. Split automatically into two distinct half-day windows (AM: 12:00 AM–11:59 AM IST, PM: 12:00 PM–11:59 PM IST).
          </p>
        </div>

        <div className="row">
          <span className="tag tag-info">
            <Clock className="icon" />
            Asia/Kolkata (IST)
          </span>
        </div>
      </div>

      {/* Main Settings Form */}
      <div className="cols-3 space-below">
        {/* Toggle Card */}
        <div className="well stack-tight">
          <div>
            <span className="note line">
              Time-Boxing Enforcement
            </span>
            <p className="note space-below">
              When enabled, callers are automatically logged out once their session minutes for the current half-day window run out.
            </p>
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span className="strong">
              {enabled ? 'Enforced (Active)' : 'Disabled (Unlimited Access)'}
            </span>
          </label>
        </div>

        {/* AM Window Limit */}
        <div className="well">
          <div className="row between">
            <span className="note">
              AM Window Limit
            </span>
            <span className="strong">
              12:00 AM – 11:59 AM
            </span>
          </div>
          <p className="note space-below">
            Maximum active session minutes allowed for morning shifts.
          </p>
          <div className="row">
            <input
              type="number"
              min={1}
              max={720}
              value={amMinutes}
              onChange={(e) => setAmMinutes(Math.max(1, parseInt(e.target.value || '1', 10)))}
              disabled={!enabled}
              className="input input-short"
            />
            <span className="strong">Minutes</span>
          </div>
        </div>

        {/* PM Window Limit */}
        <div className="well">
          <div className="row between">
            <span className="note">
              PM Window Limit
            </span>
            <span className="strong">
              12:00 PM – 11:59 PM
            </span>
          </div>
          <p className="note space-below">
            Maximum active session minutes allowed for afternoon / evening shifts.
          </p>
          <div className="row">
            <input
              type="number"
              min={1}
              max={720}
              value={pmMinutes}
              onChange={(e) => setPmMinutes(Math.max(1, parseInt(e.target.value || '1', 10)))}
              disabled={!enabled}
              className="input input-short"
            />
            <span className="strong">Minutes</span>
          </div>
        </div>
      </div>

      {/* Summary Note & Save Button */}
      <div className="notice notice-block row between space-below">
        <div className="row top">
          <Settings2 className="icon" />
          <div>
            <strong>Active Rule:</strong> Each caller receives <strong>{amMinutes} minutes</strong> during the AM window and a separate <strong>{pmMinutes} minutes</strong> during the PM window (<strong>{amMinutes + pmMinutes} minutes/day</strong> total). Time is tracked only while the user is actively connected. Team Leaders, Managers, and Super Admins are exempt.
          </div>
        </div>

        <button
          onClick={handleSave}
          disabled={saving}
          className="btn btn-primary"
        >
          {saving ? 'Saving...' : 'Save Login Limits'}
        </button>
      </div>

      {saveMsg && (
        <div
          className={`notice notice-block row space-below ${
            saveMsg.type === 'ok'
              ? 'notice-good'
              : 'notice-danger'
          }`}
        >
          {saveMsg.type === 'ok' ? (
            <Check className="icon is-good-text" />
          ) : (
            <AlertCircle className="icon is-missed-text" />
          )}
          <span>{saveMsg.text}</span>
        </div>
      )}

      {/* Active Callers Today Ledger */}
      <div>
        <div className="row between rule-below">
          <div className="row">
            <Users className="icon" />
            <span className="note">
              Today's Caller Session Activity
            </span>
          </div>

          <div className="row">
            <ExportCsvButton
              filename={csvName('login_activity', csvStamp())}
              disabled={activities.length === 0}
              getRows={() => [
                ['Caller Email', 'AM Used (min)', 'AM Limit (min)', 'PM Used (min)', 'PM Limit (min)', 'Last Heartbeat'],
                ...activities.map((a) => [a.agentEmail, Math.round((a.amSecondsUsed || 0) / 60), amMinutes, Math.round((a.pmSecondsUsed || 0) / 60), pmMinutes, a.updatedAt || '']),
              ]}
            />
            <button
              onClick={fetchActivities}
              disabled={loadingActivity}
              className="link"
              title="Refresh active callers"
            >
              <RotateCcw className={`icon ${loadingActivity ? 'icon-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {activities.length === 0 ? (
          <div className="center note">
            No caller login activity recorded yet today.
          </div>
        ) : (
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={sort} k="email">Caller Email</SortTh>
                  <SortTh sort={sort} k="am">AM Used / Limit</SortTh>
                  <SortTh sort={sort} k="pm">PM Used / Limit</SortTh>
                  <SortTh sort={sort} k="beat">Last Heartbeat</SortTh>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {sort.sorted.map((a) => {
                  const amUsedMin = Math.round((a.amSecondsUsed || 0) / 60);
                  const pmUsedMin = Math.round((a.pmSecondsUsed || 0) / 60);
                  const isAmExhausted = (a.amSecondsUsed || 0) >= amMinutes * 60;
                  const isPmExhausted = (a.pmSecondsUsed || 0) >= pmMinutes * 60;

                  return (
                    <tr key={a.agentEmail}>
                      <td className="strong">
                        {a.agentEmail}
                      </td>
                      <td>
                        <span
                          className={`tag ${
                            isAmExhausted
                              ? 'tag-bad'
                              : ''
                          }`}
                        >
                          {amUsedMin}m / {amMinutes}m
                        </span>
                      </td>
                      <td>
                        <span
                          className={`tag ${
                            isPmExhausted
                              ? 'tag-bad'
                              : ''
                          }`}
                        >
                          {pmUsedMin}m / {pmMinutes}m
                        </span>
                      </td>
                      <td className="muted">
                        {a.updatedAt ? new Date(a.updatedAt).toLocaleTimeString('en-IN') : '—'}
                      </td>
                      <td>
                        <button
                          onClick={() => handleResetAgent(a.agentEmail)}
                          disabled={resettingEmail === a.agentEmail}
                          className="btn"
                        >
                          {resettingEmail === a.agentEmail ? 'Resetting...' : 'Reset Usage'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
