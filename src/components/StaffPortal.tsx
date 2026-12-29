import React, { lazy, Suspense, useState } from 'react';
import { lazyView } from '../utils/lazyView';
import { useRosterStatus } from '../utils/rosterApi';
import { TabItem, Tabs } from './Tabs';
const StaffRosterTab = lazyView<React.ComponentProps<typeof import('./StaffRosterTab')['StaffRosterTab']>>(() => import('./StaffRosterTab'), 'StaffRosterTab');
const TeamView = lazyView<React.ComponentProps<typeof import('./TeamView')['TeamView']>>(() => import('./TeamView'), 'TeamView');
const Leaderboards = lazyView<React.ComponentProps<typeof import('./Leaderboards')['Leaderboards']>>(() => import('./Leaderboards'), 'Leaderboards');
const SyncStatus = lazyView<React.ComponentProps<typeof import('./SyncStatus')['SyncStatus']>>(() => import('./SyncStatus'), 'SyncStatus');
const AgentView = lazyView<React.ComponentProps<typeof import('./AgentView')['AgentView']>>(() => import('./AgentView'), 'AgentView');
const RawDataView = lazyView<React.ComponentProps<typeof import('./RawDataView')['RawDataView']>>(() => import('./RawDataView'), 'RawDataView');
const DayOnDayView = lazyView<React.ComponentProps<typeof import('./DayOnDayView')['DayOnDayView']>>(() => import('./DayOnDayView'), 'DayOnDayView');
const TeamSummaryView = lazyView<React.ComponentProps<typeof import('./TeamSummaryView')['TeamSummaryView']>>(() => import('./TeamSummaryView'), 'TeamSummaryView');
const TrainingsStaff = lazyView<React.ComponentProps<typeof import('./TrainingsStaff')['TrainingsStaff']>>(() => import('./TrainingsStaff'), 'TrainingsStaff');
const CohortReportView = lazyView<React.ComponentProps<typeof import('./CohortReportView')['CohortReportView']>>(() => import('./CohortReportView'), 'CohortReportView');

// The Admin console (with the Excel reader) is only for the Super Admin, so it is loaded on demand and
// never slows down the phones of agents, TLs and managers.
const TestCenter = lazy(() => import('./TestCenter').then((m) => ({ default: m.TestCenter })));
import {
  Users,
  Trophy,
  Activity,
  TestTube,
  ShieldCheck,
  FileSpreadsheet,
  CalendarDays,
  Gauge,
  Lock,
  GraduationCap,
} from 'lucide-react';

interface StaffPortalProps {
  userRole: 'superAdmin' | 'manager' | 'tl';
  userEmail: string;
  userLocation?: string;
  activeCycleId: string;
  cycleName?: string;
  testMode?: boolean;
  /** The private cohort report tab, only for its listed viewers (the server decides). */
  cohortReport?: boolean;
  getIdToken: () => Promise<string>;
}

type StaffTab = 'team' | 'roster' | 'summary' | 'cohort' | 'leaderboards' | 'dod' | 'rawData' | 'syncStatus' | 'admin' | 'trainings';

