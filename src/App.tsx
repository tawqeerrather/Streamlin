import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  CreditCard,
  LayoutDashboard,
  Link2,
  Loader2,
  LogOut,
  Menu,
  Plus,
  TrendingUp,
  Upload,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { auth, ensureUserProfile, googleProvider } from './lib/firebase';
import {
  apiApproveJob,
  apiDeleteJob,
  apiFetchConnections,
  apiFetchJob,
  apiFetchJobs,
  apiFetchWorkspaces,
  apiRequestJobChanges,
  apiRescheduleJob,
  apiRetryJob,
  apiSubmitJobForApproval,
  setActiveWorkspaceId,
  type TrendingTopicItem,
} from './lib/api';
import {
  hasWorkspacePermission,
  type ConnectionSummary,
  type PlanTier,
  type PublishJobRecord,
  type WorkspaceInvite,
  type WorkspaceSummary,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandMark, PlatformIcon } from './components/PlatformIcons';
import { DashboardView } from './components/DashboardView';
import { CalendarView } from './components/CalendarView';
import { AnalyticsView } from './components/AnalyticsView';
import { TrendingTopicsView } from './components/TrendingTopicsView';
import { UploadStudioView, type UploadStudioSeed } from './components/UploadStudioView';
import { ConnectionsView } from './components/ConnectionsView';
import { WebhooksView } from './components/WebhooksView';
import { TeamApprovalsView } from './components/TeamApprovalsView';
import { PlansBillingView } from './components/PlansBillingView';
import { JobDetailView } from './components/JobDetailView';
import { NotificationBell } from './components/NotificationBell';

