import { SortTh } from './SortTh';
import { DateRangeFilter, inDateRange, useDateRange } from './DateRangeFilter';
import { useSort } from '../utils/useSort';
import React, { useState, useEffect } from 'react';
import * as XLSX from 'xlsx';
import {
  Activity,
  CheckCircle2,
  XCircle,
  Upload,
  Database,
  Trash2,
  RefreshCw,
  AlertTriangle,
  Play,
  FileSpreadsheet,
  Clock,
  ShieldCheck,
  UserCheck,
  ShieldAlert,
  Flame,
  Rocket,
  TestTube,
  Copy,
  Check,
  Code,
  Link,
  Globe,
  ExternalLink,
  DownloadCloud,
  CheckCircle,
} from 'lucide-react';
import { testCases } from '../shared/incentive.testcases';
import { AppConfig, Cycle, RawMainRow, RawQualityRow, SyncLogRecord } from '../shared/types';
import { normalizeEmail } from '../shared/incentive';
import { generateDummyData } from '../shared/dummyData';
import { reloadPage } from '../utils/reload';
import { authorizeGoogleSheets, getCachedSheetsToken } from '../shared/sheets-auth';
import {
  fetchGoogleSpreadsheetData,
  GoogleSheetFetchResult,
} from '../shared/sheets-service';
import { LoginTrackerSettings } from './LoginTrackerSettings';
import { RosterSettings } from './RosterSettings';
import { CycleSettings } from './CycleSettings';
import { PushTestSettings } from './PushTestSettings';

const istDay = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

interface TestCenterProps {
  userEmail: string;
  getIdToken: () => Promise<string>;
  /** config/app.testMode. In live mode the demo tools are hidden; the rest of the console stays. */
  testMode: boolean;
}

interface ReadinessCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
}

/**
 * The Super Admin console (the "Admin" tab): go-live readiness and the Live / Test switch, health check,
 * calculation tests, Excel import, roles, sync logs, and (only in test mode) the demo tools.
 */