export function StaffPortal({
  userRole,
  userEmail,
  userLocation,
  activeCycleId,
  cycleName,
  testMode = false,
  cohortReport = false,
  getIdToken,
}: StaffPortalProps) {
  const [activeTab, setActiveTab] = useState<StaffTab>('team');
  const [selectedAgentEmail, setSelectedAgentEmail] = useState<string | null>(null);
  // The Roster tab appears only when rostering is switched on for this person; the badge counts requests waiting for a decision
  const { status: rosterStatus, refresh: refreshRoster } = useRosterStatus(getIdToken);

  // If an agent record is opened, display AgentView with read-only Simulator/Actual and "Back to team" button
  if (selectedAgentEmail) {
    return (
      <AgentView
        officialEmail={selectedAgentEmail}
        getIdToken={getIdToken}
        onBack={() => setSelectedAgentEmail(null)}
      />
    );
  }

  const tabs: TabItem<StaffTab>[] = [{ id: 'team', label: 'Team', icon: Users }];
  if (rosterStatus?.enabled) tabs.push({ id: 'roster', label: 'Roster', icon: CalendarDays, badge: rosterStatus.badge });
  tabs.push(
    { id: 'summary', label: 'Summary and targets', icon: Gauge },
    { id: 'leaderboards', label: userRole === 'tl' ? 'Leaderboard' : 'Leaderboards', icon: Trophy },
    { id: 'dod', label: 'Day on day', icon: CalendarDays },
    { id: 'rawData', label: 'Raw data', icon: FileSpreadsheet }
  );
  if (cohortReport) tabs.push({ id: 'cohort', label: 'Cohort report', icon: Lock });
  // The Admin tab stays for the Super Admin in live mode too: roles, go-live switch, health
  if (userRole === 'superAdmin') tabs.push({ id: 'syncStatus', label: 'Sync status', icon: Activity }, { id: 'admin', label: 'Admin', icon: ShieldCheck });
  // Trainings (PKTs): results for everyone staff can see; trainers also upload
  tabs.push({ id: 'trainings', label: 'Trainings', icon: GraduationCap });

  return (
    <div className="stack">
      {/* Test mode notice: demo users are visible to everyone while it is on */}
      {testMode && (
        <div className="notice notice-warning">
          <TestTube className="icon" aria-hidden />
          <p>
            <strong>Test mode: demo users are visible to everyone.</strong>
            {userRole === 'superAdmin' ? ' Switch to Live in the Admin tab before real agents log in.' : ''}
          </p>
        </div>
      )}

      <div>
        <div className="pagehead">
          <h1>{userRole === 'superAdmin' ? 'All teams' : userRole === 'manager' ? 'All branches' : userLocation ? `${userLocation} team` : 'Your team'}</h1>
        </div>
        <Tabs items={tabs} active={activeTab} onChange={setActiveTab} />
      </div>

      {/* Main Tab Content */}
      {activeTab === 'team' && (
        <TeamView
          userRole={userRole}
          userEmail={userEmail}
          activeCycleId={activeCycleId}
          testMode={testMode}
          getIdToken={getIdToken}
          onOpenAgent={(officialEmail) => setSelectedAgentEmail(officialEmail)}
        />
      )}

      {activeTab === 'roster' && rosterStatus?.enabled && (userRole === 'tl' || userRole === 'manager' || userRole === 'superAdmin') && (
        <StaffRosterTab getIdToken={getIdToken} userRole={userRole} onChanged={refreshRoster} />
      )}

      {activeTab === 'summary' && <TeamSummaryView userRole={userRole} getIdToken={getIdToken} />}

      {activeTab === 'cohort' && cohortReport && <CohortReportView getIdToken={getIdToken} />}

      {activeTab === 'leaderboards' && (
        <Leaderboards
          userRole={userRole}
          userLocation={userLocation}
          activeCycleId={activeCycleId}
          cycleName={cycleName}
          getIdToken={getIdToken}
        />
      )}

      {activeTab === 'dod' && (
        <DayOnDayView
          userRole={userRole}
          userLocation={userLocation}
          getIdToken={getIdToken}
        />
      )}

      {activeTab === 'rawData' && (
        <RawDataView
          userRole={userRole}
          getIdToken={getIdToken}
        />
      )}

      {activeTab === 'trainings' && <TrainingsStaff getIdToken={getIdToken} userRole={userRole} />}

      {activeTab === 'syncStatus' && userRole === 'superAdmin' && (
        <SyncStatus getIdToken={getIdToken} />
      )}

      {activeTab === 'admin' && userRole === 'superAdmin' && (
        <Suspense
          fallback={
            <div className="loading">Loading the Admin console...</div>
          }
        >
          <TestCenter userEmail={userEmail} getIdToken={getIdToken} testMode={testMode} />
        </Suspense>
      )}
    </div>
  );
}
