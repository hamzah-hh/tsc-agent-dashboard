import React, { useState, useEffect } from 'react';
import { lazyView } from './utils/lazyView';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { auth, googleProvider } from './shared/firebase-client';
import { clearApiCache } from './utils/apiCache';
import { setCachedSheetsToken } from './shared/sheets-auth';
const AgentView = lazyView<React.ComponentProps<typeof import('./components/AgentView')['AgentView']>>(() => import('./components/AgentView'), 'AgentView');
const StaffPortal = lazyView<React.ComponentProps<typeof import('./components/StaffPortal')['StaffPortal']>>(() => import('./components/StaffPortal'), 'StaffPortal');
const TrainingsStaff = lazyView<React.ComponentProps<typeof import('./components/TrainingsStaff')['TrainingsStaff']>>(() => import('./components/TrainingsStaff'), 'TrainingsStaff');
const CohortReportView = lazyView<React.ComponentProps<typeof import('./components/CohortReportView')['CohortReportView']>>(() => import('./components/CohortReportView'), 'CohortReportView');
import { DataStatusProvider } from './components/DataStatusBar';
import { LogIn, LogOut, Sun, Moon, AlertCircle, RefreshCw, Volume2, VolumeX, Clock, Timer } from 'lucide-react';
import { soundFx } from './utils/audio';
import { useTheme } from './utils/theme';
import { AgentLoginSessionState } from './shared/types';

interface SessionData {
  email: string;
  role: 'superAdmin' | 'manager' | 'tl' | 'agent' | 'reportViewer' | 'trainer' | null;
  /** may upload PKTs (listed trainer, or the Super Admin) */
  trainer?: boolean;
  /** May see the private Talk Time Cohort report (set by the server for its listed viewers only). */
  cohortReport?: boolean;
  officialEmail?: string;
  name?: string;
  location?: string;
  activeCycleId?: string;
  activeCycleName?: string;
  testMode?: boolean;
  loginTracker?: AgentLoginSessionState;
}

const LOGO = 'https://thesleepcompany.in/cdn/shop/files/new_logo.webp?v=1706780127&width=600';

function roleLabel(session: SessionData | null): string {
  const at = session?.location ? `, ${session.location}` : '';
  switch (session?.role) {
    case 'superAdmin': return 'Super Admin';
    case 'manager': return 'Manager';
    case 'tl': return `Team Leader${at}`;
    case 'agent': return `Caller${at}`;
    case 'reportViewer': return 'Reports';
    case 'trainer': return 'Trainer';
    default: return 'Authorised user';
  }
}

/**
 * The signed-in person's token for API calls. Firebase renews it by itself when it is about to expire, so it is not
 * forced (that was an extra round trip before every call). One function for the whole app, outside the component: the
 * screens reload when it changes, and a new one per render made them all reload every second while the agent's login
 * time was counting down.
 */
async function getIdToken(): Promise<string> {
  if (!auth.currentUser) throw new Error('Not logged in');
  return auth.currentUser.getIdToken();
}