export const TestCenter: React.FC<TestCenterProps> = ({ userEmail, getIdToken, testMode }) => {
  // 1. Health check state
  const [healthStatus, setHealthStatus] = useState<{
    loading: boolean;
    result?: 'ok' | 'error';
    message?: string;
  }>({ loading: false });

  // 2. Calculation tests state
  const [testResults, setTestResults] = useState<
    Array<{
      id: number;
      description: string;
      passed: boolean;
      expected: string;
      actual: string;
    }>
  >([]);
  const [testsRan, setTestsRan] = useState(false);

  // 3. Import file state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileStats, setFileStats] = useState<{
    mainCount: number;
    qualityCount: number;
    revenueCount?: number;
    leaderMappingCount?: number;
    excludedAgentsCount?: number;
    mainRows: RawMainRow[];
    qualityRows: RawQualityRow[];
    revenueRows?: any[];
    leaderMappingRows?: any[];
    excludedAgentsRows?: any[];
    // Clean layout workbook (Agents, Orders, Visits, Dialer, PreSales, Quality tabs)
    cleanTabs?: Record<string, any[]>;
  } | null>(null);
  const [importStatus, setImportStatus] = useState<{
    loading: boolean;
    result?: 'ok' | 'error';
    summary?: any;
    error?: string;
  }>({ loading: false });
  const [copiedScript, setCopiedScript] = useState(false);

  // Google Sheets Direct Connect state
  const [googleSheetUrl, setGoogleSheetUrl] = useState(
    'https://docs.google.com/spreadsheets/d/1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk/edit?usp=sharing'
  );
  const [hasSheetsToken, setHasSheetsToken] = useState<boolean>(Boolean(getCachedSheetsToken()));
  const [sheetsFetching, setSheetsFetching] = useState(false);
  const [sheetsConnectLoading, setSheetsConnectLoading] = useState(false);
  const [sheetFetchResult, setSheetFetchResult] = useState<GoogleSheetFetchResult | null>(null);
  const [sheetFetchError, setSheetFetchError] = useState<string | null>(null);
  const [savingDefaultUrl, setSavingDefaultUrl] = useState(false);
  const [activeImportTab, setActiveImportTab] = useState<'googleSheets' | 'fileUpload'>('googleSheets');

  // 4. Demo users state. The 3 demo users are 1 HO Caller, 1 Store Caller and 1 Pre Sales agent.
  // A blank login email gets a placeholder that nobody can sign in with; a Super Admin can still
  // open the demo user from the Team view.
  const [dummyForm, setDummyForm] = useState({
    hoEmail: '',
    storeEmail: '',
    preSalesEmail: '',
    tlDigheEmail: '',
    tlAndheriEmail: '',
    managerEmail: '',
    dataUpTo: '2026-11-15',
  });
  const [newManagerInput, setNewManagerInput] = useState('');
  const [savingManagers, setSavingManagers] = useState(false);
  const [managerSaveMsg, setManagerSaveMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [dummyStatus, setDummyStatus] = useState<{
    loading: boolean;
    result?: 'ok' | 'error';
    summary?: any;
  }>({ loading: false });

  // 5. Clear test data state
  const [clearStatus, setClearStatus] = useState<{
    loading: boolean;
    result?: string;
  }>({ loading: false });

  // 6. Sync logs state
  const [syncLogs, setSyncLogs] = useState<SyncLogRecord[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  // Active config and cycle data
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const [cycle, setCycle] = useState<Cycle | null>(null);

  // Go-live readiness and the Live / Test switch
  const [readiness, setReadiness] = useState<{ checks: ReadinessCheck[] } | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [readinessError, setReadinessError] = useState<string | null>(null);
  const [modeSaving, setModeSaving] = useState(false);
  const [modeMsg, setModeMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadReadiness = async () => {
    setReadinessLoading(true);
    setReadinessError(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/readiness', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setReadiness(data);
    } catch (e: any) {
      setReadinessError(e?.message || 'Could not run the readiness check');
    } finally {
      setReadinessLoading(false);
    }
  };

  const switchMode = async (nextTestMode: boolean) => {
    const question = nextTestMode
      ? 'Switch back to TEST mode?\n\nThe demo tools open again, and any demo users you create are visible to everyone until you switch to Live again. Real agent data is not changed.'
      : 'Switch to LIVE mode?\n\nDemo users are hidden from everyone except you, the leaderboards are rebuilt without them, and the demo tools close. Real agent data is not changed.';
    if (!confirm(question)) return;
    setModeSaving(true);
    setModeMsg(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ testMode: nextTestMode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      // The session (and every screen) reads the mode at sign-in, so reload to pick up the new mode
      reloadPage();
    } catch (e: any) {
      setModeMsg({ type: 'error', text: e?.message || 'Could not change the mode' });
      setModeSaving(false);
    }
  };

  const handleAddManager = async () => {
    if (!newManagerInput.trim() || !appConfig) return;
    const emailToAdd = normalizeEmail(newManagerInput);
    if (!emailToAdd) return;
    const current = appConfig.managers || [];
    if (current.map(normalizeEmail).includes(emailToAdd)) {
      setManagerSaveMsg({ type: 'error', text: `${emailToAdd} is already in the managers list.` });
      return;
    }
    const updated = [...current, emailToAdd];
    setSavingManagers(true);
    setManagerSaveMsg(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ managers: updated }),
      });
      if (res.ok) {
        setAppConfig({ ...appConfig, managers: updated });
        setNewManagerInput('');
        setManagerSaveMsg({ type: 'ok', text: `${emailToAdd} now has Manager access` });
      } else {
        const d = await res.json();
        setManagerSaveMsg({ type: 'error', text: d.error || 'Failed to update managers' });
      }
    } catch (e: any) {
      setManagerSaveMsg({ type: 'error', text: e.message || 'Network error' });
    } finally {
      setSavingManagers(false);
    }
  };

  const handleRemoveManager = async (emailToRemove: string) => {
    if (!appConfig) return;
    const updated = (appConfig.managers || []).filter(
      (m) => normalizeEmail(m) !== normalizeEmail(emailToRemove)
    );
    setSavingManagers(true);
    setManagerSaveMsg(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ managers: updated }),
      });
      if (res.ok) {
        setAppConfig({ ...appConfig, managers: updated });
        setManagerSaveMsg({ type: 'ok', text: `Removed Manager access from ${emailToRemove}.` });
      } else {
        const d = await res.json().catch(() => ({}));
        setManagerSaveMsg({ type: 'error', text: d.error || 'Failed to update managers' });
      }
    } catch (e: any) {
      setManagerSaveMsg({ type: 'error', text: e.message || 'Network error' });
    } finally {
      setSavingManagers(false);
    }
  };

  // Fetch initial config & sync logs
  const loadConfigAndLogs = async () => {
    try {
      setLogsLoading(true);
      const token = await getIdToken();
      const [cfgRes, logsRes] = await Promise.all([
        fetch('/api/admin/config-cycle', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/admin/sync-logs', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (cfgRes.ok) {
        const data = await cfgRes.json();
        setAppConfig(data.appConfig);
        setCycle(data.cycle);
        if (data.appConfig) {
          if (data.appConfig.googleSpreadsheetUrl) {
            setGoogleSheetUrl(data.appConfig.googleSpreadsheetUrl);
          }
        }
        setHasSheetsToken(Boolean(getCachedSheetsToken()));
      }

      if (logsRes.ok) {
        const data = await logsRes.json();
        setSyncLogs(data.logs || []);
      }
    } catch (err) {
      console.error('Error loading config/logs:', err);
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    loadConfigAndLogs();
    loadReadiness();
  }, []);

  // 1. Run Health Check
  const runHealthCheck = async () => {
    setHealthStatus({ loading: true });
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      if (res.ok && data.status === 'ok') {
        setHealthStatus({
          loading: false,
          result: 'ok',
          message:
            data.storage === 'firestore'
              ? 'The server wrote a timestamp to Firestore and read it back.'
              : 'The server answered, but it is using a LOCAL store (DB_MODE=local), not Firestore.',
        });
      } else {
        setHealthStatus({
          loading: false,
          result: 'error',
          message: data.message || 'Health check returned error',
        });
      }
    } catch (err: any) {
      setHealthStatus({
        loading: false,
        result: 'error',
        message: err.message || 'Network error reaching /api/health',
      });
    }
  };

  // 2. Run Calculation Tests
  const runCalculationTests = () => {
    const results = testCases.map((tc) => {
      const outcome = tc.run();
      return {
        id: tc.id,
        description: tc.description,
        passed: outcome.passed,
        expected: outcome.expected,
        actual: outcome.actual,
      };
    });
    setTestResults(results);
    setTestsRan(true);
  };

  // 3. Google Sheets Direct Connect & File upload
  const handleAuthorizeSheets = async () => {
    setSheetsConnectLoading(true);
    setSheetFetchError(null);
    try {
      await authorizeGoogleSheets();
      setHasSheetsToken(true);
    } catch (err: any) {
      console.error('Google Sheets authorization error:', err);
      setSheetFetchError(err?.message || 'Failed to authorize Google Sheets.');
    } finally {
      setSheetsConnectLoading(false);
    }
  };

  const handleFetchGoogleSheet = async () => {
    if (!googleSheetUrl) {
      setSheetFetchError('Please provide a Google Sheets URL or Spreadsheet ID.');
      return;
    }
    const token = getCachedSheetsToken();
    if (!token) {
      try {
        await handleAuthorizeSheets();
      } catch {
        return;
      }
    }

    const activeToken = getCachedSheetsToken();
    if (!activeToken) {
      setSheetFetchError('Please authorize Google Sheets access first.');
      return;
    }

    setSheetsFetching(true);
    setSheetFetchError(null);
    try {
      const result = await fetchGoogleSpreadsheetData(googleSheetUrl, activeToken);
      setSheetFetchResult(result);
      setSelectedFile(null);
      setFileStats({
        mainCount: result.mainRows.length,
        qualityCount: result.qualityRows.length,
        revenueCount: result.revenueRows.length,
        mainRows: result.mainRows,
        qualityRows: result.qualityRows,
        revenueRows: result.revenueRows,
      });
    } catch (err: any) {
      console.error('Failed to fetch Google Sheet:', err);
      setSheetFetchError(err?.message || 'Error fetching Google Sheet.');
    } finally {
      setSheetsFetching(false);
    }
  };

  const saveDefaultSheetUrl = async () => {
    if (!googleSheetUrl) return;
    setSavingDefaultUrl(true);
    try {
      const token = await getIdToken();
      await fetch('/api/admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          googleSpreadsheetUrl: googleSheetUrl.trim(),
        }),
      });
      loadConfigAndLogs();
    } catch (err: any) {
      console.error('Failed to save default sheet URL:', err);
    } finally {
      setSavingDefaultUrl(false);
    }
  };

  // File upload & parsing with SheetJS
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile(file);
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target?.result as ArrayBuffer);
        // Keep Excel dates as serial numbers (no cellDates): the server turns them into the IST date.
        // With cellDates: true, SheetJS returns 18:29:50 UTC of the previous day for an IST midnight,
        // so every imported date shifted back by one day and the first cycle day was dropped.
        const workbook = XLSX.read(data, { type: 'array' });

        // Clean layout: an Agents tab. The six tabs are sent as they are; the server builds the daily rows.
        if (workbook.SheetNames.includes('Agents')) {
          const tabRows = (name: string) =>
            workbook.SheetNames.includes(name) ? (XLSX.utils.sheet_to_json(workbook.Sheets[name], { defval: '' }) as any[]) : [];
          // Diwali_Projection and every <Month><Year>_Projection tab
          const projectionTabs = workbook.SheetNames.filter((n) => /_Projection$/i.test(n));
          const cleanTabs = {
            agentsRows: tabRows('Agents'),
            ordersRows: tabRows('Orders'),
            visitsRows: tabRows('Visits'),
            dialerRows: tabRows('Dialer'),
            preSalesRows: tabRows('PreSales'),
            qualityRows: tabRows('Quality'),
            breaksRows: tabRows('Breaks'),
            targetsRows: tabRows('Targets'),
            // Report tabs only when the file has them: a missing tab must not empty the saved report
            ...(workbook.SheetNames.includes('Anirban_Ref') ? { cohortRows: tabRows('Anirban_Ref') } : {}),
            ...(workbook.SheetNames.includes('Anirban_Cohort_Reportv2') ? { cohortV2Rows: tabRows('Anirban_Cohort_Reportv2') } : {}),
            ...(workbook.SheetNames.includes('Company_DOD') ? { companyDodRows: tabRows('Company_DOD') } : {}),
            ...(projectionTabs.length ? { diwaliRows: projectionTabs.flatMap((n) => tabRows(n).map((r) => ({ ...r, Projection_Tab: n }))) } : {}),
            ...(workbook.SheetNames.includes('Business_Overview') ? { businessOverviewRows: tabRows('Business_Overview') } : {}),
          };
          setFileStats({ mainCount: 0, qualityCount: cleanTabs.qualityRows.length, mainRows: [], qualityRows: [], cleanTabs });
          return;
        }

        let mainRows: RawMainRow[] = [];
        let qualityRows: RawQualityRow[] = [];

        // Check for MainSheet
        if (workbook.SheetNames.includes('MainSheet')) {
          const sheet = workbook.Sheets['MainSheet'];
          mainRows = XLSX.utils.sheet_to_json(sheet, { defval: '' }) as RawMainRow[];
        }

        // Check for D-1_QualityAudit_Summary
        if (workbook.SheetNames.includes('D-1_QualityAudit_Summary')) {
          const qSheet = workbook.Sheets['D-1_QualityAudit_Summary'];
          qualityRows = XLSX.utils.sheet_to_json(qSheet, { defval: '' }) as RawQualityRow[];
        }

        // Check for Revenue sheet (optional, supports DoD_AgentRevenue, Revenue, ChannelRevenue, TeamRevenue)
        const revenueSheetName = workbook.SheetNames.find(
          (n) => n.toLowerCase().includes('dod_agentrevenue') || n.toLowerCase().includes('revenue') || n.toLowerCase().includes('channel')
        );
        let revenueRows: any[] = [];
        if (revenueSheetName) {
          const rSheet = workbook.Sheets[revenueSheetName];
          revenueRows = XLSX.utils.sheet_to_json(rSheet, { defval: '' });
        }

        // Check for Leader_Mapping sheet (optional)
        const leaderMappingSheetName = workbook.SheetNames.find(
          (n) => n.toLowerCase().includes('leader_mapping') || n.toLowerCase().includes('leadermapping')
        );
        let leaderMappingRows: any[] = [];
        if (leaderMappingSheetName) {
          const lmSheet = workbook.Sheets[leaderMappingSheetName];
          leaderMappingRows = XLSX.utils.sheet_to_json(lmSheet, { defval: '' });
        }

        // Check for Excluded_Agents sheet (optional)
        const excludedAgentsSheetName = workbook.SheetNames.find(
          (n) => n.toLowerCase().includes('excluded_agents') || n.toLowerCase().includes('excludedagents')
        );
        let excludedAgentsRows: any[] = [];
        if (excludedAgentsSheetName) {
          const exSheet = workbook.Sheets[excludedAgentsSheetName];
          excludedAgentsRows = XLSX.utils.sheet_to_json(exSheet, { defval: '' });
        }

        setFileStats({
          mainCount: mainRows.length,
          qualityCount: qualityRows.length,
          revenueCount: revenueRows.length,
          leaderMappingCount: leaderMappingRows.length,
          excludedAgentsCount: excludedAgentsRows.length,
          mainRows,
          qualityRows,
          revenueRows,
          leaderMappingRows,
          excludedAgentsRows,
        });
      } catch (err: any) {
        alert('Failed to parse excel file: ' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const submitImport = async () => {
    if (!fileStats) return;
    setImportStatus({ loading: true });
    try {
      const token = await getIdToken();
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(fileStats.cleanTabs ? { ...fileStats.cleanTabs, source: 'import' } : {
          mainRows: fileStats.mainRows,
          qualityRows: fileStats.qualityRows,
          revenueRows: fileStats.revenueRows,
          leaderMappingRows: (fileStats as any).leaderMappingRows || [],
          excludedAgentsRows: (fileStats as any).excludedAgentsRows || [],
          source: 'import',
        }),
      });

      const data = await res.json();
      if (res.ok && data.result === 'ok') {
        setImportStatus({
          loading: false,
          result: 'ok',
          summary: data,
        });
        loadConfigAndLogs();
      } else {
        setImportStatus({
          loading: false,
          result: 'error',
          error: data.error || (data.warnings && data.warnings.join(', ')) || 'Import failed',
          summary: data,
        });
      }
    } catch (err: any) {
      setImportStatus({
        loading: false,
        result: 'error',
        error: err.message || 'Import error',
      });
    }
  };

  // 4. Create the 3 demo users through /api/import (source 'test'): 1 HO Caller, 1 Store Caller, 1 Pre Sales
  const createDemoUsers = async (): Promise<boolean> => {
    setDummyStatus({ loading: true });
    try {
      const startDate = cycle?.startDate || '2026-10-01';
      const endDate = dummyForm.dataUpTo || '2026-11-15';

      const { mainRows, qualityRows } = generateDummyData(startDate, endDate, {
        hoEmail: dummyForm.hoEmail,
        storeEmail: dummyForm.storeEmail,
        preSalesEmail: dummyForm.preSalesEmail,
        tlDigheEmail: dummyForm.tlDigheEmail,
        tlAndheriEmail: dummyForm.tlAndheriEmail,
      });

      const token = await getIdToken();
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          mainRows,
          qualityRows,
          source: 'test',
        }),
      });

      const data = await res.json();
      if (res.ok && data.result === 'ok') {
        if (dummyForm.managerEmail && dummyForm.managerEmail.trim()) {
          const mgrEmail = normalizeEmail(dummyForm.managerEmail);
          const currentMgrs = appConfig?.managers || [];
          if (!currentMgrs.map(normalizeEmail).includes(mgrEmail)) {
            const updatedMgrs = [...currentMgrs, mgrEmail];
            await fetch('/api/admin/config', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ managers: updatedMgrs }),
            });
            if (appConfig) setAppConfig({ ...appConfig, managers: updatedMgrs });
          }
        }

        setDummyStatus({
          loading: false,
          result: 'ok',
          summary: data,
        });
        loadConfigAndLogs();
        return true;
      }

      setDummyStatus({
        loading: false,
        result: 'error',
        summary: data,
      });
      return false;
    } catch (err: any) {
      setDummyStatus({
        loading: false,
        result: 'error',
        summary: { error: err.message },
      });
      return false;
    }
  };

  // Clear ALL test data, then create the 3 demo users again
  const resetDemoData = async () => {
    if (
      !confirm(
        'This deletes ALL test data (every record with isTest = true, and the test sync logs) and then creates the 3 demo users again. Real agents are not touched. Continue?'
      )
    ) {
      return;
    }
    setDummyStatus({ loading: true });
    try {
      const token = await getIdToken();
      const res = await fetch('/api/clear-test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setDummyStatus({
          loading: false,
          result: 'error',
          summary: { error: data.error || 'Failed to clear test data' },
        });
        return;
      }
      setClearStatus({
        loading: false,
        result: `Cleaned successfully: ${data.deletedAgents || 0} agents, ${data.deletedAccess || 0} access records, ${data.deletedSyncLogs || 0} test sync logs removed.`,
      });
    } catch (err: any) {
      setDummyStatus({ loading: false, result: 'error', summary: { error: err.message } });
      return;
    }
    await createDemoUsers();
  };

  // 5. Clear Test Data
  const clearTestData = async () => {
    if (!confirm('Are you sure you want to delete all isTest=true records in active cycle?')) {
      return;
    }
    setClearStatus({ loading: true });
    try {
      const token = await getIdToken();
      const res = await fetch('/api/clear-test', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (res.ok) {
        setClearStatus({
          loading: false,
          result: `Cleaned successfully: ${data.deletedAgents || 0} agents, ${data.deletedAccess || 0} access records, ${data.deletedSyncLogs || 0} test sync logs removed.`,
        });
        loadConfigAndLogs();
      } else {
        setClearStatus({
          loading: false,
          result: `Error: ${data.error || 'Failed to clear'}`,
        });
      }
    } catch (err: any) {
      setClearStatus({
        loading: false,
        result: `Error: ${err.message}`,
      });
    }
  };

  const passedTestsCount = testResults.filter((r) => r.passed).length;
  const testSort = useSort(testResults, {
    id: (t) => t.id,
    description: (t) => t.description,
    expected: (t) => String(t.expected),
    actual: (t) => String(t.actual),
    result: (t) => (t.passed ? 1 : 0),
  });
  // Sync-day range (IST)
  const logDays = syncLogs.map((l) => istDay(l.time));
  const minDay = logDays.reduce((m, d) => (!m || d < m ? d : m), '');
  const maxDay = logDays.reduce((m, d) => (d > m ? d : m), '');
  const { from, to, set: setRange } = useDateRange(minDay, maxDay);
  const shownLogs = syncLogs.filter((l) => inDateRange(istDay(l.time), from, to));
  const logSort = useSort(shownLogs, {
    time: (l) => new Date(l.time).getTime(),
    source: (l) => l.source,
    status: (l) => l.result,
    rows: (l) => l.rows || 0,
    agents: (l) => l.agents || 0,
    date: (l) => l.lastDataDate,
  });

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <h2 className="section-title">Admin tools</h2>
          <p>
            Signed in as {userEmail}
            {cycle && `. ${cycle.name}, ${cycle.startDate} to ${cycle.endDate}`}
          </p>
        </div>
        <div className="actions">
          <span className={`tag ${testMode ? '' : 'tag-good'}`}>{testMode ? 'Test mode' : 'Live'}</span>
          <button
            type="button"
            onClick={() => {
              loadConfigAndLogs();
              loadReadiness();
            }}
            className="btn"
          >
            <RefreshCw className={`icon ${logsLoading ? 'icon-spin' : ''}`} aria-hidden />
            Refresh
          </button>
        </div>
      </div>

      {/* Go-live readiness and the Live / Test switch */}
      <div className="panel">
        <div className="row between space-below">
          <div className="row">
            <Rocket className="icon" />
            <h2>Go-live readiness</h2>
          </div>
          <button
            onClick={loadReadiness}
            disabled={readinessLoading}
            className="btn"
          >
            <RefreshCw className={`icon ${readinessLoading ? 'icon-spin' : ''}`} />
            Re-check
          </button>
        </div>
        <p className="note space-below">
          Everything the app can check about itself. Fix every <strong className="is-missed-text">red</strong> row
          before real agents log in; <strong className="is-warn-text">yellow</strong> rows need a look. Secrets are
          never shown here, only whether they are set.
        </p>

        {readinessError && (
          <div className="notice notice-block notice-danger space-below">{readinessError}</div>
        )}
        {!readiness && !readinessError && (
          <div className="note">{readinessLoading ? 'Checking...' : 'No result yet.'}</div>
        )}
        {readiness && (
          <ul className="divided">
            {readiness.checks.map((c) => (
              <li key={c.id} className="row top">
                {c.status === 'ok' ? (
                  <CheckCircle2 className="icon is-good-text" />
                ) : c.status === 'warn' ? (
                  <AlertTriangle className="icon is-warn-text" />
                ) : (
                  <XCircle className="icon is-missed-text" />
                )}
                <div>
                  <div className="strong">{c.label}</div>
                  <div className={c.status === 'fail' ? 'is-missed-text' : ''}>{c.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="row between rule-above space-above">
          <div>
            {testMode ? (
              <>
                <strong>Test mode is ON.</strong> Demo users are visible to everyone.
                When the checks above are green and the real roster is loaded, switch to Live.
              </>
            ) : (
              <>
                <strong>The app is LIVE.</strong> Demo users are hidden from everyone
                except you. Switch back to Test mode only if you need the demo tools again.
              </>
            )}
          </div>
          <button
            onClick={() => switchMode(!testMode)}
            disabled={modeSaving}
            className="btn btn-primary"
          >
            {modeSaving ? (
              <>
                <RefreshCw className="icon icon-spin" /> Saving...
              </>
            ) : testMode ? (
              <>
                <Rocket className="icon" /> Go Live (switch test mode off)
              </>
            ) : (
              <>
                <TestTube className="icon" /> Back to Test mode
              </>
            )}
          </button>
        </div>
        {modeMsg && (
          <div className={`space-above ${modeMsg.type === 'ok' ? 'is-good-text' : 'is-missed-text'}`}>
            {modeMsg.text}
          </div>
        )}
      </div>

      <div className="cols-2">
        {/* Section 1: Health Check */}
        <div className="panel stack-tight">
          <div>
            <div className="row space-below">
              <Activity className="icon" />
              <h2>System Health Check</h2>
            </div>
            <p className="note space-below">
              Runs <code>/api/health</code>: the server writes a timestamp to <code>health/ping</code> in Firestore and reads it back. If it fails, the message says why.
            </p>

            {healthStatus.result && (
              <div
                className={`notice notice-block row top space-below ${
                  healthStatus.result === 'ok'
                    ? 'notice-good'
                    : 'notice-danger'
                }`}
              >
                {healthStatus.result === 'ok' ? (
                  <CheckCircle2 className="icon is-good-text" />
                ) : (
                  <XCircle className="icon is-missed-text" />
                )}
                <div>
                  <div className="note">
                    Status: {healthStatus.result}
                  </div>
                  <div>{healthStatus.message}</div>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={runHealthCheck}
            disabled={healthStatus.loading}
            className="btn btn-primary btn-wide"
          >
            {healthStatus.loading ? (
              <>
                <RefreshCw className="icon icon-spin" /> Verifying Health...
              </>
            ) : (
              <>
                <Play className="icon" /> Run Health Check
              </>
            )}
          </button>
        </div>

        {/* Section 2: Calculation Engine Tests */}
        <div className="panel stack-tight">
          <div>
            <div className="row between space-below">
              <div className="row">
                <Flame className="icon" />
                <h2>Calculation Engine Tests</h2>
              </div>
              {testsRan && (
                <span
                  className={`tag ${
                    passedTestsCount === testCases.length
                      ? 'tag-good'
                      : 'tag-bad'
                  }`}
                >
                  {passedTestsCount} of {testCases.length} passed
                </span>
              )}
            </div>
            <p className="note space-below">
              Validates all {testCases.length} incentive test cases (HO, Store and Pre Sales) directly in the browser using the pure TypeScript calculation engine.
            </p>
          </div>

          <button
            onClick={runCalculationTests}
            className="btn btn-primary btn-wide"
          >
            <Play className="icon" /> Run All {testCases.length} Test Cases
          </button>
        </div>
      </div>

      {/* Test cases results table */}
      {testsRan && (
        <div className="panel">
          <div className="row between rule-below">
            <h3>
              Calculation Test Results
            </h3>
            <span className="strong">
              Total {testResults.length} cases
            </span>
          </div>
          <div className="sheet-scroll scroll-y">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={testSort} k="id">#</SortTh>
                  <SortTh sort={testSort} k="description">Test Specification</SortTh>
                  <SortTh sort={testSort} k="expected">Expected</SortTh>
                  <SortTh sort={testSort} k="actual">Actual</SortTh>
                  <SortTh sort={testSort} k="result">Result</SortTh>
                </tr>
              </thead>
              <tbody>
                {testSort.sorted.map((t) => (
                  <tr key={t.id} className={t.passed ? undefined : 'is-failed'}>
                    <td className="strong">{t.id}</td>
                    <td>{t.description}</td>
                    <td>{t.expected}</td>
                    <td>{t.actual}</td>
                    <td>
                      {t.passed ? (
                        <span className="tag tag-good">
                          <CheckCircle2 className="icon is-good-text" /> PASS
                        </span>
                      ) : (
                        <span className="tag tag-bad">
                          <XCircle className="icon is-missed-text" /> FAIL
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Section 3: Data Import & Google Sheets Integration */}
      <div className="panel">
        <div className="row between space-below">
          <div className="row">
            <FileSpreadsheet className="icon" />
            <div>
              <h2>Sync Cycle Data</h2>
              <p className="note">Connect Google Sheets directly or upload a spreadsheet file (.xlsx)</p>
            </div>
          </div>

          {/* Tab selector */}
          <div className="segments" role="group" aria-label="Where the data comes from">
            <button
              onClick={() => setActiveImportTab('googleSheets')}
              aria-pressed={activeImportTab === 'googleSheets'}
            >
              <Globe className="icon" />
              <span>Google Sheets Live</span>
            </button>
            <button
              onClick={() => setActiveImportTab('fileUpload')}
              aria-pressed={activeImportTab === 'fileUpload'}
            >
              <Upload className="icon" />
              <span>Upload .xlsx File</span>
            </button>
          </div>
        </div>

        {activeImportTab === 'googleSheets' ? (
          <div className="stack">
            <div className="notice notice-block notice-good">
              <div className="row between space-below">
                <div className="row">
                  <span className="dot dot-good" />
                  <span className="is-good-text">Direct Google Sheets API Connection</span>
                </div>
                {hasSheetsToken ? (
                  <span className="tag tag-good">
                    <CheckCircle className="icon is-good-text" />
                    Google Sheets Authorized
                  </span>
                ) : (
                  <button
                    onClick={handleAuthorizeSheets}
                    disabled={sheetsConnectLoading}
                    className="btn"
                  >
                    {sheetsConnectLoading ? (
                      <RefreshCw className="icon icon-spin" />
                    ) : (
                      <Globe className="icon" />
                    )}
                    Authorize Google Sheets Access
                  </button>
                )}
              </div>

              <p className="note space-below">
                Enter your Google Sheet URL or Spreadsheet ID. The dashboard will automatically read tabs{' '}
                <span className="strong">MainSheet</span> (performance),{' '}
                <span className="strong">D-1_QualityAudit_Summary</span> (quality), and{' '}
                <span className="strong">Revenue</span> (channel breakdown) and sync them into your dashboard.
              </p>

              <div className="row">
                <div className="grow">
                  <input
                    type="text"
                    value={googleSheetUrl}
                    onChange={(e) => setGoogleSheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs.../edit"
                    className="input input-wide"
                  />
                </div>
                <div className="row">
                  <button
                    onClick={handleFetchGoogleSheet}
                    disabled={sheetsFetching || !googleSheetUrl}
                    className="btn btn-primary"
                  >
                    {sheetsFetching ? (
                      <>
                        <RefreshCw className="icon icon-spin" /> Fetching Sheets...
                      </>
                    ) : (
                      <>
                        <DownloadCloud className="icon" /> Fetch from Google Sheet
                      </>
                    )}
                  </button>
                  <button
                    onClick={saveDefaultSheetUrl}
                    disabled={savingDefaultUrl || !googleSheetUrl}
                    className="btn"
                    title="Save as default sheet URL for this dashboard"
                  >
                    {savingDefaultUrl ? <RefreshCw className="icon icon-spin" /> : <Link className="icon" />}
                    <span>Save Default</span>
                  </button>
                  {googleSheetUrl && (
                    <a
                      href={googleSheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn"
                      title="Open Google Sheet in new tab"
                    >
                      <ExternalLink className="icon" />
                      <span>Open Sheet</span>
                    </a>
                  )}
                </div>
              </div>

              {sheetFetchError && (
                <div className="notice notice-block notice-danger row top space-above">
                  <AlertTriangle className="icon is-missed-text" />
                  <div>{sheetFetchError}</div>
                </div>
              )}

              {sheetFetchResult && (
                <div className="panel stack-tight space-above">
                  <div className="row between">
                    <span className="row strong">
                      <FileSpreadsheet className="icon" />
                      {sheetFetchResult.spreadsheetTitle}
                    </span>
                    <span className="tag tag-good">
                      {sheetFetchResult.sheetsFound.length} tabs found
                    </span>
                  </div>

                  <div className="cols-3">
                    <div className="well">
                      <div className="note">Main Performance Tab</div>
                      <div className="strong">{sheetFetchResult.mainRows.length} rows</div>
                      <div className="note">Tab: {sheetFetchResult.mainSheetName}</div>
                    </div>
                    <div className="well">
                      <div className="note">Quality Audit Tab</div>
                      <div className="strong">
                        {sheetFetchResult.qualityRows.length} rows
                      </div>
                      <div className="note">
                        Tab: {sheetFetchResult.qualitySheetName || 'Not detected'}
                      </div>
                    </div>
                    <div className="well">
                      <div className="note">Revenue Tab</div>
                      <div className="strong">
                        {sheetFetchResult.revenueRows.length} rows
                      </div>
                      <div className="note">
                        Tab: {sheetFetchResult.revenueSheetName || 'Calculated from Main'}
                      </div>
                    </div>
                  </div>

                  <div className="row end">
                    <button
                      onClick={submitImport}
                      disabled={importStatus.loading}
                      className="btn btn-primary"
                    >
                      {importStatus.loading ? (
                        <>
                          <RefreshCw className="icon icon-spin" /> Syncing to Dashboard...
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="icon" /> Sync Google Sheet to Dashboard Now
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div>
            <p className="note space-below">
              Upload an Excel workbook (.xlsx) in the clean layout (<span className="strong">Agents, Orders, Visits, Dialer, PreSales, Quality</span>), or the old one with <span className="strong">MainSheet</span>, optional <span className="strong">D-1_QualityAudit_Summary</span>, and optional <span className="strong">Revenue</span>.
            </p>

            <div className="cols-3">
              <div>
                <label className="field-label">
                  Select .xlsx File
                </label>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleFileUpload}
                  className="input input-wide"
                />
              </div>

              <button
                onClick={submitImport}
                disabled={!fileStats || importStatus.loading}
                className="btn btn-primary"
              >
                {importStatus.loading ? (
                  <>
                    <RefreshCw className="icon icon-spin" /> Importing...
                  </>
                ) : (
                  <>
                    <Upload className="icon" /> Process & Import File
                  </>
                )}
              </button>
            </div>

            {fileStats && selectedFile && (
              <div className="well row between space-above">
                <div>
                  <span className="strong">Selected:</span> {selectedFile.name} (
                  {fileStats.cleanTabs
                    ? Object.entries(fileStats.cleanTabs)
                        .map(([k, rows]) => `${rows.length} ${k.replace('Rows', '')}`)
                        .join(', ')
                    : `${fileStats.mainCount} rows in MainSheet, ${fileStats.qualityCount} rows in Quality, ${fileStats.revenueCount || 0} rows in Revenue`}
                  )
                </div>
              </div>
            )}
          </div>
        )}

        {importStatus.result && (
          <div
            className={`notice notice-block space-above ${
              importStatus.result === 'ok'
                ? 'notice-good'
                : 'notice-danger'
            }`}
          >
            <div className="row strong">
              {importStatus.result === 'ok' ? (
                <>
                  <CheckCircle2 className="icon is-good-text" /> Sync Succeeded! Dashboard Updated.
                </>
              ) : (
                <>
                  <XCircle className="icon is-missed-text" /> Sync Error
                </>
              )}
            </div>
            {importStatus.summary && (
              <div className="stack-tight space-above">
                <div>
                  <strong>Processed Rows:</strong> {importStatus.summary.rows} |{' '}
                  <strong>Agents:</strong> {importStatus.summary.agents} |{' '}
                  <strong>Last Data Date:</strong> {importStatus.summary.lastDataDate || 'N/A'}
                </div>
                {importStatus.summary.warnings?.length > 0 && (
                  <div className="notice notice-block notice-warning space-above">
                    <span className="strong">Warnings ({importStatus.summary.warnings.length}):</span>
                    <ul className="stack-tight bullets">
                      {importStatus.summary.warnings.map((w: string, i: number) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {importStatus.error && <div className="note">{importStatus.error}</div>}
          </div>
        )}
      </div>

      {/* Section: Live Google Sheets Sync (Apps Script) */}
      <div className="panel stack">
        <div className="row between">
          <div className="row">
            <Link className="icon" />
            <h2>Link Live Google Sheet (Automated Daily Sync)</h2>
          </div>
          <span className="tag tag-info">
            Webhook API
          </span>
        </div>

        <p className="note">
          Sync your Google Sheet directly into the dashboard with a 2-minute Apps Script. It updates caller performance, recalibrates leaderboard rankings, and refreshes the team view every night automatically.
        </p>

        <div className="cols-2">
          <div className="well">
            <span className="note line">
              Dashboard Webhook URL
            </span>
            <code className="select-all">
              {window.location.origin}/api/sync
            </code>
          </div>
          <div className="well">
            <span className="note line">
              Sync Secret Header (X-Sync-Key)
            </span>
            <code className="select-all">
              CHANGE_ME_TO_24_OR_MORE_RANDOM_CHARACTERS
            </code>
          </div>
        </div>

        {/* 3-Step Setup Instructions */}
        <div className="well stack-tight">
          <span className="note line">
            Setup Instructions (3 Simple Steps)
          </span>
          <ol className="stack-tight bullets">
            <li>
              Open your Google Sheet{' '}
              <a
                href="https://docs.google.com/spreadsheets/d/1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk/edit?usp=sharing"
                target="_blank"
                rel="noopener noreferrer"
                className="link"
              >
                (Open Sheet ↗)
              </a>{' '}
              &rarr; Click <strong>Extensions</strong> in the top menu &rarr; select <strong>Apps Script</strong>.
            </li>
            <li>
              Delete any existing code in the script editor, paste the script below, and click <strong>Save</strong> (disk icon).
            </li>
            <li>
              Click the <strong>Triggers</strong> icon (clock on the left) &rarr; <strong>Add Trigger</strong> &rarr; Run <code>syncDataToDashboard</code> &rarr; select <strong>Time-driven</strong> &rarr; <strong>Day timer</strong> (e.g. 2:00 AM – 3:00 AM IST).
            </li>
          </ol>
        </div>

        {/* Copyable Script Box */}
        <div>
          <div className="well row between">
            <span className="row strong">
              <Code className="icon" /> Google Apps Script Code
            </span>
            <button
              onClick={() => {
                const scriptText = `const DASHBOARD_SYNC_URL = "https://tsc-agent-db.ai.studio/api/sync";
const SYNC_KEY = "CHANGE_ME_TO_24_OR_MORE_RANDOM_CHARACTERS";

function syncDataToDashboard() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error("Could not find active spreadsheet. Make sure this script is opened via Extensions > Apps Script inside your Google Sheet.");
  }
  
  // 1. Read Main Performance Data (look for MainSheet or use the first tab)
  const allSheets = ss.getSheets();
  if (!allSheets || allSheets.length === 0) {
    throw new Error("No sheet tabs found in this spreadsheet.");
  }
  const mainSheet = 
    ss.getSheetByName("MainSheet") || 
    ss.getSheetByName("Sheet1") || 
    ss.getSheetByName("Performance") || 
    ss.getSheetByName("Data") || 
    allSheets[0];
  const mainData = getRowsAsObjects(mainSheet);
  
  // 2. Read Quality Scores (optional, from Quality tab if present)
  const qualitySheet = 
    ss.getSheetByName("Quality") || 
    ss.getSheetByName("QualityAudit") || 
    ss.getSheetByName("D-1_QualityAudit_Summary");
  const qualityData = getRowsAsObjects(qualitySheet);

  // 3. Read Channel Revenue Breakdown (optional, from Revenue tab if present)
  const revenueSheet = 
    ss.getSheetByName("Revenue") || 
    ss.getSheetByName("ChannelRevenue") || 
    ss.getSheetByName("TeamRevenue") || 
    ss.getSheetByName("RevenueBreakdown");
  const revenueData = getRowsAsObjects(revenueSheet);

  const payload = {
    mainRows: mainData,
    qualityRows: qualityData,
    revenueRows: revenueData,
    syncSource: "apps-script",
    timestamp: new Date().toISOString()
  };

  const options = {
    method: "post",
    contentType: "application/json",
    headers: {
      "X-Sync-Key": SYNC_KEY
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  const response = UrlFetchApp.fetch(DASHBOARD_SYNC_URL, options);
  Logger.log("Response Code: " + response.getResponseCode());
  Logger.log("Response Body: " + response.getContentText());
}

function getRowsAsObjects(sheet) {
  if (!sheet) return [];
  const range = sheet.getDataRange();
  if (!range) return [];
  const data = range.getValues();
  if (!data || data.length < 2) return [];
  
  const tz = SpreadsheetApp.getActiveSpreadsheet()?.getSpreadsheetTimeZone() || "Asia/Kolkata";
  const headers = data[0].map(h => String(h || '').trim());
  const rows = [];
  
  for (let i = 1; i < data.length; i++) {
    const row = {};
    let hasValue = false;
    for (let j = 0; j < headers.length; j++) {
      const header = headers[j];
      if (!header) continue;
      let val = data[i][j];
      if (val instanceof Date) {
        val = Utilities.formatDate(val, tz, "yyyy-MM-dd");
      }
      row[header] = val;
      if (val !== "" && val !== null && val !== undefined) {
        hasValue = true;
      }
    }
    if (hasValue) {
      rows.push(row);
    }
  }
  return rows;
}`;
                navigator.clipboard.writeText(scriptText);
                setCopiedScript(true);
                setTimeout(() => setCopiedScript(false), 2500);
              }}
              className="well row strong"
            >
              {copiedScript ? (
                <>
                  <Check className="icon is-good-text" /> Copied!
                </>
              ) : (
                <>
                  <Copy className="icon" /> Copy Code
                </>
              )}
            </button>
          </div>
          <pre>
{`const DASHBOARD_SYNC_URL = "https://tsc-agent-db.ai.studio/api/sync";
const SYNC_KEY = "CHANGE_ME_TO_24_OR_MORE_RANDOM_CHARACTERS";

function syncDataToDashboard() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error("Could not find active spreadsheet. Make sure this script is opened via Extensions > Apps Script inside your Google Sheet.");
  }
  
  // 1. Read Main Performance Data (look for MainSheet or use the first tab)
  const allSheets = ss.getSheets();
  if (!allSheets || allSheets.length === 0) {
    throw new Error("No sheet tabs found in this spreadsheet.");
  }
  const mainSheet = 
    ss.getSheetByName("MainSheet") || 
    ss.getSheetByName("Sheet1") || 
    ss.getSheetByName("Performance") || 
    ss.getSheetByName("Data") || 
    allSheets[0];
  const mainData = getRowsAsObjects(mainSheet);
  
  // 2. Read Quality Scores (optional, from Quality tab if present)
  const qualitySheet = 
    ss.getSheetByName("Quality") || 
    ss.getSheetByName("QualityAudit") || 
    ss.getSheetByName("D-1_QualityAudit_Summary");
  const qualityData = getRowsAsObjects(qualitySheet);

  // 3. Read Channel Revenue Breakdown (optional, from Revenue tab if present)
  const revenueSheet = 
    ss.getSheetByName("Revenue") || 
    ss.getSheetByName("ChannelRevenue") || 
    ss.getSheetByName("TeamRevenue") || 
    ss.getSheetByName("RevenueBreakdown");
  const revenueData = getRowsAsObjects(revenueSheet);

  const payload = {
    mainRows: mainData,
    qualityRows: qualityData,
    revenueRows: revenueData,
    syncSource: "apps-script",
    timestamp: new Date().toISOString()
  };

  const options = {
    method: "post",
    contentType: "application/json",
    headers: {
      "X-Sync-Key": SYNC_KEY
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  const response = UrlFetchApp.fetch(DASHBOARD_SYNC_URL, options);
  Logger.log("Response Code: " + response.getResponseCode());
  Logger.log("Response Body: " + response.getContentText());
}

function getRowsAsObjects(sheet) {
  if (!sheet) return [];
  const range = sheet.getDataRange();
  if (!range) return [];
  const data = range.getValues();
  if (!data || data.length < 2) return [];
  
  const tz = SpreadsheetApp.getActiveSpreadsheet()?.getSpreadsheetTimeZone() || "Asia/Kolkata";
  const headers = data[0].map(h => String(h || '').trim());
  const rows = [];
  
  for (let i = 1; i < data.length; i++) {
    const row = {};
    let hasValue = false;
    for (let j = 0; j < headers.length; j++) {
      const header = headers[j];
      if (!header) continue;
      let val = data[i][j];
      if (val instanceof Date) {
        val = Utilities.formatDate(val, tz, "yyyy-MM-dd");
      }
      row[header] = val;
      if (val !== "" && val !== null && val !== undefined) {
        hasValue = true;
      }
    }
    if (hasValue) {
      rows.push(row);
    }
  }
  return rows;
}`}
          </pre>
        </div>
      </div>

      {/* Section 4: Demo users (test mode only) */}
      {testMode && (
      <div className="panel">
        <div className="row space-below">
          <Database className="icon" />
          <h2>Demo Users (3)</h2>
        </div>
        <p className="note space-below">
          Creates exactly <strong>3 demo users</strong>: 1 HO Caller (Dighe), 1 Store Caller (Andheri) and 1 Pre Sales agent (Dighe), with sample data from the cycle start up to the chosen date. All are marked <code>isTest = true</code>: once test mode is off they stay out of leaderboards and team totals, and <strong>Clear All Test Data</strong> removes them. A blank login email gets a placeholder that nobody can sign in with; you can still open that demo user from the Team view.
        </p>

        <div className="cols-3 space-below">
          <div>
            <label className="field-label">
              HO Caller demo login email (Dighe)
            </label>
            <input
              type="email"
              value={dummyForm.hoEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, hoEmail: e.target.value })}
              placeholder="personal Gmail"
              className="input input-wide"
            />
          </div>

          <div>
            <label className="field-label">
              Store Caller demo login email (Andheri)
            </label>
            <input
              type="email"
              value={dummyForm.storeEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, storeEmail: e.target.value })}
              placeholder="personal Gmail"
              className="input input-wide"
            />
          </div>

          <div>
            <label className="field-label">
              Pre Sales demo login email (Dighe (Pre Sales))
            </label>
            <input
              type="email"
              value={dummyForm.preSalesEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, preSalesEmail: e.target.value })}
              placeholder="personal Gmail"
              className="input input-wide"
            />
          </div>

          <div>
            <label className="field-label">
              Dighe TL login email (optional)
            </label>
            <input
              type="email"
              value={dummyForm.tlDigheEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, tlDigheEmail: e.target.value })}
              className="input input-wide"
            />
          </div>

          <div>
            <label className="field-label">
              Andheri TL login email (optional)
            </label>
            <input
              type="email"
              value={dummyForm.tlAndheriEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, tlAndheriEmail: e.target.value })}
              className="input input-wide"
            />
          </div>

          <div>
            <label className="field-label">
              Test Manager login email (optional)
            </label>
            <input
              type="email"
              value={dummyForm.managerEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, managerEmail: e.target.value })}
              className="input input-wide"
            />
          </div>

          <div>
            <label className="field-label">
              Data Up To (YYYY-MM-DD)
            </label>
            <input
              type="date"
              value={dummyForm.dataUpTo}
              onChange={(e) => setDummyForm({ ...dummyForm, dataUpTo: e.target.value })}
              className="input input-wide"
            />
          </div>

          <div className="row bottom">
            <button
              onClick={() => createDemoUsers()}
              disabled={dummyStatus.loading}
              className="btn btn-primary btn-wide"
            >
              {dummyStatus.loading ? (
                <>
                  <RefreshCw className="icon icon-spin" /> Working...
                </>
              ) : (
                <>
                  <Database className="icon" /> Create 3 Demo Users
                </>
              )}
            </button>
          </div>

          <div className="row bottom">
            <button
              onClick={resetDemoData}
              disabled={dummyStatus.loading}
              className="btn btn-primary btn-wide"
            >
              <Trash2 className="icon" /> Reset: Clear Test Data + Create 3
            </button>
          </div>
        </div>

        {dummyStatus.result && (
          <div
            className={`notice notice-block ${
              dummyStatus.result === 'ok'
                ? 'notice-good'
                : 'notice-danger'
            }`}
          >
            <div className="row strong">
              {dummyStatus.result === 'ok' ? (
                <>
                  <CheckCircle2 className="icon is-good-text" /> Demo users created successfully!
                </>
              ) : (
                <>
                  <XCircle className="icon is-missed-text" /> Demo user creation failed
                </>
              )}
            </div>
            {dummyStatus.summary && (
              <div className="space-above">
                {dummyStatus.result === 'ok' ? (
                  <>
                    Created <strong>{dummyStatus.summary.agents ?? 3}</strong> demo users (HO Caller, Store Caller, Pre Sales) and their access records.
                  </>
                ) : (
                  <span className="note">
                    {dummyStatus.summary.error ||
                      (dummyStatus.summary.warnings && dummyStatus.summary.warnings.join('; ')) ||
                      'Unknown error'}
                  </span>
                )}
                {dummyStatus.result === 'ok' && dummyStatus.summary.warnings?.length > 0 && (
                  <div className="notice notice-block notice-warning space-above">
                    {dummyStatus.summary.warnings.join('; ')}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Section 6: Clear Test Data (test mode only) */}
      {testMode && (
      <div className="panel">
        <div className="row between">
          <div>
            <div className="row">
              <Trash2 className="icon is-missed-text" />
              <h2>Clear Test Data</h2>
            </div>
            <p className="note">
              Deletes all agent records, access accounts, and leaderboards entries where <code>isTest == true</code> in the active cycle. Real imported agents remain untouched.
            </p>
          </div>
          <button
            onClick={clearTestData}
            disabled={clearStatus.loading}
            className="btn btn-danger"
          >
            {clearStatus.loading ? (
              <>
                <RefreshCw className="icon icon-spin" /> Clearing...
              </>
            ) : (
              <>
                <Trash2 className="icon" /> Clear All Test Data
              </>
            )}
          </button>
        </div>

        {clearStatus.result && (
          <div className="well space-above">
            {clearStatus.result}
          </div>
        )}
      </div>
      )}

      {/* Roles & access management */}
      <div className="panel stack">
        <div className="row">
          <ShieldAlert className="icon" />
          <h2>
            Roles & Access (Super Admin & Manager accounts)
          </h2>
        </div>
        <p className="note">
          Configure which Google accounts have <strong>Super Admin</strong> (full system & test control) or <strong>Manager</strong> (cross-location team overview & 3 leaderboards) privileges in <code>config/app</code>.
        </p>

        <div className="cols-2">
          {/* Super Admins */}
          <div className="well">
            <span className="note line">
              Super Admins ({appConfig?.superAdmins?.length || 0})
            </span>
            <div className="row">
              {appConfig?.superAdmins?.map((email) => (
                <span
                  key={email}
                  className="tag tag-info"
                >
                  <ShieldCheck className="icon" />
                  {email}
                </span>
              ))}
            </div>
          </div>

          {/* Managers */}
          <div className="well">
            <span className="note line">
              Managers ({appConfig?.managers?.length || 0})
            </span>
            <div className="row space-below">
              {(!appConfig?.managers || appConfig.managers.length === 0) ? (
                <span className="note">No managers configured.</span>
              ) : (
                appConfig.managers.map((email) => (
                  <span
                    key={email}
                    className="tag tag-good"
                  >
                    <UserCheck className="icon" />
                    {email}
                    <button
                      onClick={() => handleRemoveManager(email)}
                      disabled={savingManagers}
                      title={`Revoke Manager role from ${email}`}
                      className="link"
                    >
                      ×
                    </button>
                  </span>
                ))
              )}
            </div>

            {/* Add Manager Form */}
            <div className="row rule-above">
              <input
                type="email"
                placeholder="Add manager email (e.g. testmanager.tsc@gmail.com)"
                value={newManagerInput}
                onChange={(e) => setNewManagerInput(e.target.value)}
                className="input input-wide"
              />
              <button
                onClick={handleAddManager}
                disabled={savingManagers || !newManagerInput.trim()}
                className="btn btn-primary"
              >
                {savingManagers ? 'Saving...' : 'Grant Manager'}
              </button>
            </div>

            {managerSaveMsg && (
              <div
                className={`space-above ${
                  managerSaveMsg.type === 'ok' ? 'is-good-text' : 'is-missed-text'
                }`}
              >
                {managerSaveMsg.text}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Incentive cycles: dates, Google Sheet and rules */}
      <CycleSettings getIdToken={getIdToken} />

      {/* Login Tracker and Time-Boxed Access Limits */}
      {appConfig && (
        <LoginTrackerSettings
          appConfig={appConfig}
          getIdToken={getIdToken}
          onConfigUpdated={(newConfig) => setAppConfig(newConfig)}
        />
      )}

      {/* Rostering: the switch and the pilot teams */}
      {appConfig && (
        <RosterSettings appConfig={appConfig} getIdToken={getIdToken} onConfigUpdated={(newConfig) => setAppConfig(newConfig)} />
      )}

      {/* Test notifications to this account's own devices */}
      <PushTestSettings getIdToken={getIdToken} />

      {/* Section 7: Sync Logs */}
      <div className="panel">
        <div className="row between rule-below">
          <div className="row">
            <Clock className="icon" />
            <h3>
              Sync Logs (Last 30 Records)
            </h3>
          </div>
          <div className="row">
            <DateRangeFilter from={from} to={to} min={minDay} max={maxDay} onChange={setRange} />
            <span className="strong">
              {shownLogs.length} of {syncLogs.length} events
            </span>
          </div>
        </div>

        {syncLogs.length === 0 ? (
          <div className="center note">
            No sync logs recorded yet. Run a dummy generation or upload an .xlsx file to see logs.
          </div>
        ) : (
          <div className="sheet-scroll scroll-y">
            <table className="sheet">
              <thead>
                <tr>
                  <SortTh sort={logSort} k="time">Timestamp (UTC/IST)</SortTh>
                  <SortTh sort={logSort} k="source">Source</SortTh>
                  <SortTh sort={logSort} k="status">Status</SortTh>
                  <SortTh sort={logSort} k="rows">Rows</SortTh>
                  <SortTh sort={logSort} k="agents">Agents</SortTh>
                  <SortTh sort={logSort} k="date">Last Data Date</SortTh>
                  <th>Notes & Warnings</th>
                </tr>
              </thead>
              <tbody>
                {logSort.sorted.map((log: any, idx: number) => (
                  <tr key={log.id || idx}>
                    <td>
                      {new Date(log.time).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                    </td>
                    <td>
                      <span className="tag">
                        {log.source}
                      </span>
                    </td>
                    <td>
                      {log.result === 'ok' ? (
                        <span className="tag tag-good">
                          OK
                        </span>
                      ) : (
                        <span className="tag tag-bad">
                          ERROR
                        </span>
                      )}
                    </td>
                    <td>{log.rows || 0}</td>
                    <td>{log.agents || 0}</td>
                    <td>{log.lastDataDate || '-'}</td>
                    <td>
                      {log.error && <div className="is-missed-text">{log.error}</div>}
                      {log.warnings?.length > 0 && (
                        <div className="is-warn-text">{log.warnings.join('; ')}</div>
                      )}
                      {!log.error && (!log.warnings || log.warnings.length === 0) && (
                        <span className="muted">Clean sync</span>
                      )}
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
};
