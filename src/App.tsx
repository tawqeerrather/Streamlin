import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  LayoutDashboard,
  Link2,
  Loader2,
  LogOut,
  Menu,
  Upload,
  X,
} from 'lucide-react';
import { auth, ensureUserProfile, googleProvider } from './lib/firebase';
import {
  apiDeleteJob,
  apiFetchConnections,
  apiFetchJob,
  apiFetchJobs,
  apiRetryJob,
} from './lib/api';
import type { ConnectionSummary, PublishJobRecord } from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandMark, PlatformIcon } from './components/PlatformIcons';
import { DashboardView } from './components/DashboardView';
import { UploadStudioView } from './components/UploadStudioView';
import { ConnectionsView } from './components/ConnectionsView';
import { JobDetailView } from './components/JobDetailView';

type ActiveRoute = 'dashboard' | 'upload' | 'connections' | 'job';

function StreamlineApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [route, setRoute] = useState<ActiveRoute>('dashboard');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [jobs, setJobs] = useState<PublishJobRecord[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<PublishJobRecord | null>(null);
  const [activeJobLoading, setActiveJobLoading] = useState(false);
  const [activeJobError, setActiveJobError] = useState<string | null>(null);

  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [connectionsError, setConnectionsError] = useState<string | null>(null);

  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((curr) => (curr === message ? null : curr));
    }, 3500);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          console.error('Could not sync user profile:', err);
        }
      } else {
        setJobs([]);
        setConnections([]);
        setActiveJob(null);
      }
    });
    return unsubscribe;
  }, []);

  const loadJobs = useCallback(async (quiet = false) => {
    if (!auth.currentUser) return;
    if (!quiet) setJobsLoading(true);
    setJobsError(null);
    try {
      const list = await apiFetchJobs();
      setJobs(list);
    } catch (err) {
      setJobsError(err instanceof Error ? err.message : 'Unable to load publish jobs.');
    } finally {
      if (!quiet) setJobsLoading(false);
    }
  }, []);

  const loadConnections = useCallback(async (quiet = false) => {
    if (!auth.currentUser) return;
    if (!quiet) setConnectionsLoading(true);
    setConnectionsError(null);
    try {
      const list = await apiFetchConnections();
      setConnections(list);
    } catch (err) {
      setConnectionsError(err instanceof Error ? err.message : 'Unable to load social connections.');
    } finally {
      if (!quiet) setConnectionsLoading(false);
    }
  }, []);

  const loadActiveJob = useCallback(async (jobId: string, quiet = false) => {
    if (!auth.currentUser) return;
    if (!quiet) setActiveJobLoading(true);
    setActiveJobError(null);
    try {
      const job = await apiFetchJob(jobId);
      setActiveJob(job);
      setJobs((prev) => prev.map((item) => (item.id === job.id ? job : item)));
    } catch (err) {
      setActiveJobError(err instanceof Error ? err.message : 'Unable to load job details.');
    } finally {
      if (!quiet) setActiveJobLoading(false);
    }
  }, []);

  // Load initial workspace data once signed in
  useEffect(() => {
    if (!authReady || !user) return;
    void loadJobs();
    void loadConnections();
  }, [authReady, user, loadJobs, loadConnections]);

  // Live polling ONLY when there are queued or uploading jobs
  const hasActiveJobs = jobs.some((j) => j.status === 'queued' || j.status === 'uploading');
  useEffect(() => {
    if (!authReady || !user || !hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void loadJobs(true);
      if (route === 'job' && selectedJobId) {
        void loadActiveJob(selectedJobId, true);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [authReady, user, hasActiveJobs, route, selectedJobId, loadJobs, loadActiveJob]);

  const handleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setRoute('dashboard');
    setSelectedJobId(null);
  };

  const openRoute = (next: ActiveRoute) => {
    setRoute(next);
    setMobileMenuOpen(false);
    if (next !== 'job') {
      setSelectedJobId(null);
      setActiveJob(null);
    }
  };

  const handleOpenJob = (jobId: string) => {
    const existing = jobs.find((j) => j.id === jobId) || null;
    setSelectedJobId(jobId);
    setActiveJob(existing);
    setRoute('job');
    void loadActiveJob(jobId, Boolean(existing));
  };

  const handleRetryJob = async (jobId: string) => {
    const updated = await apiRetryJob(jobId);
    setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (selectedJobId === updated.id) setActiveJob(updated);
    showToast('Job queued for retry.');
  };

  const handleDeleteJob = async (jobId: string) => {
    await apiDeleteJob(jobId);
    setJobs((prev) => prev.filter((item) => item.id !== jobId));
    showToast('Publish job removed.');
    openRoute('dashboard');
  };

  const handleJobsCreated = (created: PublishJobRecord[]) => {
    setJobs((prev) => [...created, ...prev]);
    showToast(
      `Created ${created.length} publish ${created.length === 1 ? 'job' : 'jobs'}.`,
    );
    openRoute('dashboard');
  };

  // Loading auth gate
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#2563EB]" />
      </div>
    );
  }

  // Unauthenticated Sign-In Screen
  if (!user) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-8 space-y-6">
          <div className="flex items-center gap-3">
            <BrandMark className="w-10 h-10" />
            <span className="text-xl font-bold tracking-tight text-[#0F172A] font-display">
              Streamline
            </span>
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
              Upload once. Publish everywhere.
            </h1>
            <p className="text-sm text-[#475569] leading-relaxed">
              Generate platform-tailored captions with Gemini, schedule short-form video across 9 social platforms, and monitor every job live.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 border-t border-[#E2E8F0]">
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="youtube" className="w-4 h-4" />
              <span>YouTube</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="instagram" className="w-4 h-4" />
              <span>Reels</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="facebook" className="w-4 h-4" />
              <span>Facebook</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="tiktok" className="w-4 h-4" />
              <span>TikTok</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="linkedin" className="w-4 h-4" />
              <span>LinkedIn</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="x" className="w-4 h-4" />
              <span>X</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="pinterest" className="w-4 h-4" />
              <span>Pinterest</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="threads" className="w-4 h-4" />
              <span>Threads</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <PlatformIcon platform="snapchat" className="w-4 h-4" />
              <span>Snapchat</span>
            </div>
          </div>

          {authError && (
            <p role="alert" className="text-xs text-[#B91C1C] leading-relaxed">
              {authError}
            </p>
          )}

          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="w-full inline-flex items-center justify-center gap-3 px-4 py-2.5 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-60"
          >
            {signingIn ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
            ) : (
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.74 12.27c0-.85-.07-1.68-.21-2.48H12v4.69h6.58a5.62 5.62 0 0 1-2.44 3.69v3.06h3.95c2.31-2.13 3.65-5.26 3.65-8.96Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.3 0 6.07-1.09 8.09-2.96l-3.95-3.06c-1.09.73-2.5 1.17-4.14 1.17-3.18 0-5.88-2.15-6.84-5.04H1.08v3.16A12 12 0 0 0 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.16 14.11a7.2 7.2 0 0 1 0-4.22V6.73H1.08a12 12 0 0 0 0 10.54l4.08-3.16Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.85c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.06 1.19 15.29 0 12 0A12 12 0 0 0 1.08 6.73l4.08 3.16c.96-2.89 3.66-5.04 6.84-5.04Z"
                />
              </svg>
            )}
            <span>{signingIn ? 'Signing in…' : 'Sign in with Google'}</span>
          </button>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: ActiveRoute; label: string; Icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
    { id: 'upload', label: 'Upload Studio', Icon: Upload },
    { id: 'connections', label: 'Connections', Icon: Link2 },
  ];

  const pageTitle: Record<ActiveRoute, string> = {
    dashboard: 'Dashboard',
    upload: 'Upload Studio',
    connections: 'Connections',
    job: 'Job Details',
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-[248px] md:flex-col md:fixed md:inset-y-0 bg-white border-r border-[#E2E8F0]">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#E2E8F0]">
          <BrandMark className="w-7 h-7" />
          <span className="text-base font-bold tracking-tight text-[#0F172A] font-display whitespace-nowrap">
            Streamline
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Workspace navigation">
          {navItems.map(({ id, label, Icon }) => {
            const active = route === id || (id === 'dashboard' && route === 'job');
            return (
              <button
                key={id}
                type="button"
                onClick={() => openRoute(id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E2E8F0] space-y-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Creator avatar'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-[#E2E8F0] shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#E2E8F0] text-[#0F172A] text-xs font-semibold flex items-center justify-center shrink-0">
                {(user.displayName || user.email || 'C')[0].toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#0F172A] truncate">
                {user.displayName || 'Creator'}
              </p>
              <p className="text-[11px] text-[#64748B] truncate">{user.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-[#E2E8F0]">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#E2E8F0]">
              <div className="flex items-center gap-2.5">
                <BrandMark className="w-7 h-7" />
                <span className="text-base font-bold text-[#0F172A] font-display">Streamline</span>
              </div>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#475569]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map(({ id, label, Icon }) => {
                const active = route === id || (id === 'dashboard' && route === 'job');
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => openRoute(id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 md:pl-[248px] flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-[#E2E8F0] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 -ml-1.5 text-[#475569] hover:text-[#0F172A]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-semibold text-[#0F172A] truncate">
              {pageTitle[route]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {route !== 'connections' && (
              <button
                type="button"
                onClick={() => openRoute('connections')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap"
              >
                <Link2 className="w-4 h-4 text-[#475569]" />
                <span className="hidden sm:inline">Connect accounts</span>
                <span className="sm:hidden">Connect</span>
              </button>
            )}
            {route !== 'upload' && (
              <button
                type="button"
                onClick={() => openRoute('upload')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                New Upload
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1320px] w-full mx-auto">
          {route === 'dashboard' && (
            <DashboardView
              jobs={jobs}
              connections={connections}
              loading={jobsLoading}
              error={jobsError}
              onRefresh={() => void loadJobs()}
              onOpenUpload={() => openRoute('upload')}
              onOpenConnections={() => openRoute('connections')}
              onOpenJob={handleOpenJob}
              onRetryJob={handleRetryJob}
            />
          )}

          {route === 'upload' && (
            <UploadStudioView
              connections={connections}
              onGoToConnections={() => openRoute('connections')}
              onJobsCreated={handleJobsCreated}
            />
          )}

          {route === 'connections' && (
            <ConnectionsView
              connections={connections}
              loading={connectionsLoading}
              error={connectionsError}
              onRefresh={() => loadConnections()}
              onToast={showToast}
            />
          )}

          {route === 'job' && (
            <JobDetailView
              job={activeJob}
              loading={activeJobLoading}
              error={activeJobError}
              onBack={() => openRoute('dashboard')}
              onRetry={handleRetryJob}
              onDelete={handleDeleteJob}
            />
          )}
        </main>
      </div>

      {/* Transient toast notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 px-4 py-2.5 bg-[#0F172A] text-white text-sm font-medium rounded-lg shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StreamlineApp />
    </ErrorBoundary>
  );
}