type ActiveRoute =
  | 'dashboard'
  | 'calendar'
  | 'analytics'
  | 'trends'
  | 'upload'
  | 'connections'
  | 'webhooks'
  | 'team'
  | 'plans'
  | 'job';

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

  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [incomingInvites, setIncomingInvites] = useState<WorkspaceInvite[]>([]);
  const [activeWsId, setActiveWsId] = useState<string | null>(null);
  const [wsMenuOpen, setWsMenuOpen] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const [studioSeed, setStudioSeed] = useState<UploadStudioSeed | null>(null);
  const [activePlanTier, setActivePlanTier] = useState<PlanTier>('free');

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
        let savedWsId: string | null = null;
        try {
          savedWsId = window.localStorage.getItem(`streamline_active_ws_${nextUser.uid}`);
        } catch {
          savedWsId = null;
        }
        const initialId = savedWsId || nextUser.uid;
        setActiveWsId(initialId);
        setActiveWorkspaceId(initialId === nextUser.uid ? null : initialId);
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          console.error('Could not sync user profile:', err);
        }
      } else {
        setJobs([]);
        setConnections([]);
        setActiveJob(null);
        setWorkspaces([]);
        setIncomingInvites([]);
        setActiveWsId(null);
        setActiveWorkspaceId(null);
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

  const loadWorkspaces = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    try {
      const data = await apiFetchWorkspaces();
      setWorkspaces(data.workspaces);
      setIncomingInvites(data.incomingInvites);
      // Fallback to personal workspace if saved team workspace no longer exists or access revoked
      setActiveWsId((prev) => {
        const chosen = prev || current.uid;
        if (data.workspaces.some((w) => w.id === chosen)) {
          setActiveWorkspaceId(chosen === current.uid ? null : chosen);
          return chosen;
        }
        setActiveWorkspaceId(null);
        try {
          window.localStorage.setItem(`streamline_active_ws_${current.uid}`, current.uid);
        } catch {
          // ignore
        }
        return current.uid;
      });
    } catch {
      // Keep personal fallback silently
    }
  }, []);

  // Load initial workspace list once signed in
  useEffect(() => {
    if (!authReady || !user) return;
    void loadWorkspaces();
  }, [authReady, user, loadWorkspaces]);

  // Reload workspace-scoped data whenever active workspace changes
  useEffect(() => {
    if (!authReady || !user || !activeWsId) return;
    void loadJobs();
    void loadConnections();
  }, [authReady, user, activeWsId, loadJobs, loadConnections]);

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

  const handleRescheduleJob = async (jobId: string, scheduledAt: string) => {
    const updated = await apiRescheduleJob(jobId, scheduledAt);
    setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (selectedJobId === updated.id) setActiveJob(updated);
    const when = new Date(updated.scheduledAt).toLocaleString('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    showToast(`Rescheduled for ${when}.`);
  };

  const handleDeleteJob = async (jobId: string) => {
    await apiDeleteJob(jobId);
    setJobs((prev) => prev.filter((item) => item.id !== jobId));
    showToast('Publish job removed.');
    openRoute('dashboard');
  };

  const handleJobsCreated = (created: PublishJobRecord[]) => {
    setJobs((prev) => [...created, ...prev]);
    const isApprovalBatch = created.some((j) => j.status === 'pending_approval');
    showToast(
      isApprovalBatch
        ? `Submitted ${created.length} ${created.length === 1 ? 'post' : 'posts'} for approval.`
        : `Created ${created.length} publish ${created.length === 1 ? 'job' : 'jobs'}.`,
    );
    openRoute(isApprovalBatch ? 'team' : 'dashboard');
  };

  const handleSwitchWorkspace = useCallback(
    (nextId: string) => {
      if (!user) return;
      setActiveWsId(nextId);
      setActiveWorkspaceId(nextId === user.uid ? null : nextId);
      setWsMenuOpen(false);
      setSelectedJobId(null);
      setActiveJob(null);
      setActivePlanTier('free');
      if (route === 'job') setRoute('dashboard');
      try {
        window.localStorage.setItem(`streamline_active_ws_${user.uid}`, nextId);
      } catch {
        // ignore storage errors
      }
    },
    [user, route],
  );

  const handleApproveJob = async (jobId: string, note?: string) => {
    const updated = await apiApproveJob(jobId, note);
    setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (selectedJobId === updated.id) setActiveJob(updated);
    showToast('Post approved and queued for publishing.');
    void loadWorkspaces();
  };

  const handleRequestChanges = async (jobId: string, note: string) => {
    const updated = await apiRequestJobChanges(jobId, note);
    setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (selectedJobId === updated.id) setActiveJob(updated);
    showToast('Requested changes from editor.');
    void loadWorkspaces();
  };

  const handleSubmitForApproval = async (jobId: string) => {
    const updated = await apiSubmitJobForApproval(jobId);
    setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (selectedJobId === updated.id) setActiveJob(updated);
    showToast('Resubmitted for team approval.');
    void loadWorkspaces();
  };

  const handleJobUpdated = (updated: PublishJobRecord) => {
    setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (selectedJobId === updated.id) setActiveJob(updated);
  };

  const handleUseTrendingTopic = (topic: TrendingTopicItem) => {
    setStudioSeed({
      key: Date.now(),
      title: topic.title,
      description: `${topic.title} — ${topic.summary}\nOpening hook: "${topic.hook}"`,
      platforms: topic.recommendedPlatforms,
      hashtags: topic.hashtags,
    });
    showToast(`Loaded "${topic.title}" into Upload Studio.`);
    openRoute('upload');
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

  const activeWorkspace: WorkspaceSummary = workspaces.find((w) => w.id === activeWsId) || {
    id: user.uid,
    name: 'Personal workspace',
    isPersonal: true,
    ownerUserId: user.uid,
    role: 'owner',
    requireApproval: false,
    memberCount: 1,
    pendingApprovalsCount: 0,
    createdAt: '',
    updatedAt: '',
  };
  const pendingApprovalCount = jobs.filter((j) => j.status === 'pending_approval').length;
  const totalTeamBadge = pendingApprovalCount + incomingInvites.length;
  const canCreateJobs = hasWorkspacePermission(activeWorkspace.role, 'create_jobs');

  const navItems: Array<{ id: ActiveRoute; label: string; Icon: typeof LayoutDashboard; badge?: number }> = [
    { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
    { id: 'calendar', label: 'Calendar', Icon: CalendarDays },
    { id: 'analytics', label: 'Analytics', Icon: BarChart3 },
    { id: 'trends', label: 'Trends', Icon: TrendingUp },
    { id: 'upload', label: 'Upload Studio', Icon: Upload },
    { id: 'connections', label: 'Connections', Icon: Link2 },
    { id: 'webhooks', label: 'Webhooks', Icon: Webhook },
    { id: 'team', label: 'Team & Approvals', Icon: Users, badge: totalTeamBadge },
    { id: 'plans', label: 'Plans', Icon: CreditCard },
  ];

  const pageTitle: Record<ActiveRoute, string> = {
    dashboard: 'Dashboard',
    calendar: 'Calendar',
    analytics: 'Analytics',
    trends: 'Trending Topics',
    upload: 'Upload Studio',
    connections: 'Connections',
    webhooks: 'Webhooks',
    team: 'Team & Approvals',
    plans: 'Plans & Billing',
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

        {/* Workspace switcher */}
        <div className="px-3 pt-3 pb-1 relative">
          <button
            type="button"
            onClick={() => setWsMenuOpen((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0F172A] truncate">
                {activeWorkspace.name}
              </p>
              <p className="text-[10px] text-[#64748B] capitalize">
                {activeWorkspace.isPersonal ? 'Personal' : `${activeWorkspace.role} · Team`}
                {' · '}
                {activePlanTier === 'pro' ? 'Pro' : 'Free'}
              </p>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
          </button>

          {wsMenuOpen && (
            <div className="absolute left-3 right-3 top-full mt-1 z-30 bg-white border border-[#E2E8F0] rounded-lg shadow-lg py-1">
              {(workspaces.length > 0 ? workspaces : [activeWorkspace]).map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => handleSwitchWorkspace(ws.id)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#F8FAFC] text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[#0F172A] truncate">{ws.name}</p>
                    <p className="text-[10px] text-[#64748B] capitalize">{ws.role}</p>
                  </div>
                  {ws.id === activeWorkspace.id && (
                    <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                  )}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setWsMenuOpen(false);
                  openRoute('team');
                }}
                className="w-full flex items-center gap-1.5 px-3 py-2 mt-1 border-t border-[#E2E8F0] text-xs font-medium text-[#2563EB] hover:bg-[#EFF6FF]"
              >
                <Plus className="w-3.5 h-3.5" />
                Manage workspaces
              </button>
            </div>
          )}
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Workspace navigation">
          {navItems.map(({ id, label, Icon, badge }) => {
            const active = route === id || (id === 'dashboard' && route === 'job');
            return (
              <button
                key={id}
                type="button"
                onClick={() => openRoute(id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </span>
                {typeof badge === 'number' && badge > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded-full bg-[#6D28D9] text-white shrink-0">
                    {badge}
                  </span>
                )}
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
            <div className="px-3 pt-3 pb-1">
              <label htmlFor="mobile-ws-select" className="sr-only">
                Active workspace
              </label>
              <select
                id="mobile-ws-select"
                value={activeWorkspace.id}
                onChange={(e) => {
                  handleSwitchWorkspace(e.target.value);
                  setMobileMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
              >
                {(workspaces.length > 0 ? workspaces : [activeWorkspace]).map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.role})
                  </option>
                ))}
              </select>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map(({ id, label, Icon, badge }) => {
                const active = route === id || (id === 'dashboard' && route === 'job');
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => openRoute(id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{label}</span>
                    </span>
                    {typeof badge === 'number' && badge > 0 && (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded-full bg-[#6D28D9] text-white shrink-0">
                        {badge}
                      </span>
                    )}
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
            <NotificationBell userId={user.uid} jobs={jobs} onOpenJob={handleOpenJob} />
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
            {route !== 'upload' && canCreateJobs && (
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

          {route === 'calendar' && (
            <CalendarView
              jobs={jobs}
              connections={connections}
              loading={jobsLoading}
              error={jobsError}
              canCreateJobs={canCreateJobs}
              workspaceRole={activeWorkspace.role}
              isTeamWorkspace={
                !activeWorkspace.isPersonal ||
                activeWorkspace.memberCount > 1 ||
                activeWorkspace.requireApproval
              }
              requireApproval={activeWorkspace.requireApproval}
              onRefresh={() => void loadJobs()}
              onOpenUpload={() => openRoute('upload')}
              onOpenJob={handleOpenJob}
              onRescheduleJob={handleRescheduleJob}
              onBulkJobsCreated={(created) => {
                setJobs((prev) => [...created, ...prev]);
                const isApprovalBatch = created.some((j) => j.status === 'pending_approval');
                showToast(
                  isApprovalBatch
                    ? `Submitted ${created.length} ${created.length === 1 ? 'post' : 'posts'} for approval.`
                    : `Scheduled ${created.length} ${created.length === 1 ? 'job' : 'jobs'} on the calendar.`,
                );
              }}
            />
          )}

          {route === 'analytics' && (
            <AnalyticsView
              onOpenConnections={() => openRoute('connections')}
              onOpenUpload={() => openRoute('upload')}
              onOpenJob={handleOpenJob}
            />
          )}

          {route === 'trends' && (
            <TrendingTopicsView
              canCreateJobs={canCreateJobs}
              onUseTopic={handleUseTrendingTopic}
              onToast={showToast}
            />
          )}

          {route === 'upload' && (
            <UploadStudioView
              key={activeWorkspace.id}
              connections={connections}
              onGoToConnections={() => openRoute('connections')}
              onJobsCreated={handleJobsCreated}
              workspaceRole={activeWorkspace.role}
              isTeamWorkspace={
                !activeWorkspace.isPersonal ||
                activeWorkspace.memberCount > 1 ||
                activeWorkspace.requireApproval
              }
              requireApproval={activeWorkspace.requireApproval}
              initialDraftSeed={studioSeed}
              onClearDraftSeed={() => setStudioSeed(null)}
              planTier={activePlanTier}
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

          {route === 'webhooks' && <WebhooksView onToast={showToast} />}

          {route === 'team' && (
            <TeamApprovalsView
              currentUserId={user.uid}
              workspaces={workspaces.length > 0 ? workspaces : [activeWorkspace]}
              activeWorkspace={activeWorkspace}
              incomingInvites={incomingInvites}
              jobs={jobs}
              onSwitchWorkspace={handleSwitchWorkspace}
              onRefreshWorkspaces={loadWorkspaces}
              onApproveJob={handleApproveJob}
              onRequestChanges={handleRequestChanges}
              onSubmitForApproval={handleSubmitForApproval}
              onJobUpdated={handleJobUpdated}
              onOpenJob={handleOpenJob}
              onToast={showToast}
            />
          )}

          {route === 'plans' && (
            <PlansBillingView
              key={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
              isPrimaryOwner={activeWorkspace.ownerUserId === user.uid}
              fallbackUsage={{
                connectedAccounts: connections.filter((c) => c.connected).length,
                postsThisMonth: jobs.filter((j) => {
                  const now = new Date();
                  const startMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
                  const createdMs = Date.parse(j.createdAt || '');
                  return Number.isFinite(createdMs) && createdMs >= startMs;
                }).length,
                members: activeWorkspace.memberCount,
                webhooks: 0,
              }}
              onPlanChanged={setActivePlanTier}
              onToast={showToast}
            />
          )}

          {route === 'job' && (
            <JobDetailView
              job={activeJob}
              loading={activeJobLoading}
              error={activeJobError}
              workspaceRole={activeWorkspace.role}
              onBack={() => openRoute('dashboard')}
              onRetry={handleRetryJob}
              onDelete={handleDeleteJob}
              onApprove={handleApproveJob}
              onRequestChanges={handleRequestChanges}
              onSubmitForApproval={handleSubmitForApproval}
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