export default function App() {
  const { isDark, toggleTheme } = useTheme();
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [session, setSession] = useState<SessionData | null>(null);
  const [checkLoading, setCheckLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(soundFx.enabled);
  // A server problem (for example the database is not reachable) is not the same as "no access"
  const [sessionProblem, setSessionProblem] = useState<string | null>(null);

  // Login tracker countdown state
  const [trackerState, setTrackerState] = useState<AgentLoginSessionState | null>(null);
  const [timeExhaustedNotice, setTimeExhaustedNotice] = useState<{
    message: string;
    windowId: 'AM' | 'PM';
    nextWindowOpensAt?: string;
  } | null>(null);

  const loadSession = async (currentUser: User) => {
    setCheckLoading(true);
    setSessionProblem(null);
    try {
      const token = await currentUser.getIdToken();
      let res: Response | null = null;

      // Handle momentary server restarts or connection hiccups with automatic retries
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          res = await fetch('/api/auth/session', {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });
          if (res) break;
        } catch (fetchErr: any) {
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
            continue;
          }
          throw fetchErr;
        }
      }

      if (!res) throw new Error('No response from server');

      if (res.ok) {
        const data: SessionData = await res.json();
        setSession(data);
        if (data.role === 'agent' && data.loginTracker) {
          setTrackerState(data.loginTracker);
          setTimeExhaustedNotice(null);
        } else {
          setTrackerState(null);
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        setSession({ email: currentUser.email || '', role: null });
        if (res.status === 403) {
          // Signed in, but this email has no access or time is exhausted
          if (errData?.error) setLoginError(errData.error);
          if (errData?.timeExhausted) {
            setTimeExhaustedNotice({
              message: errData.error,
              windowId: errData.loginTracker?.windowId || 'AM',
              nextWindowOpensAt: errData.loginTracker?.nextWindowOpensAt || 'the next window',
            });
          }
        } else {
          setSessionProblem(errData?.error || `The server answered with HTTP ${res.status}.`);
        }
      }
    } catch (e: any) {
      console.error('Failed to verify session role:', e);
      setSession({ email: currentUser.email || '', role: null });
      setSessionProblem(e?.message || 'The server could not be reached.');
    } finally {
      setCheckLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      clearApiCache(); // nothing fetched for the previous person may be shown to the next
      setUser(currentUser);
      if (currentUser) {
        setLoginError(null);
        await loadSession(currentUser);
      } else {
        setSession(null);
        setSessionProblem(null);
      }
      setAuthLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Login tracker countdown and heartbeats
  useEffect(() => {
    if (!user || session?.role !== 'agent' || !trackerState?.enabled) {
      return;
    }

    // 1. Local 1-second countdown timer
    const countdownTimer = setInterval(() => {
      setTrackerState((prev) => {
        if (!prev) return null;
        if (prev.remainingSeconds <= 1) {
          clearInterval(countdownTimer);
          // Auto-logout
          soundFx.playPop();
          handleLogout();
          setTimeExhaustedNotice({
            message: prev.reason || `Session Time Limit Reached: You have completed your ${prev.windowLimitMinutes}-minute access limit for the ${prev.windowId} window.`,
            windowId: prev.windowId,
            nextWindowOpensAt: prev.nextWindowOpensAt,
          });
          return { ...prev, remainingSeconds: 0, allowed: false };
        }
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);

    // 2. Periodic 60-second heartbeat to sync with server and accumulate used time (the countdown above runs locally)
    const heartbeatTimer = setInterval(async () => {
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/agent/heartbeat', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (res.ok) {
          const updated: AgentLoginSessionState = await res.json();
          if (!updated.allowed || updated.remainingSeconds <= 0) {
            clearInterval(heartbeatTimer);
            clearInterval(countdownTimer);
            handleLogout();
            setTimeExhaustedNotice({
              message: updated.reason || `Session Time Limit Reached: You have completed your ${updated.windowLimitMinutes}-minute access limit for the ${updated.windowId} window.`,
              windowId: updated.windowId,
              nextWindowOpensAt: updated.nextWindowOpensAt,
            });
          } else {
            setTrackerState(updated);
          }
        }
      } catch (err) {
        console.warn('Heartbeat failed:', err);
      }
    }, 60000);

    return () => {
      clearInterval(countdownTimer);
      clearInterval(heartbeatTimer);
    };
  }, [user, session?.role, trackerState?.enabled]);

  const handleLogin = async () => {
    setLoginError(null);
    setIsLoggingIn(true);
    try {
      // No Sheets token here: sign-in no longer asks for that permission (the Admin console asks when needed)
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      console.warn('Sign-in note:', err?.code, err?.message);
      if (err?.code === 'auth/popup-closed-by-user') {
        setLoginError('Sign-in window was closed before completion. Click below to try again.');
      } else if (err?.code === 'auth/cancelled-popup-request') {
        setLoginError(null);
      } else if (err?.code === 'auth/popup-blocked') {
        setLoginError('Pop-up was blocked by your browser. Please allow pop-ups for this page and try again.');
      } else if (err?.code === 'auth/unauthorized-domain') {
        setLoginError(
          `Domain "${window.location.hostname}" is not authorized for Google Sign-In in your Firebase project. Please add "${window.location.hostname}" to Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (err?.code === 'auth/operation-not-allowed') {
        setLoginError('Google Sign-In provider is not enabled in Firebase Console. Please enable it in Authentication → Sign-in method.');
      } else {
        setLoginError(err?.message || 'Sign-in could not be completed. Please try again.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setCachedSheetsToken(null);
      setSession(null);
      setLoginError(null);
    } catch (err: any) {
      console.error('Sign-out error:', err);
    }
  };

  if (authLoading || checkLoading) {
    return (
      <div className="loading">
        <RefreshCw className="icon icon-spin" aria-hidden />
        Loading your dashboard...
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="wrap">
          <div className="topbar-brand">
            <img src={LOGO} alt="The Sleep Company" className="brand-logo" loading="eager" />
            <div className="topbar-name">
              Agent Dashboard
              {session?.activeCycleName && <small>{session.activeCycleName}</small>}
            </div>
          </div>

          <div className="topbar-tools">
            {user && session?.role === 'agent' && trackerState?.enabled && (
              <span
                className={`topbar-timer ${trackerState.remainingSeconds < 180 ? 'is-critical' : trackerState.remainingSeconds < 600 ? 'is-low' : ''}`}
                title={`Your remaining login time in this ${trackerState.windowId} window. Next access window opens at ${trackerState.nextWindowOpensAt || ''}`}
              >
                <Clock className="icon" aria-hidden />
                {trackerState.windowId}: {Math.floor(trackerState.remainingSeconds / 60)}m {trackerState.remainingSeconds % 60}s
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="btn btn-icon"
            >
              {isDark ? <Sun className="icon" /> : <Moon className="icon" />}
            </button>
            <button
              type="button"
              onClick={() => setSoundEnabled(soundFx.toggle())}
              title={soundEnabled ? 'Mute sounds' : 'Turn sounds on'}
              aria-label={soundEnabled ? 'Mute sounds' : 'Turn sounds on'}
              className="btn btn-icon"
            >
              {soundEnabled ? <Volume2 className="icon" /> : <VolumeX className="icon" />}
            </button>
            {user && (
              <>
                <span className="topbar-user">
                  {session?.name || user.email}
                  <small>{roleLabel(session)}</small>
                </span>
                <button type="button" onClick={handleLogout} aria-label="Sign out" className="btn">
                  <LogOut className="icon" aria-hidden />
                  <span className="btn-label">Sign out</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="wrap main">
        <DataStatusProvider enabled={Boolean(user) && ['agent', 'tl', 'manager', 'superAdmin', 'reportViewer'].includes(session?.role as string)} getIdToken={getIdToken}>
        {!user ? (
          <div className="panel signin">
            <img src={LOGO} alt="The Sleep Company" className="brand-logo" />
            <h1>See what you have earned this cycle</h1>
            <p>Sign in with your authorised Google account to see your incentive, your class and your roster</p>
            {timeExhaustedNotice ? (
              <div className="notice notice-danger">
                <Timer className="icon" aria-hidden />
                <p>
                  <strong>Login time used up for the {timeExhaustedNotice.windowId} window.</strong> {timeExhaustedNotice.message}
                </p>
              </div>
            ) : loginError ? (
              <div className="notice notice-warning">
                <AlertCircle className="icon" aria-hidden />
                <p>{loginError}</p>
              </div>
            ) : null}
            <button type="button" onClick={handleLogin} disabled={isLoggingIn} className="btn btn-primary btn-large">
              {isLoggingIn ? <RefreshCw className="icon icon-spin" aria-hidden /> : <LogIn className="icon" aria-hidden />}
              {isLoggingIn ? 'Opening Google sign-in...' : 'Sign in with Google'}
            </button>
          </div>
        ) : session?.role === 'trainer' ? (
          // A trainer with no other role: only the Trainings page
          <TrainingsStaff getIdToken={getIdToken} userRole="trainer" />
        ) : session?.role === 'reportViewer' ? (
          // Only the private cohort report: every other route refuses this user
          <CohortReportView getIdToken={getIdToken} />
        ) : session?.role === 'agent' ? (
          // Agent View: opens own record directly
          <AgentView
            officialEmail={session.officialEmail || ''}
            getIdToken={getIdToken}
          />
        ) : session?.role === 'superAdmin' ||
          session?.role === 'manager' ||
          session?.role === 'tl' ? (
          // Staff Portal with Team, Leaderboards, Sync Status, and Test Center
          <StaffPortal
            userRole={session.role}
            userEmail={user.email || ''}
            userLocation={session.location}
            activeCycleId={session.activeCycleId || 'diwali-2026'}
            cycleName={session.activeCycleName}
            testMode={session.testMode}
            cohortReport={session.cohortReport}
            getIdToken={getIdToken}
          />
        ) : sessionProblem ? (
          // The server could not check the access (not the same as "no access"): say so and let the user retry
          <div className="panel empty">
            <h2>The portal could not check your access</h2>
            <p>
              This is a problem on our side, not with your account.
              {/monthly usage limit/i.test(sessionProblem) ? '' : ' Please try again in a minute.'}
            </p>
            <p>{sessionProblem}</p>
            <div className="actions">
              <button type="button" onClick={() => user && loadSession(user)} className="btn btn-primary">
                <RefreshCw className="icon" aria-hidden />
                Try again
              </button>
              <button type="button" onClick={handleLogout} className="btn">
                <LogOut className="icon" aria-hidden />
                Sign out
              </button>
            </div>
          </div>
        ) : (
          // 5. No match -> show "Access denied. Contact your TL." and a Sign out button.
          <div className="panel empty">
            <h2>Access denied</h2>
            <p>Contact your TL. {user.email} is not mapped in the incentive access database.</p>
            <div className="actions">
              <button type="button" onClick={handleLogout} className="btn btn-primary">
                <LogOut className="icon" aria-hidden />
                Sign out
              </button>
            </div>
          </div>
        )}
        </DataStatusProvider>
      </main>

      <footer className="footer">
        The Sleep Company, Agent Dashboard{session?.activeCycleName ? `, ${session.activeCycleName}` : ''}
      </footer>
    </div>
  );
}
