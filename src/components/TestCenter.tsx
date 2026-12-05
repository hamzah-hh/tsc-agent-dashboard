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
  Sparkles,
  Bot,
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
import { formatCurrencyINR, formatNumberINR, normalizeEmail } from '../shared/incentive';
import { generateDummyData } from '../shared/dummyData';
import { reloadPage } from '../utils/reload';
import { authorizeGoogleSheets, getCachedSheetsToken } from '../shared/sheets-auth';
import {
  fetchGoogleSpreadsheetData,
  extractSpreadsheetId,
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
 * calculation tests, Excel import, AI text, roles, sync logs, and (only in test mode) the demo tools.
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

  // AI Settings & Testing State
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiTone, setAiTone] = useState<'english' | 'hinglish'>('english');
  const [savingAiConfig, setSavingAiConfig] = useState(false);
  const [testAiLoading, setTestAiLoading] = useState(false);
  const [testAiReport, setTestAiReport] = useState<{
    agentName?: string;
    headline?: string;
    items?: Array<{
      id: string;
      defaultText: string;
      geminiText: string;
      status: 'passed' | 'dropped';
      reason?: string;
    }>;
    error?: string;
  } | null>(null);

  const [generateAllLoading, setGenerateAllLoading] = useState(false);
  const [generateAllResult, setGenerateAllResult] = useState<{
    okCount?: number;
    failedCount?: number;
    pendingCount?: number;
    total?: number;
    error?: string;
  } | null>(null);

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
        setManagerSaveMsg({ type: 'ok', text: `Granted Manager access to ${emailToAdd}!` });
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
          setAiEnabled(Boolean(data.appConfig.aiEnabled));
          setAiTone(data.appConfig.aiTone || 'english');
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

  const updateAiConfig = async (newEnabled: boolean, newTone: 'english' | 'hinglish') => {
    setSavingAiConfig(true);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          aiEnabled: newEnabled,
          aiTone: newTone,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setAppConfig(data.config);
        setAiEnabled(Boolean(data.config.aiEnabled));
        setAiTone(data.config.aiTone || 'english');
      }
    } catch (e: any) {
      console.error('Failed to update AI config:', e);
    } finally {
      setSavingAiConfig(false);
    }
  };

  const handleTestAi = async () => {
    setTestAiLoading(true);
    setTestAiReport(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/test-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setTestAiReport({
          agentName: data.agentName,
          headline: data.headline,
          items: data.report || [],
        });
      } else {
        setTestAiReport({
          error: data.error || 'Failed to generate test AI text',
        });
      }
    } catch (e: any) {
      setTestAiReport({ error: e.message });
    } finally {
      setTestAiLoading(false);
    }
  };

  const handleGenerateAiAll = async () => {
    setGenerateAllLoading(true);
    setGenerateAllResult(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/generate-ai-all', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (res.ok) {
        setGenerateAllResult({
          okCount: data.okCount,
          failedCount: data.failedCount,
          pendingCount: data.pendingCount,
          total: data.total,
        });
      } else {
        setGenerateAllResult({
          error: data.error || 'Failed to generate AI suggestions',
        });
      }
    } catch (e: any) {
      setGenerateAllResult({ error: e.message });
    } finally {
      setGenerateAllLoading(false);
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
          const cleanTabs = {
            agentsRows: tabRows('Agents'),
            ordersRows: tabRows('Orders'),
            visitsRows: tabRows('Visits'),
            dialerRows: tabRows('Dialer'),
            preSalesRows: tabRows('PreSales'),
            qualityRows: tabRows('Quality'),
            breaksRows: tabRows('Breaks'),
            targetsRows: tabRows('Targets'),
            cohortRows: tabRows('Anirban_Ref'),
            ...(workbook.SheetNames.includes('Anirban_Cohort_Reportv2') ? { cohortV2Rows: tabRows('Anirban_Cohort_Reportv2') } : {}),
            companyDodRows: tabRows('Company_DOD'),
            diwaliRows: tabRows('Diwali_Projection'),
            businessOverviewRows: tabRows('Business_Overview'),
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
    <div className="space-y-8 pb-16">
      {/* Header Info */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-sm text-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-emerald-400" />
            <h1 className="text-xl font-bold tracking-tight">Admin tools</h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Logged in as <span className="text-slate-200 font-mono">{userEmail}</span>
            {cycle && (
              <>
                {' '}| Active Cycle: <span className="font-semibold text-emerald-300">{cycle.name}</span> (
                {cycle.startDate} to {cycle.endDate})
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {testMode ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-950 text-amber-300 border border-amber-800">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
              Test Mode: ON
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-950 text-emerald-300 border border-emerald-800">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              LIVE
            </span>
          )}
          <button
            onClick={() => {
              loadConfigAndLogs();
              loadReadiness();
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Go-live readiness and the Live / Test switch */}
      <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <Rocket className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-fg">Go-live readiness</h2>
          </div>
          <button
            onClick={loadReadiness}
            disabled={readinessLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-hover hover:bg-slate-200 text-slate-700 dark:text-fg-2 text-xs font-semibold rounded-lg transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${readinessLoading ? 'animate-spin' : ''}`} />
            Re-check
          </button>
        </div>
        <p className="text-xs text-slate-600 dark:text-fg-2 mb-4">
          Everything the app can check about itself. Fix every <strong className="text-rose-700 dark:text-rose-400">red</strong> row
          before real agents log in; <strong className="text-amber-700 dark:text-amber-400">yellow</strong> rows need a look. Secrets are
          never shown here, only whether they are set.
        </p>

        {readinessError && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30 text-xs mb-3">{readinessError}</div>
        )}
        {!readiness && !readinessError && (
          <div className="text-xs text-slate-500 dark:text-slate-400 py-4">{readinessLoading ? 'Checking...' : 'No result yet.'}</div>
        )}
        {readiness && (
          <ul className="divide-y divide-slate-100 dark:divide-line border border-slate-200 dark:border-line rounded-lg overflow-hidden">
            {readiness.checks.map((c) => (
              <li key={c.id} className="flex items-start gap-3 px-4 py-2.5 text-xs bg-white dark:bg-panel">
                {c.status === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : c.status === 'warn' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-semibold text-slate-900 dark:text-fg">{c.label}</div>
                  <div className={c.status === 'fail' ? 'text-rose-700 dark:text-rose-400' : 'text-slate-600 dark:text-fg-2'}>{c.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-600 dark:text-fg-2">
            {testMode ? (
              <>
                <strong className="text-slate-900 dark:text-fg">Test mode is ON.</strong> Demo users are visible to everyone.
                When the checks above are green and the real roster is loaded, switch to Live.
              </>
            ) : (
              <>
                <strong className="text-slate-900 dark:text-fg">The app is LIVE.</strong> Demo users are hidden from everyone
                except you. Switch back to Test mode only if you need the demo tools again.
              </>
            )}
          </div>
          <button
            onClick={() => switchMode(!testMode)}
            disabled={modeSaving}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-white text-xs font-semibold rounded-lg shadow-sm transition disabled:opacity-50 shrink-0 ${
              testMode ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-700 hover:bg-slate-800'
            }`}
          >
            {modeSaving ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> Saving...
              </>
            ) : testMode ? (
              <>
                <Rocket className="w-4 h-4" /> Go Live (switch test mode off)
              </>
            ) : (
              <>
                <TestTube className="w-4 h-4" /> Back to Test mode
              </>
            )}
          </button>
        </div>
        {modeMsg && (
          <div className={`mt-3 text-xs font-medium ${modeMsg.type === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {modeMsg.text}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Section 1: Health Check */}
        <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Activity className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-fg">System Health Check</h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-fg-2 mb-4">
              Runs <code className="bg-slate-100 dark:bg-hover px-1 py-0.5 rounded text-indigo-700 dark:text-indigo-400">/api/health</code>: the server writes a timestamp to <code className="bg-slate-100 dark:bg-hover px-1 py-0.5 rounded">health/ping</code> in Firestore and reads it back. If it fails, the message says why.
            </p>

            {healthStatus.result && (
              <div
                className={`p-3.5 rounded-lg text-xs font-medium flex items-start gap-2.5 mb-4 ${
                  healthStatus.result === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                    : 'bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30'
                }`}
              >
                {healthStatus.result === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[11px]">
                    Status: {healthStatus.result}
                  </div>
                  <div className="mt-0.5 text-slate-700 dark:text-fg-2">{healthStatus.message}</div>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={runHealthCheck}
            disabled={healthStatus.loading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow-sm transition"
          >
            {healthStatus.loading ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> Verifying Health...
              </>
            ) : (
              <>
                <Play className="w-4 h-4" /> Run Health Check
              </>
            )}
          </button>
        </div>

        {/* Section 2: Calculation Engine Tests */}
        <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Flame className="w-5 h-5 text-amber-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-fg">Calculation Engine Tests</h2>
              </div>
              {testsRan && (
                <span
                  className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                    passedTestsCount === testCases.length
                      ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                      : 'bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30'
                  }`}
                >
                  {passedTestsCount} of {testCases.length} passed
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-fg-2 mb-4">
              Validates all {testCases.length} incentive test cases (HO, Store and Pre Sales) directly in the browser using the pure TypeScript calculation engine.
            </p>
          </div>

          <button
            onClick={runCalculationTests}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg shadow-sm transition"
          >
            <Play className="w-4 h-4" /> Run All {testCases.length} Test Cases
          </button>
        </div>
      </div>

      {/* Test cases results table */}
      {testsRan && (
        <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl overflow-hidden shadow-sm">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-line bg-slate-50 dark:bg-raised flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-800 dark:text-fg uppercase tracking-wider">
              Calculation Test Results
            </h3>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Total {testResults.length} cases
            </span>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100 dark:bg-hover text-slate-600 dark:text-fg-2 sticky top-0 border-b border-slate-200 dark:border-line">
                <tr>
                  <SortTh sort={testSort} k="id" className="py-2.5 px-4 font-semibold w-12">#</SortTh>
                  <SortTh sort={testSort} k="description" className="py-2.5 px-4 font-semibold">Test Specification</SortTh>
                  <SortTh sort={testSort} k="expected" className="py-2.5 px-4 font-semibold">Expected</SortTh>
                  <SortTh sort={testSort} k="actual" className="py-2.5 px-4 font-semibold">Actual</SortTh>
                  <SortTh sort={testSort} k="result" className="py-2.5 px-4 font-semibold text-center w-24">Result</SortTh>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-line font-mono text-[11px]">
                {testSort.sorted.map((t) => (
                  <tr key={t.id} className={t.passed ? 'hover:bg-slate-50' : 'bg-rose-50/50 dark:bg-rose-500/10'}>
                    <td className="py-2 px-4 text-slate-500 dark:text-slate-400 font-sans font-bold">{t.id}</td>
                    <td className="py-2 px-4 text-slate-800 dark:text-fg font-sans">{t.description}</td>
                    <td className="py-2 px-4 text-slate-600 dark:text-fg-2">{t.expected}</td>
                    <td className="py-2 px-4 text-slate-900 dark:text-fg">{t.actual}</td>
                    <td className="py-2 px-4 text-center">
                      {t.passed ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 rounded font-sans font-semibold text-[10px]">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" /> PASS
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 px-2 py-0.5 rounded font-sans font-semibold text-[10px]">
                          <XCircle className="w-3 h-3 text-rose-600 dark:text-rose-400" /> FAIL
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
      <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-fg">Sync Cycle Data</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Connect Google Sheets directly or upload a spreadsheet file (.xlsx)</p>
            </div>
          </div>

          {/* Tab selector */}
          <div className="flex items-center bg-slate-100 dark:bg-hover p-1 rounded-lg border border-slate-200 dark:border-line text-xs font-semibold">
            <button
              onClick={() => setActiveImportTab('googleSheets')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                activeImportTab === 'googleSheets'
                  ? 'bg-white dark:bg-panel text-emerald-700 dark:text-emerald-400 shadow-sm'
                  : 'text-slate-600 dark:text-fg-2 hover:text-slate-900'
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Google Sheets Live</span>
            </button>
            <button
              onClick={() => setActiveImportTab('fileUpload')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                activeImportTab === 'fileUpload'
                  ? 'bg-white dark:bg-panel text-slate-800 dark:text-fg shadow-sm'
                  : 'text-slate-600 dark:text-fg-2 hover:text-slate-900'
              }`}
            >
              <Upload className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Upload .xlsx File</span>
            </button>
          </div>
        </div>

        {activeImportTab === 'googleSheets' ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-100/80 dark:border-emerald-500/30">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-xs font-bold text-emerald-900 dark:text-emerald-400">Direct Google Sheets API Connection</span>
                </div>
                {hasSheetsToken ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-500/30">
                    <CheckCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Google Sheets Authorized
                  </span>
                ) : (
                  <button
                    onClick={handleAuthorizeSheets}
                    disabled={sheetsConnectLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1 bg-white dark:bg-panel hover:bg-emerald-50 text-emerald-700 dark:text-emerald-400 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-500/30 shadow-sm transition disabled:opacity-50"
                  >
                    {sheetsConnectLoading ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    )}
                    Authorize Google Sheets Access
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-600 dark:text-fg-2 leading-relaxed mb-4">
                Enter your Google Sheet URL or Spreadsheet ID. The dashboard will automatically read tabs{' '}
                <span className="font-semibold text-slate-800 dark:text-fg">MainSheet</span> (performance),{' '}
                <span className="font-semibold text-slate-800 dark:text-fg">D-1_QualityAudit_Summary</span> (quality), and{' '}
                <span className="font-semibold text-slate-800 dark:text-fg">Revenue</span> (channel breakdown) and sync them into your dashboard.
              </p>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1 relative">
                  <input
                    type="text"
                    value={googleSheetUrl}
                    onChange={(e) => setGoogleSheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs.../edit"
                    className="w-full text-xs px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-line-strong focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono text-slate-800 dark:text-fg bg-white dark:bg-panel"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleFetchGoogleSheet}
                    disabled={sheetsFetching || !googleSheetUrl}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow-sm transition shrink-0"
                  >
                    {sheetsFetching ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" /> Fetching Sheets...
                      </>
                    ) : (
                      <>
                        <DownloadCloud className="w-4 h-4" /> Fetch from Google Sheet
                      </>
                    )}
                  </button>
                  <button
                    onClick={saveDefaultSheetUrl}
                    disabled={savingDefaultUrl || !googleSheetUrl}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-white dark:bg-panel hover:bg-slate-50 text-slate-700 dark:text-fg-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-line-strong shadow-sm transition shrink-0"
                    title="Save as default sheet URL for this dashboard"
                  >
                    {savingDefaultUrl ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Link className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />}
                    <span>Save Default</span>
                  </button>
                  {googleSheetUrl && (
                    <a
                      href={googleSheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-400 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-500/30 shadow-sm transition shrink-0"
                      title="Open Google Sheet in new tab"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Open Sheet</span>
                    </a>
                  )}
                </div>
              </div>

              {sheetFetchError && (
                <div className="mt-3 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-400 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <div>{sheetFetchError}</div>
                </div>
              )}

              {sheetFetchResult && (
                <div className="mt-4 p-3 bg-white dark:bg-panel rounded-lg border border-emerald-200 dark:border-emerald-500/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 dark:text-fg flex items-center gap-1.5">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      {sheetFetchResult.spreadsheetTitle}
                    </span>
                    <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-500/30 font-semibold">
                      {sheetFetchResult.sheetsFound.length} tabs found
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 text-xs">
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Main Performance Tab</div>
                      <div className="font-bold text-slate-800 dark:text-fg text-sm mt-0.5">{sheetFetchResult.mainRows.length} rows</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">Tab: {sheetFetchResult.mainSheetName}</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Quality Audit Tab</div>
                      <div className="font-bold text-slate-800 dark:text-fg text-sm mt-0.5">
                        {sheetFetchResult.qualityRows.length} rows
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        Tab: {sheetFetchResult.qualitySheetName || 'Not detected'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Revenue Tab</div>
                      <div className="font-bold text-slate-800 dark:text-fg text-sm mt-0.5">
                        {sheetFetchResult.revenueRows.length} rows
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        Tab: {sheetFetchResult.revenueSheetName || 'Calculated from Main'}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      onClick={submitImport}
                      disabled={importStatus.loading}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow transition"
                    >
                      {importStatus.loading ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" /> Syncing to Dashboard...
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" /> Sync Google Sheet to Dashboard Now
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
            <p className="text-xs text-slate-600 dark:text-fg-2 mb-4">
              Upload an Excel workbook (.xlsx) in the clean layout (<span className="font-semibold text-slate-800 dark:text-fg">Agents, Orders, Visits, Dialer, PreSales, Quality</span>), or the old one with <span className="font-semibold text-slate-800 dark:text-fg">MainSheet</span>, optional <span className="font-semibold text-slate-800 dark:text-fg">D-1_QualityAudit_Summary</span>, and optional <span className="font-semibold text-slate-800 dark:text-fg">Revenue</span>.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-fg-2 mb-1">
                  Select .xlsx File
                </label>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleFileUpload}
                  className="block w-full text-xs text-slate-700 dark:text-fg-2 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-800 hover:file:bg-slate-200 border border-slate-300 dark:border-line-strong rounded-lg cursor-pointer p-1"
                />
              </div>

              <button
                onClick={submitImport}
                disabled={!fileStats || importStatus.loading}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow-sm transition"
              >
                {importStatus.loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" /> Importing...
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" /> Process & Import File
                  </>
                )}
              </button>
            </div>

            {fileStats && selectedFile && (
              <div className="mt-4 p-3 bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line rounded-lg flex items-center justify-between text-xs text-slate-700 dark:text-fg-2">
                <div>
                  <span className="font-semibold">Selected:</span> {selectedFile.name} (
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
            className={`mt-4 p-4 rounded-lg text-xs ${
              importStatus.result === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                : 'bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30'
            }`}
          >
            <div className="font-bold flex items-center gap-2">
              {importStatus.result === 'ok' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Sync Succeeded! Dashboard Updated.
                </>
              ) : (
                <>
                  <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" /> Sync Error
                </>
              )}
            </div>
            {importStatus.summary && (
              <div className="mt-2 space-y-1">
                <div>
                  <strong>Processed Rows:</strong> {importStatus.summary.rows} |{' '}
                  <strong>Agents:</strong> {importStatus.summary.agents} |{' '}
                  <strong>Last Data Date:</strong> {importStatus.summary.lastDataDate || 'N/A'}
                </div>
                {importStatus.summary.warnings?.length > 0 && (
                  <div className="text-amber-800 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 p-2 rounded border border-amber-200 dark:border-amber-500/30 mt-2">
                    <span className="font-semibold">Warnings ({importStatus.summary.warnings.length}):</span>
                    <ul className="list-disc list-inside mt-1 space-y-0.5">
                      {importStatus.summary.warnings.map((w: string, i: number) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {importStatus.error && <div className="mt-1 font-mono text-[11px]">{importStatus.error}</div>}
          </div>
        )}
      </div>

      {/* Section: Live Google Sheets Sync (Apps Script) */}
      <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-fg">Link Live Google Sheet (Automated Daily Sync)</h2>
          </div>
          <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-500/30">
            Webhook API
          </span>
        </div>

        <p className="text-xs text-slate-600 dark:text-fg-2">
          Sync your Google Sheet directly into the dashboard with a 2-minute Apps Script. It updates caller performance, recalibrates leaderboard rankings, and refreshes the team view every night automatically.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line rounded-lg p-3">
            <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 font-mono block mb-1">
              Dashboard Webhook URL
            </span>
            <code className="text-xs font-mono font-bold text-slate-900 dark:text-fg select-all break-all">
              {window.location.origin}/api/sync
            </code>
          </div>
          <div className="bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line rounded-lg p-3">
            <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 font-mono block mb-1">
              Sync Secret Header (X-Sync-Key)
            </span>
            <code className="text-xs font-mono font-bold text-indigo-700 dark:text-indigo-400 select-all">
              CHANGE_ME_TO_24_OR_MORE_RANDOM_CHARACTERS
            </code>
          </div>
        </div>

        {/* 3-Step Setup Instructions */}
        <div className="border border-slate-200 dark:border-line rounded-lg p-4 bg-slate-50/60 dark:bg-raised/60 space-y-3">
          <span className="text-xs font-bold text-slate-800 dark:text-fg uppercase tracking-wider block">
            Setup Instructions (3 Simple Steps)
          </span>
          <ol className="text-xs text-slate-700 dark:text-fg-2 space-y-2 list-decimal list-inside font-medium">
            <li>
              Open your Google Sheet{' '}
              <a
                href="https://docs.google.com/spreadsheets/d/1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk/edit?usp=sharing"
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-700 dark:text-emerald-400 underline font-semibold hover:text-emerald-900 inline-flex items-center gap-1"
              >
                (Open Sheet ↗)
              </a>{' '}
              &rarr; Click <strong>Extensions</strong> in the top menu &rarr; select <strong>Apps Script</strong>.
            </li>
            <li>
              Delete any existing code in the script editor, paste the script below, and click <strong>Save</strong> (disk icon).
            </li>
            <li>
              Click the <strong>Triggers</strong> icon (clock on the left) &rarr; <strong>Add Trigger</strong> &rarr; Run <code className="bg-slate-200 dark:bg-line px-1 py-0.5 rounded font-mono">syncDataToDashboard</code> &rarr; select <strong>Time-driven</strong> &rarr; <strong>Day timer</strong> (e.g. 2:00 AM – 3:00 AM IST).
            </li>
          </ol>
        </div>

        {/* Copyable Script Box */}
        <div className="relative">
          <div className="flex items-center justify-between bg-slate-800 text-slate-200 px-4 py-2 rounded-t-lg text-xs font-mono">
            <span className="flex items-center gap-1.5 font-bold">
              <Code className="w-3.5 h-3.5 text-amber-400" /> Google Apps Script Code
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
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white font-sans text-xs font-semibold transition"
            >
              {copiedScript ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied!
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" /> Copy Code
                </>
              )}
            </button>
          </div>
          <pre className="p-4 bg-slate-900 text-slate-300 font-mono text-[11px] rounded-b-lg overflow-x-auto max-h-60 leading-relaxed border border-slate-800">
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
      <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-2">
          <Database className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          <h2 className="text-base font-bold text-slate-900 dark:text-fg">Demo Users (3)</h2>
        </div>
        <p className="text-xs text-slate-600 dark:text-fg-2 mb-4">
          Creates exactly <strong>3 demo users</strong>: 1 HO Caller (Dighe), 1 Store Caller (Andheri) and 1 Pre Sales agent (Dighe), with sample data from the cycle start up to the chosen date. All are marked <code className="bg-slate-100 dark:bg-hover px-1 py-0.5 rounded text-blue-700 dark:text-blue-400">isTest = true</code>: once test mode is off they stay out of leaderboards and team totals, and <strong>Clear All Test Data</strong> removes them. A blank login email gets a placeholder that nobody can sign in with; you can still open that demo user from the Team view.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-4">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-fg-2 mb-1">
              HO Caller demo login email (Dighe)
            </label>
            <input
              type="email"
              value={dummyForm.hoEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, hoEmail: e.target.value })}
              placeholder="personal Gmail"
              className="w-full text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-2 text-slate-800 dark:text-fg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-fg-2 mb-1">
              Store Caller demo login email (Andheri)
            </label>
            <input
              type="email"
              value={dummyForm.storeEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, storeEmail: e.target.value })}
              placeholder="personal Gmail"
              className="w-full text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-2 text-slate-800 dark:text-fg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-fg-2 mb-1">
              Pre Sales demo login email (Dighe (Pre Sales))
            </label>
            <input
              type="email"
              value={dummyForm.preSalesEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, preSalesEmail: e.target.value })}
              placeholder="personal Gmail"
              className="w-full text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-2 text-slate-800 dark:text-fg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-fg-2 mb-1">
              Dighe TL login email (optional)
            </label>
            <input
              type="email"
              value={dummyForm.tlDigheEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, tlDigheEmail: e.target.value })}
              className="w-full text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-2 text-slate-800 dark:text-fg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-fg-2 mb-1">
              Andheri TL login email (optional)
            </label>
            <input
              type="email"
              value={dummyForm.tlAndheriEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, tlAndheriEmail: e.target.value })}
              className="w-full text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-2 text-slate-800 dark:text-fg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-fg-2 mb-1">
              Test Manager login email (optional)
            </label>
            <input
              type="email"
              value={dummyForm.managerEmail}
              onChange={(e) => setDummyForm({ ...dummyForm, managerEmail: e.target.value })}
              className="w-full text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-2 text-slate-800 dark:text-fg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-fg-2 mb-1">
              Data Up To (YYYY-MM-DD)
            </label>
            <input
              type="date"
              value={dummyForm.dataUpTo}
              onChange={(e) => setDummyForm({ ...dummyForm, dataUpTo: e.target.value })}
              className="w-full text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-2 text-slate-800 dark:text-fg"
            />
          </div>

          <div className="flex items-end">
            <button
              onClick={() => createDemoUsers()}
              disabled={dummyStatus.loading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow-sm transition"
            >
              {dummyStatus.loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" /> Working...
                </>
              ) : (
                <>
                  <Database className="w-4 h-4" /> Create 3 Demo Users
                </>
              )}
            </button>
          </div>

          <div className="flex items-end">
            <button
              onClick={resetDemoData}
              disabled={dummyStatus.loading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow-sm transition"
            >
              <Trash2 className="w-4 h-4" /> Reset: Clear Test Data + Create 3
            </button>
          </div>
        </div>

        {dummyStatus.result && (
          <div
            className={`p-4 rounded-lg text-xs ${
              dummyStatus.result === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                : 'bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30'
            }`}
          >
            <div className="font-bold flex items-center gap-2">
              {dummyStatus.result === 'ok' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Demo users created successfully!
                </>
              ) : (
                <>
                  <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" /> Demo user creation failed
                </>
              )}
            </div>
            {dummyStatus.summary && (
              <div className="mt-2 text-slate-700 dark:text-fg-2">
                {dummyStatus.result === 'ok' ? (
                  <>
                    Created <strong>{dummyStatus.summary.agents ?? 3}</strong> demo users (HO Caller, Store Caller, Pre Sales) and their access records.
                  </>
                ) : (
                  <span className="font-mono text-[11px]">
                    {dummyStatus.summary.error ||
                      (dummyStatus.summary.warnings && dummyStatus.summary.warnings.join('; ')) ||
                      'Unknown error'}
                  </span>
                )}
                {dummyStatus.result === 'ok' && dummyStatus.summary.warnings?.length > 0 && (
                  <div className="mt-2 text-amber-800 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 p-2 rounded border border-amber-200 dark:border-amber-500/30">
                    {dummyStatus.summary.warnings.join('; ')}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Section 5: AI Coaching Suggestions (Gemini Flash) */}
      <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-fg">
                AI Coaching Suggestions (Gemini Flash)
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-fg-2">
              Rewrites rule-based suggestions into short, upbeat Diwali sales coaching messages. Only runs on the server; the browser and Simulator never call Gemini. Numbers are strictly validated before saving.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={handleTestAi}
              disabled={testAiLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-400 text-xs font-bold rounded-lg border border-indigo-200 dark:border-indigo-500/30 shadow-xs transition disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 ${testAiLoading ? 'animate-spin' : ''}`} />
              {testAiLoading ? 'Testing Gemini...' : 'Test AI text (Dry-Run)'}
            </button>

            <button
              onClick={handleGenerateAiAll}
              disabled={generateAllLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg shadow-sm transition disabled:opacity-50"
            >
              <Bot className={`w-3.5 h-3.5 ${generateAllLoading ? 'animate-spin' : ''}`} />
              {generateAllLoading ? 'Generating & Saving...' : 'Generate AI text for all agents'}
            </button>
          </div>
        </div>

        {/* AI Settings Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 dark:bg-raised p-4 rounded-xl border border-slate-200 dark:border-line">
          {/* Switch: config/app.aiEnabled */}
          <div className="flex items-center justify-between p-3 bg-white dark:bg-panel rounded-lg border border-slate-200 dark:border-line">
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-fg block">AI Suggestions Active</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                {aiEnabled ? 'Gemini rewrites suggestions on import' : 'Rule text is shown without AI calls'}
              </span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={aiEnabled}
                disabled={savingAiConfig}
                onChange={(e) => updateAiConfig(e.target.checked, aiTone)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-200 dark:bg-line peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
            </label>
          </div>

          {/* Select: config/app.aiTone */}
          <div className="flex items-center justify-between p-3 bg-white dark:bg-panel rounded-lg border border-slate-200 dark:border-line">
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-fg block">Coaching Tone</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                Language style for motivational messages
              </span>
            </div>
            <select
              value={aiTone}
              disabled={savingAiConfig}
              onChange={(e) => updateAiConfig(aiEnabled, e.target.value as 'english' | 'hinglish')}
              className="text-xs font-semibold border border-slate-300 dark:border-line-strong rounded-lg px-3 py-1.5 bg-white dark:bg-panel text-slate-800 dark:text-fg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="english">English (Simple & Friendly)</option>
              <option value="hinglish">Hinglish (Casual Hindi-English mix)</option>
            </select>
          </div>
        </div>

        {/* Generate AI For All Status Result */}
        {generateAllResult && (
          <div className={`p-4 rounded-xl text-xs ${
            generateAllResult.error
              ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30'
              : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
          }`}>
            {generateAllResult.error ? (
              <div className="font-semibold flex items-center gap-1.5">
                <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                {generateAllResult.error}
              </div>
            ) : (
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Generated AI suggestions: {generateAllResult.okCount} OK, {generateAllResult.failedCount} failed
                {generateAllResult.pendingCount ? `, ${generateAllResult.pendingCount} not reached in time (run it again)` : ''} out of {generateAllResult.total} agents in the active cycle. Saved to Firestore.
              </div>
            )}
          </div>
        )}

        {/* Test AI Report (3 columns: defaultText, Gemini text, and check result) */}
        {testAiReport && (
          <div className="border border-slate-200 dark:border-line rounded-xl overflow-hidden">
            <div className="p-3 bg-slate-100 dark:bg-hover border-b border-slate-200 dark:border-line flex items-center justify-between text-xs">
              <span className="font-bold text-slate-800 dark:text-fg">
                Dry-Run AI Validation Report {testAiReport.agentName ? `(${testAiReport.agentName})` : ''}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Dry-run results are validated against strict number & word count rules without modifying Firestore.
              </span>
            </div>

            {testAiReport.error ? (
              <div className="p-4 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10">
                {testAiReport.error}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700 dark:text-fg-2 border-collapse">
                  <thead className="bg-slate-50 dark:bg-raised border-b border-slate-200 dark:border-line text-slate-500 dark:text-slate-400 uppercase font-semibold text-[10px] tracking-wider">
                    <tr>
                      <th className="py-2.5 px-4 w-1/3">Default Text (Rule)</th>
                      <th className="py-2.5 px-4 w-1/3">Gemini Text (AI)</th>
                      <th className="py-2.5 px-4 w-1/3">Check Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-line">
                    {testAiReport.items?.map((item, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-4 text-slate-600 dark:text-fg-2 align-top">
                          <span className="font-mono text-[10px] text-slate-400 block mb-0.5">
                            [{item.id}]
                          </span>
                          {item.defaultText}
                        </td>
                        <td className="py-3 px-4 text-slate-900 dark:text-fg font-medium align-top">
                          {item.geminiText}
                        </td>
                        <td className="py-3 px-4 align-top">
                          {item.status === 'passed' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              Passed (Numbers & words match)
                            </span>
                          ) : (
                            <div>
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30">
                                <AlertTriangle className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                Dropped
                              </span>
                              {item.reason && (
                                <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 font-sans">
                                  {item.reason}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section 6: Clear Test Data (test mode only) */}
      {testMode && (
      <div className="bg-white dark:bg-panel border border-rose-200 dark:border-rose-500/30 rounded-xl p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-fg">Clear Test Data</h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-fg-2">
              Deletes all agent records, access accounts, and leaderboards entries where <code className="bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 px-1 py-0.5 rounded font-mono">isTest == true</code> in the active cycle. Real imported agents remain untouched.
            </p>
          </div>
          <button
            onClick={clearTestData}
            disabled={clearStatus.loading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow-sm transition"
          >
            {clearStatus.loading ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> Clearing...
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4" /> Clear All Test Data
              </>
            )}
          </button>
        </div>

        {clearStatus.result && (
          <div className="mt-4 p-3 bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line rounded-lg text-xs font-medium text-slate-700 dark:text-fg-2">
            {clearStatus.result}
          </div>
        )}
      </div>
      )}

      {/* Roles & access management */}
      <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-2 mb-1">
          <ShieldAlert className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-base font-bold text-slate-900 dark:text-fg">
            Roles & Access (Super Admin & Manager accounts)
          </h2>
        </div>
        <p className="text-xs text-slate-600 dark:text-fg-2">
          Configure which Google accounts have <strong>Super Admin</strong> (full system & test control) or <strong>Manager</strong> (cross-location team overview & 3 leaderboards) privileges in <code className="bg-slate-100 dark:bg-hover px-1 py-0.5 rounded text-indigo-700 dark:text-indigo-400">config/app</code>.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
          {/* Super Admins */}
          <div className="bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line rounded-lg p-4">
            <span className="text-xs font-bold text-slate-800 dark:text-fg uppercase tracking-wider block mb-2">
              Super Admins ({appConfig?.superAdmins?.length || 0})
            </span>
            <div className="flex flex-wrap gap-2">
              {appConfig?.superAdmins?.map((email) => (
                <span
                  key={email}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-100 dark:bg-indigo-500/15 text-indigo-900 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-500/30 rounded-md text-xs font-medium font-mono"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  {email}
                </span>
              ))}
            </div>
          </div>

          {/* Managers */}
          <div className="bg-slate-50 dark:bg-raised border border-slate-200 dark:border-line rounded-lg p-4">
            <span className="text-xs font-bold text-slate-800 dark:text-fg uppercase tracking-wider block mb-2">
              Managers ({appConfig?.managers?.length || 0})
            </span>
            <div className="flex flex-wrap gap-2 mb-3">
              {(!appConfig?.managers || appConfig.managers.length === 0) ? (
                <span className="text-xs text-slate-400 italic">No managers configured.</span>
              ) : (
                appConfig.managers.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-100 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30 rounded-md text-xs font-medium font-mono"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    {email}
                    <button
                      onClick={() => handleRemoveManager(email)}
                      disabled={savingManagers}
                      title={`Revoke Manager role from ${email}`}
                      className="text-emerald-700 dark:text-emerald-400 hover:text-rose-600 font-bold ml-1 transition"
                    >
                      ×
                    </button>
                  </span>
                ))
              )}
            </div>

            {/* Add Manager Form */}
            <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-line">
              <input
                type="email"
                placeholder="Add manager email (e.g. testmanager.tsc@gmail.com)"
                value={newManagerInput}
                onChange={(e) => setNewManagerInput(e.target.value)}
                className="flex-1 text-xs border border-slate-300 dark:border-line-strong rounded-lg px-3 py-1.5 text-slate-800 dark:text-fg bg-white dark:bg-panel"
              />
              <button
                onClick={handleAddManager}
                disabled={savingManagers || !newManagerInput.trim()}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow-xs transition"
              >
                {savingManagers ? 'Saving...' : 'Grant Manager'}
              </button>
            </div>

            {managerSaveMsg && (
              <div
                className={`mt-2 text-xs font-medium ${
                  managerSaveMsg.type === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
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
      <div className="bg-white dark:bg-panel border border-slate-200 dark:border-line rounded-xl overflow-hidden shadow-sm">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-line bg-slate-50 dark:bg-raised flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-600 dark:text-fg-2" />
            <h3 className="text-xs font-bold text-slate-800 dark:text-fg uppercase tracking-wider">
              Sync Logs (Last 30 Records)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <DateRangeFilter from={from} to={to} min={minDay} max={maxDay} onChange={setRange} />
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {shownLogs.length} of {syncLogs.length} events
            </span>
          </div>
        </div>

        {syncLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No sync logs recorded yet. Run a dummy generation or upload an .xlsx file to see logs.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100 dark:bg-hover text-slate-600 dark:text-fg-2 sticky top-0 border-b border-slate-200 dark:border-line">
                <tr>
                  <SortTh sort={logSort} k="time" className="py-2.5 px-4 font-semibold">Timestamp (UTC/IST)</SortTh>
                  <SortTh sort={logSort} k="source" className="py-2.5 px-4 font-semibold">Source</SortTh>
                  <SortTh sort={logSort} k="status" className="py-2.5 px-4 font-semibold">Status</SortTh>
                  <SortTh sort={logSort} k="rows" className="py-2.5 px-4 font-semibold">Rows</SortTh>
                  <SortTh sort={logSort} k="agents" className="py-2.5 px-4 font-semibold">Agents</SortTh>
                  <SortTh sort={logSort} k="date" className="py-2.5 px-4 font-semibold">Last Data Date</SortTh>
                  <th className="py-2.5 px-4 font-semibold">Notes & Warnings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-line font-mono text-[11px]">
                {logSort.sorted.map((log: any, idx: number) => (
                  <tr key={log.id || idx} className="hover:bg-slate-50">
                    <td className="py-2 px-4 text-slate-600 dark:text-fg-2 whitespace-nowrap">
                      {new Date(log.time).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                    </td>
                    <td className="py-2 px-4">
                      <span className="font-semibold text-slate-700 dark:text-fg-2 bg-slate-100 dark:bg-hover px-2 py-0.5 rounded font-sans text-[10px]">
                        {log.source}
                      </span>
                    </td>
                    <td className="py-2 px-4">
                      {log.result === 'ok' ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 rounded font-sans text-[10px]">
                          OK
                        </span>
                      ) : (
                        <span className="text-rose-700 dark:text-rose-400 font-semibold bg-rose-50 dark:bg-rose-500/10 px-2 py-0.5 rounded font-sans text-[10px]">
                          ERROR
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-slate-800 dark:text-fg">{log.rows || 0}</td>
                    <td className="py-2 px-4 text-slate-800 dark:text-fg">{log.agents || 0}</td>
                    <td className="py-2 px-4 text-slate-600 dark:text-fg-2">{log.lastDataDate || '-'}</td>
                    <td className="py-2 px-4 font-sans text-slate-600 dark:text-fg-2 text-[11px]">
                      {log.error && <div className="text-rose-600 dark:text-rose-400 font-medium">{log.error}</div>}
                      {log.warnings?.length > 0 && (
                        <div className="text-amber-700 dark:text-amber-400">{log.warnings.join('; ')}</div>
                      )}
                      {!log.error && (!log.warnings || log.warnings.length === 0) && (
                        <span className="text-slate-400">Clean sync</span>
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
