import React, { useState, useEffect } from 'react';
import { lazyView } from '../utils/lazyView';
import { AgentRecord, AgentType, Cycle, Plan, PreSalesPlan } from '../shared/types';
import {
  defaultHOPlan,
  defaultPreSalesPlan,
  defaultSTOREPlan,
  getPreSalesPlan,
  getRevenuePlan,
  paysIncentive,
} from '../shared/plans';
import { metricsFromTotals, preSalesMetricsFromTotals } from '../shared/incentive';
import { TabItem, Tabs } from './Tabs';
const ActualTab = lazyView<React.ComponentProps<typeof import('./ActualTab')['ActualTab']>>(() => import('./ActualTab'), 'ActualTab');
const TargetOverview = lazyView<React.ComponentProps<typeof import('./TargetOverview')['TargetOverview']>>(() => import('./TargetOverview'), 'TargetOverview');
const TargetTab = lazyView<React.ComponentProps<typeof import('./TargetTab')['TargetTab']>>(() => import('./TargetTab'), 'TargetTab');
const SimulatorTab = lazyView<React.ComponentProps<typeof import('./SimulatorTab')['SimulatorTab']>>(() => import('./SimulatorTab'), 'SimulatorTab');
const PreSalesActualTab = lazyView<React.ComponentProps<typeof import('./PreSalesActualTab')['PreSalesActualTab']>>(() => import('./PreSalesActualTab'), 'PreSalesActualTab');
const PreSalesSimulatorTab = lazyView<React.ComponentProps<typeof import('./PreSalesSimulatorTab')['PreSalesSimulatorTab']>>(() => import('./PreSalesSimulatorTab'), 'PreSalesSimulatorTab');
const AgentLeaderboardTab = lazyView<React.ComponentProps<typeof import('./AgentLeaderboardTab')['AgentLeaderboardTab']>>(() => import('./AgentLeaderboardTab'), 'AgentLeaderboardTab');
const TeamRevenueTab = lazyView<React.ComponentProps<typeof import('./TeamRevenueTab')['TeamRevenueTab']>>(() => import('./TeamRevenueTab'), 'TeamRevenueTab');
const RawDataView = lazyView<React.ComponentProps<typeof import('./RawDataView')['RawDataView']>>(() => import('./RawDataView'), 'RawDataView');
const DayOnDayView = lazyView<React.ComponentProps<typeof import('./DayOnDayView')['DayOnDayView']>>(() => import('./DayOnDayView'), 'DayOnDayView');
const CallMetricsTab = lazyView<React.ComponentProps<typeof import('./CallMetricsTab')['CallMetricsTab']>>(() => import('./CallMetricsTab'), 'CallMetricsTab');
const RosterTab = lazyView<React.ComponentProps<typeof import('./RosterTab')['RosterTab']>>(() => import('./RosterTab'), 'RosterTab');
const HomeTab = lazyView<React.ComponentProps<typeof import('./HomeTab')['HomeTab']>>(() => import('./HomeTab'), 'HomeTab');
const TrainingsTab = lazyView<React.ComponentProps<typeof import('./TrainingsTab')['TrainingsTab']>>(() => import('./TrainingsTab'), 'TrainingsTab');
const BreaksAdherenceTab = lazyView<React.ComponentProps<typeof import('./BreaksAdherenceTab')['BreaksAdherenceTab']>>(() => import('./BreaksAdherenceTab'), 'BreaksAdherenceTab');
import { StaleBanner } from './StaleBanner';
import { useRosterStatus, useTrainingStatus } from '../utils/rosterApi';
import { StackedSection, StackedSections } from './StackedSections';
import { calculateProjection, calculateRemainingWorkingDays } from '../shared/planning';
import {
  RefreshCw,
  Home,
  CalendarDays,
  ArrowLeft,
  TrendingUp,
  FileSpreadsheet,
  PhoneCall,
  Timer,
  GraduationCap,
} from 'lucide-react';
import { soundFx } from '../utils/audio';

interface AgentViewProps {
  officialEmail: string;
  getIdToken: () => Promise<string>;
  onBack?: () => void;
}

type AgentTab = 'home' | 'revenue' | 'calls' | 'breaks' | 'roster' | 'rawData' | 'trainings';

export function AgentView({ officialEmail, getIdToken, onBack }: AgentViewProps) {
  // A link can open a tab directly: #roster, #trainings, #revenue, #calls, #breaks, #rawData
  const [activeTab, setActiveTab] = useState<AgentTab>(() => {
    const h = typeof window !== 'undefined' ? window.location.hash.replace('#', '') : '';
    return (['revenue', 'calls', 'breaks', 'roster', 'rawData', 'trainings'] as const).find((t) => t === h) || 'home';
  });
  // The Roster tab appears only when rostering is switched on for this person (and the agent's team is in the pilot)
  const { status: rosterStatus, refresh: refreshRoster } = useRosterStatus(getIdToken);
  const { status: trainingStatus, refresh: refreshTrainings } = useTrainingStatus(getIdToken);
  // Scrolls the Revenue page to a section from a button inside another section
  const [jumpTo, setJumpTo] = useState<{ id: string; n: number } | null>(null);
  const jump = (id: string) => {
    soundFx.playPop();
    setJumpTo((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
  };
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [simPresetSales, setSimPresetSales] = useState<number | undefined>(undefined);

  const [agentRecord, setAgentRecord] = useState<AgentRecord | null>(null);
  const [cycle, setCycle] = useState<Cycle | null>(null);

  const fetchData = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const token = await getIdToken();
      const res = await fetch(
        `/api/agent-data?officialEmail=${encodeURIComponent(officialEmail)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `HTTP ${res.status}`);
      }

      const data = await res.json();
      setAgentRecord(data.agentRecord);
      setCycle(data.cycle);
    } catch (err: any) {
      console.error('Error fetching agent view:', err);
      setError(err?.message || 'Failed to load agent data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [officialEmail]);

  if (loading) {
    return (
      <div className="loading">
        <RefreshCw className="icon icon-spin" aria-hidden />
        Loading your figures...
      </div>
    );
  }

  if (error) {
    return (
      <div className="panel empty">
        <h2>Could not load agent record</h2>
        <p>{error}</p>
        <div className="actions">
          <button type="button" onClick={() => fetchData(true)} className="btn btn-primary">
            Try again
          </button>
          {onBack && (
            <button type="button" onClick={onBack} className="btn">
              Go back
            </button>
          )}
        </div>
      </div>
    );
  }

  // Active plan fallback
  const activeCycle = cycle || {
    name: 'Diwali 2026',
    startDate: '2026-10-01',
    endDate: '2026-11-30',
    status: 'active' as const,
    workingDaysPerWeek: 6,
    plans: {
      HO: defaultHOPlan,
      STORE: defaultSTOREPlan,
      PRE_SALES: defaultPreSalesPlan,
    },
  };

  const agentType: AgentType = agentRecord?.agentType || 'STORE';
  const isPreSales = agentType === 'PRE_SALES';
  // HO / Store agents use the revenue plan; Pre Sales agents use their own plan
  const plan: Plan = getRevenuePlan(activeCycle, agentType === 'HO' ? 'HO' : 'STORE', agentRecord?.location);
  const preSalesPlan: PreSalesPlan = getPreSalesPlan(activeCycle);

  // No incentive for these agents in this cycle: the payout screens and the Simulator go
  const paid = paysIncentive(isPreSales ? preSalesPlan : plan);

  const lastDataDate = agentRecord?.lastDataDate || '';

  // Simulator starting values
  const totals = agentRecord?.totals || {
    sales: 0,
    orders: 0,
    connects: 0,
    talkSeconds: 0,
    visitsBooked: 0,
    visitsAttributed: 0,
    activeDays: 0,
  };
  const quality = agentRecord?.quality || { audits: 0, score: 0 };
  const remainingWorkingDays = calculateRemainingWorkingDays(
    lastDataDate,
    activeCycle.startDate,
    activeCycle.endDate,
    activeCycle.workingDaysPerWeek
  );

  // The same rounding as the real calculation (whole numbers, quality rounded), so the Simulator starts
  // exactly where the Actual tab is. With no data yet, it starts at the top of the plan's bands.
  const actualMetrics = metricsFromTotals(totals, quality, agentRecord?.absentDays ?? null);

  const initialSales = totals.activeDays > 0
    ? Math.round(calculateProjection(totals.sales, totals.activeDays, remainingWorkingDays))
    : plan.target;

  const initialAvgConnects = totals.activeDays > 0
    ? actualMetrics.avgConnects
    : plan.bonuses.connects.high;

  const initialAvgTalkMinutes = totals.activeDays > 0
    ? actualMetrics.avgTalkMinutes
    : plan.bonuses.talkMinutes.high;

  const initialQualityScore = actualMetrics.qualityScore ?? 0;

  const initialVisits = totals.activeDays > 0
    ? Math.round(
        calculateProjection(
          totals.visitsAttributed,
          totals.activeDays,
          remainingWorkingDays
        )
      )
    : [...plan.visitTiers].sort((a, b) => a.min - b.min)[0]?.min ?? 0;

  // Pre Sales simulator starting values (current averages, or the first tier / gate before any data)
  const psMetrics = preSalesMetricsFromTotals(totals, quality, preSalesPlan);
  const psHasData = totals.activeDays > 0;
  const initialPsCalls = psHasData ? psMetrics.avgCalls : preSalesPlan.calls[0]?.min ?? 100;
  const initialPsTalk = psHasData ? psMetrics.avgTalkSeconds : preSalesPlan.talkSeconds[0]?.min ?? 165;
  const initialPsQuality = psMetrics.qualityScore ?? (psHasData ? 0 : preSalesPlan.qualityGate);

  const actualTotalIncentive = agentRecord?.result?.total || 0;

  const leaderboardSection: StackedSection = {
    id: 'leaderboard',
    title: 'Leaderboard',
    node: (
      <AgentLeaderboardTab
        getIdToken={getIdToken}
        currentAgentEmail={agentRecord?.officialEmail || officialEmail}
        currentLocation={agentRecord?.location || ''}
        currentAgentType={agentType}
        paid={paid}
      />
    ),
  };
  const revenueSections: StackedSection[] = isPreSales
    ? [
        {
          id: 'actual',
          title: 'Actual',
          node: <PreSalesActualTab agentRecord={agentRecord} plan={preSalesPlan} cycle={activeCycle} />,
        },
        {
          id: 'simulator',
          title: 'Simulator',
          node: (
            <PreSalesSimulatorTab
              plan={preSalesPlan}
              initialCalls={initialPsCalls}
              initialTalkSeconds={initialPsTalk}
              initialQualityScore={initialPsQuality}
              actualTotalIncentive={actualTotalIncentive}
            />
          ),
        },
        leaderboardSection,
      ]
    : [
        {
          id: 'overview',
          title: 'Overview',
          node: (
            <TargetOverview
              agentRecord={agentRecord}
              plan={plan}
              cycle={activeCycle}
              onSimulate={(targetSales) => {
                setSimPresetSales(targetSales);
                jump('simulator');
              }}
            />
          ),
        },
        {
          id: 'actual',
          title: 'Actual',
          node: (
            <ActualTab
              agentRecord={agentRecord}
              plan={plan}
            />
          ),
        },
        {
          id: 'target',
          title: 'Targets & Goals',
          node: (
            <TargetTab
              agentRecord={agentRecord}
              plan={plan}
              cycle={activeCycle}
              onNavigateToSimulator={(targetSales) => {
                setSimPresetSales(targetSales);
                jump('simulator');
              }}
            />
          ),
        },
        {
          id: 'simulator',
          title: 'Simulator',
          node: (
            <SimulatorTab
              plan={plan}
              initialSales={initialSales}
              initialAvgConnects={initialAvgConnects}
              initialAvgTalkMinutes={initialAvgTalkMinutes}
              initialQualityScore={initialQualityScore}
              initialVisits={initialVisits}
              initialActiveDays={agentRecord?.totals?.activeDays ?? 0}
              actualTotalIncentive={actualTotalIncentive}
              presetSales={simPresetSales}
            />
          ),
        },
        leaderboardSection,
        {
          id: 'team-revenue',
          title: 'Team Revenue',
          node: <TeamRevenueTab getIdToken={getIdToken} agentLocation={agentRecord?.location || 'Dighe'} />,
        },
        {
          id: 'day-on-day',
          title: 'Day-on-Day',
          node: (
            <DayOnDayView
              userRole="agent"
              targetAgentEmail={agentRecord?.officialEmail || officialEmail}
              targetAgentName={agentRecord?.name}
              lockAgent={true}
              userLocation={agentRecord?.location}
              getIdToken={getIdToken}
            />
          ),
        },
      ];

  const tabs: TabItem<AgentTab>[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'revenue', label: 'Revenue', icon: TrendingUp },
    { id: 'calls', label: 'Calls', icon: PhoneCall },
    { id: 'breaks', label: 'Breaks', icon: Timer },
  ];
  if (rosterStatus?.enabled) tabs.push({ id: 'roster', label: 'Roster', icon: CalendarDays, badge: rosterStatus.badge });
  tabs.push({ id: 'rawData', label: 'Raw data', icon: FileSpreadsheet });
  // Trainings (PKTs) are the agent's own, so not when staff open an agent
  if (!onBack && trainingStatus) tabs.push({ id: 'trainings', label: 'Trainings', icon: GraduationCap, badge: trainingStatus.pending });

  return (
    <div className="stack">
      {/* Outdated data warning: latest data date more than 2 days old */}
      <StaleBanner date={lastDataDate} />

      <div>
        <div className="pagehead">
          <div>
            <h1>{agentRecord?.name || 'Caller performance'}</h1>
            <p>
              {agentType === 'HO' ? 'HO caller' : agentType === 'PRE_SALES' ? 'Pre Sales' : 'Store caller'}
              {agentRecord?.location ? `, ${agentRecord.location}` : ''}
              {lastDataDate ? '' : '. No cycle data recorded'}
            </p>
          </div>
          <div className="actions">
            {onBack && (
              <button type="button" onClick={onBack} className="btn">
                <ArrowLeft className="icon" aria-hidden />
                Back to team
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                soundFx.playPop();
                fetchData(true);
              }}
              disabled={refreshing}
              className="btn"
              aria-label="Refresh data"
            >
              <RefreshCw className={`icon ${refreshing ? 'icon-spin' : ''}`} aria-hidden />
              <span className="btn-label">Refresh</span>
            </button>
          </div>
        </div>
        <Tabs
          items={tabs}
          active={activeTab}
          onChange={(id) => {
            soundFx.playPop();
            setActiveTab(id);
          }}
        />
      </div>

      {/* Revenue: Actual, Targets & Goals, Simulator, Leaderboard, Team Revenue and Day-on-Day in one view */}
      {/* Main Tab Body */}
      {activeTab === 'home' ? (
        <HomeTab agentRecord={agentRecord} plan={isPreSales ? null : plan} isPreSales={isPreSales} paid={paid} getIdToken={getIdToken} />
      ) : activeTab === 'calls' ? (
        <CallMetricsTab agentRecord={agentRecord} isPreSales={isPreSales} />
      ) : activeTab === 'breaks' ? (
        <BreaksAdherenceTab agentRecord={agentRecord} getIdToken={getIdToken} />
      ) : activeTab === 'roster' && rosterStatus?.enabled ? (
        <RosterTab
          getIdToken={getIdToken}
          agentEmail={onBack ? agentRecord?.officialEmail || officialEmail : undefined}
          readOnly={Boolean(onBack)}
          onChanged={refreshRoster}
        />
      ) : activeTab === 'trainings' && !onBack ? (
        <TrainingsTab getIdToken={getIdToken} onChanged={refreshTrainings} />
      ) : activeTab === 'rawData' ? (
        <RawDataView
          userRole="agent"
          targetAgentEmail={agentRecord?.officialEmail || officialEmail}
          targetAgentName={agentRecord?.name}
          lockAgent={true}
          getIdToken={getIdToken}
        />
      ) : (
        <StackedSections sections={paid ? revenueSections : revenueSections.filter((s) => s.id !== 'simulator')} jumpTo={jumpTo} />
      )}
    </div>
  );
}
