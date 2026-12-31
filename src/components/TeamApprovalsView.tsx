import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  History,
  Loader2,
  Mail,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Stamp,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  PLATFORM_CHAR_LIMITS,
  PLATFORM_LABELS,
  getDestinationLabel,
  hasWorkspacePermission,
  type BrandWatermarkRecord,
  type Platform,
  type PublishJobRecord,
  type WorkspaceInvite,
  type WorkspaceMember,
  type WorkspaceRole,
  type WorkspaceSummary,
} from '../types';
import {
  apiAcceptWorkspaceInvite,
  apiCreateWorkspace,
  apiDeclineWorkspaceInvite,
  apiDeleteWorkspace,
  apiFetchBrandWatermark,
  apiFetchWorkspaceMembers,
  apiInviteWorkspaceMember,
  apiRemoveWorkspaceMember,
  apiRevokeWorkspaceInvite,
  apiUpdateJobContent,
  apiUpdateWorkspace,
  apiUpdateWorkspaceMemberRole,
} from '../lib/api';
import { formatTimestamp, parseHashtagInput } from '../lib/format';
import { PlatformIcon } from './PlatformIcons';
import { StatusLabel } from './StatusLabel';

interface TeamApprovalsViewProps {
  currentUserId: string;
  workspaces: WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary;
  incomingInvites: WorkspaceInvite[];
  jobs: PublishJobRecord[];
  onSwitchWorkspace: (workspaceId: string) => void;
  onRefreshWorkspaces: () => Promise<void>;
  onApproveJob: (jobId: string, note?: string) => Promise<void>;
  onRequestChanges: (jobId: string, note: string) => Promise<void>;
  onSubmitForApproval: (jobId: string) => Promise<void>;
  onJobUpdated: (job: PublishJobRecord) => void;
  onOpenJob: (jobId: string) => void;
  onToast: (message: string) => void;
}

type ApprovalFilter = 'needs_action' | 'pending_approval' | 'changes_requested' | 'reviewed';

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  reviewer: 'Reviewer',
};

const ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  owner: 'Full control including deleting the workspace and managing admins',
  admin: 'Manage accounts, webhooks, members, and approve posts',
  editor: 'Upload videos, write drafts, and submit posts for review',
  reviewer: 'Approve posts or request changes with feedback notes',
};

const ROLE_BADGE_STYLES: Record<WorkspaceRole, string> = {
  owner: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  admin: 'bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]',
  editor: 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]',
  reviewer: 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]',
};

const PERMISSION_ROWS: Array<{ label: string; roles: Record<WorkspaceRole, boolean> }> = [
  { label: 'Upload videos & edit drafts', roles: { owner: true, admin: true, editor: true, reviewer: false } },
  { label: 'Approve / request changes', roles: { owner: true, admin: true, editor: false, reviewer: true } },
  { label: 'Manage presets & brand watermark', roles: { owner: true, admin: true, editor: true, reviewer: false } },
  { label: 'Connect social accounts & webhooks', roles: { owner: true, admin: true, editor: false, reviewer: false } },
  { label: 'Invite & remove members', roles: { owner: true, admin: true, editor: false, reviewer: false } },
  { label: 'Rename or delete workspace', roles: { owner: true, admin: false, editor: false, reviewer: false } },
];

export function TeamApprovalsView({
  currentUserId,
  workspaces,
  activeWorkspace,
  incomingInvites,
  jobs,
  onSwitchWorkspace,
  onRefreshWorkspaces,
  onApproveJob,
  onRequestChanges,
  onSubmitForApproval,
  onJobUpdated,
  onOpenJob,
  onToast,
}: TeamApprovalsViewProps) {
  const [subTab, setSubTab] = useState<'approvals' | 'members'>(
    activeWorkspace.isPersonal ? 'members' : 'approvals',
  );

  // Approval queue filters & bulk selection
  const [approvalFilter, setApprovalFilter] = useState<ApprovalFilter>('needs_action');
  const [platformFilter, setPlatformFilter] = useState<'all' | Platform>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJobIds, setSelectedJobIds] = useState<Set<string>>(new Set());
  const [bulkApproving, setBulkApproving] = useState(false);

  // Members & invites state
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [sentInvites, setSentInvites] = useState<WorkspaceInvite[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [showRoleMatrix, setShowRoleMatrix] = useState(false);
  const [teamWatermark, setTeamWatermark] = useState<BrandWatermarkRecord | null>(null);

  // Create workspace form
  const [newWsName, setNewWsName] = useState('');
  const [newWsRequireApproval, setNewWsRequireApproval] = useState(true);
  const [creatingWs, setCreatingWs] = useState(false);
  const [createWsError, setCreateWsError] = useState<string | null>(null);

  // Active workspace rename / settings
  const [editingWsName, setEditingWsName] = useState(activeWorkspace.name);
  const [savingSettings, setSavingSettings] = useState(false);
  const [deletingWs, setDeletingWs] = useState(false);
  const [confirmDeleteWs, setConfirmDeleteWs] = useState(false);

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('editor');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Approval queue actions
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftCaption, setDraftCaption] = useState('');
  const [draftHashtags, setDraftHashtags] = useState('');
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);

  // Keep state clean and pick the right default tab whenever the user switches workspaces
  useEffect(() => {
    setEditingWsName(activeWorkspace.name);
    setConfirmDeleteWs(false);
    setConfirmRemoveUid(null);
    setEditingDraftId(null);
    setSelectedJobIds(new Set());
    setApprovalFilter('needs_action');
    setPlatformFilter('all');
    setSearchQuery('');
    setInviteError(null);
    setSubTab(
      activeWorkspace.isPersonal &&
        activeWorkspace.memberCount <= 1 &&
        !activeWorkspace.requireApproval &&
        activeWorkspace.pendingApprovalsCount === 0
        ? 'members'
        : 'approvals',
    );
  }, [
    activeWorkspace.id,
    activeWorkspace.name,
    activeWorkspace.isPersonal,
    activeWorkspace.memberCount,
    activeWorkspace.requireApproval,
    activeWorkspace.pendingApprovalsCount,
  ]);

  const loadMembers = useCallback(async () => {
    setMembersLoading(true);
    setMembersError(null);
    try {
      const data = await apiFetchWorkspaceMembers(activeWorkspace.id);
      setMembers(data.members);
      setSentInvites(data.invites);
    } catch (err) {
      setMembersError(err instanceof Error ? err.message : 'Unable to load workspace members.');
    } finally {
      setMembersLoading(false);
    }
  }, [activeWorkspace.id]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    let active = true;
    apiFetchBrandWatermark()
      .then((wm) => {
        if (active) setTeamWatermark(wm);
      })
      .catch(() => {
        if (active) setTeamWatermark(null);
      });
    return () => {
      active = false;
    };
  }, [activeWorkspace.id]);

  const pendingJobs = useMemo(
    () => jobs.filter((j) => j.status === 'pending_approval'),
    [jobs],
  );
  const changesJobs = useMemo(
    () => jobs.filter((j) => j.status === 'changes_requested'),
    [jobs],
  );
  const reviewedJobs = useMemo(
    () =>
      jobs
        .filter((j) => Boolean(j.reviewedAt) && j.status !== 'pending_approval')
        .sort((a, b) => (b.reviewedAt || b.updatedAt).localeCompare(a.reviewedAt || a.updatedAt)),
    [jobs],
  );

  const availablePlatforms = useMemo(() => {
    const set = new Set<Platform>();
    for (const j of jobs) {
      if (j.status === 'pending_approval' || j.status === 'changes_requested' || j.reviewedAt) {
        set.add(j.platform);
      }
    }
    return Array.from(set);
  }, [jobs]);

  const filteredApprovalJobs = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const base =
      approvalFilter === 'pending_approval'
        ? pendingJobs
        : approvalFilter === 'changes_requested'
          ? changesJobs
          : approvalFilter === 'reviewed'
            ? reviewedJobs
            : [...pendingJobs, ...changesJobs];

    return base
      .filter((j) => (platformFilter === 'all' ? true : j.platform === platformFilter))
      .filter((j) => {
        if (!needle) return true;
        return (
          (j.title || '').toLowerCase().includes(needle) ||
          j.videoFileName.toLowerCase().includes(needle) ||
          j.caption.toLowerCase().includes(needle) ||
          (j.createdByName || '').toLowerCase().includes(needle) ||
          (j.reviewedByName || '').toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => {
        if (approvalFilter === 'reviewed') {
          return (b.reviewedAt || b.updatedAt).localeCompare(a.reviewedAt || a.updatedAt);
        }
        if (a.status !== b.status) return a.status === 'pending_approval' ? -1 : 1;
        return (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt);
      });
  }, [approvalFilter, pendingJobs, changesJobs, reviewedJobs, platformFilter, searchQuery]);

  const selectablePendingIds = useMemo(
    () =>
      filteredApprovalJobs
        .filter((j) => j.status === 'pending_approval')
        .map((j) => j.id),
    [filteredApprovalJobs],
  );

  const canApprove = hasWorkspacePermission(activeWorkspace.role, 'approve_jobs');
  const canCreate = hasWorkspacePermission(activeWorkspace.role, 'create_jobs');
  const canManageMembers = hasWorkspacePermission(activeWorkspace.role, 'manage_members');
  const isOwner = activeWorkspace.role === 'owner';
  const isPrimaryOwner = currentUserId === activeWorkspace.ownerUserId;

  const handleToggleSelectJob = (jobId: string) => {
    setSelectedJobIds((prev) => {
      const next = new Set(prev);
      if (next.has(jobId)) next.delete(jobId);
      else next.add(jobId);
      return next;
    });
  };

  const handleToggleSelectAllPending = () => {
    const allSelected =
      selectablePendingIds.length > 0 &&
      selectablePendingIds.every((id) => selectedJobIds.has(id));
    if (allSelected) {
      setSelectedJobIds(new Set());
    } else {
      setSelectedJobIds(new Set(selectablePendingIds));
    }
  };

  const handleBulkApprove = async () => {
    const ids = selectablePendingIds.filter((id) => selectedJobIds.has(id));
    if (ids.length === 0) return;
    setBulkApproving(true);
    let succeeded = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await onApproveJob(id);
        succeeded += 1;
      } catch {
        failed += 1;
      }
    }
    setSelectedJobIds(new Set());
    setBulkApproving(false);
    if (failed === 0) {
      onToast(`Approved ${succeeded} ${succeeded === 1 ? 'post' : 'posts'}.`);
    } else {
      onToast(`Approved ${succeeded} posts (${failed} failed — review individually).`);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) {
      setCreateWsError('Enter a name for your team workspace.');
      return;
    }
    setCreateWsError(null);
    setCreatingWs(true);
    try {
      const created = await apiCreateWorkspace({
        name: newWsName.trim(),
        requireApproval: newWsRequireApproval,
      });
      setNewWsName('');
      await onRefreshWorkspaces();
      onSwitchWorkspace(created.id);
      onToast(`Created team workspace "${created.name}".`);
      setSubTab('members');
    } catch (err) {
      setCreateWsError(err instanceof Error ? err.message : 'Unable to create workspace.');
    } finally {
      setCreatingWs(false);
    }
  };

  const handleSaveSettings = async (patch: { name?: string; requireApproval?: boolean }) => {
    setSavingSettings(true);
    try {
      await apiUpdateWorkspace(activeWorkspace.id, patch);
      await onRefreshWorkspaces();
      onToast('Workspace settings updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDeleteWorkspace = async () => {
    if (activeWorkspace.isPersonal) return;
    setDeletingWs(true);
    try {
      await apiDeleteWorkspace(activeWorkspace.id);
      await onRefreshWorkspaces();
      onSwitchWorkspace(currentUserId);
      onToast(`Deleted "${activeWorkspace.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete workspace.');
    } finally {
      setDeletingWs(false);
      setConfirmDeleteWs(false);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) {
      setInviteError('Enter a teammate email address.');
      return;
    }
    setInviteError(null);
    setInviting(true);
    try {
      const created = await apiInviteWorkspaceMember(activeWorkspace.id, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setSentInvites((prev) => [created, ...prev]);
      setInviteEmail('');
      onToast(`Invitation sent to ${created.email} as ${ROLE_LABELS[created.role]}.`);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Unable to invite teammate.');
    } finally {
      setInviting(false);
    }
  };

  const handleCopyInviteNote = async (invite: WorkspaceInvite) => {
    const appUrl = window.location.origin;
    const text = `You've been invited to join "${invite.workspaceName}" on Streamline as ${ROLE_LABELS[invite.role]}. Sign in with Google using ${invite.email} at ${appUrl} and open Team & Approvals to accept.`;
    try {
      await navigator.clipboard.writeText(text);
      onToast(`Copied invite instructions for ${invite.email}.`);
    } catch {
      onToast('Could not copy to clipboard.');
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    try {
      await apiRevokeWorkspaceInvite(activeWorkspace.id, inviteId);
      setSentInvites((prev) => prev.filter((i) => i.id !== inviteId));
      onToast('Invitation revoked.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not revoke invitation.');
    }
  };

  const handleAcceptInvite = async (invite: WorkspaceInvite) => {
    setBusyInviteId(invite.id);
    try {
      const wsId = await apiAcceptWorkspaceInvite(invite.id);
      await onRefreshWorkspaces();
      onSwitchWorkspace(wsId);
      onToast(`Joined "${invite.workspaceName}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to accept invite.');
    } finally {
      setBusyInviteId(null);
    }
  };

  const handleDeclineInvite = async (invite: WorkspaceInvite) => {
    setBusyInviteId(invite.id);
    try {
      await apiDeclineWorkspaceInvite(invite.id);
      await onRefreshWorkspaces();
      onToast('Invitation declined.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to decline invite.');
    } finally {
      setBusyInviteId(null);
    }
  };

  const handleRoleChange = async (memberUid: string, nextRole: WorkspaceRole) => {
    try {
      const updated = await apiUpdateWorkspaceMemberRole(activeWorkspace.id, memberUid, nextRole);
      setMembers((prev) => prev.map((m) => (m.userId === memberUid ? updated : m)));
      onToast(`Updated role to ${ROLE_LABELS[nextRole]}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update role.');
    }
  };

  const handleRemoveMember = async (member: WorkspaceMember) => {
    try {
      await apiRemoveWorkspaceMember(activeWorkspace.id, member.userId);
      setConfirmRemoveUid(null);
      if (member.userId === currentUserId) {
        await onRefreshWorkspaces();
        onSwitchWorkspace(currentUserId);
        onToast(`Left "${activeWorkspace.name}".`);
      } else {
        setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
        onToast(`Removed ${member.displayName}.`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove member.');
    }
  };

  const handleApproveClick = async (jobId: string) => {
    setBusyJobId(jobId);
    try {
      await onApproveJob(jobId, reviewNotes[jobId]?.trim() || undefined);
      setReviewNotes((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      setSelectedJobIds((prev) => {
        const next = new Set(prev);
        next.delete(jobId);
        return next;
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to approve post.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleChangesClick = async (jobId: string) => {
    const note = (reviewNotes[jobId] || '').trim();
    if (!note) {
      onToast('Add a brief note explaining what needs to be changed.');
      return;
    }
    setBusyJobId(jobId);
    try {
      await onRequestChanges(jobId, note);
      setReviewNotes((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      setSelectedJobIds((prev) => {
        const next = new Set(prev);
        next.delete(jobId);
        return next;
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to request changes.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleResubmitClick = async (jobId: string) => {
    setBusyJobId(jobId);
    try {
      await onSubmitForApproval(jobId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to resubmit draft.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleStartEditDraft = (job: PublishJobRecord) => {
    setEditingDraftId(job.id);
    setDraftTitle(job.title || '');
    setDraftCaption(job.caption);
    setDraftHashtags((job.hashtags || []).join(' '));
  };

  const handleSaveDraft = async (job: PublishJobRecord, resubmit: boolean) => {
    const limit = PLATFORM_CHAR_LIMITS[job.platform];
    if (!draftCaption.trim()) {
      onToast('Caption cannot be empty.');
      return;
    }
    if (draftCaption.length > limit) {
      onToast(`${PLATFORM_LABELS[job.platform]} captions must be ${limit} characters or fewer.`);
      return;
    }
    setBusyJobId(job.id);
    try {
      const updated = await apiUpdateJobContent(job.id, {
        title: draftTitle.trim() || undefined,
        caption: draftCaption.trim(),
        hashtags: parseHashtagInput(draftHashtags),
        resubmit,
      });
      onJobUpdated(updated);
      setEditingDraftId(null);
      onToast(resubmit ? 'Updated and resubmitted for approval.' : 'Draft copy saved.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      setBusyJobId(null);
    }
  };

  const selectedPendingCount = selectablePendingIds.filter((id) => selectedJobIds.has(id)).length;
  const allPendingSelected =
    selectablePendingIds.length > 0 && selectedPendingCount === selectablePendingIds.length;

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight text-[#0F172A]">
            Team Workspaces & Approvals
          </h2>
          <p className="text-sm text-[#475569]">
            Collaborate in shared brand workspaces, manage member roles, and review drafts before they publish.
          </p>
        </div>

        <div className="inline-flex p-1 bg-white border border-[#E2E8F0] rounded-lg shrink-0 self-start">
          <button
            type="button"
            onClick={() => setSubTab('approvals')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'approvals'
                ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Approvals
            {pendingJobs.length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.25 rounded-full text-[10px] font-mono tabular-nums bg-[#6D28D9] text-white">
                {pendingJobs.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('members')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'members'
                ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Workspaces & Members
          </button>
        </div>
      </div>

      {/* Workspace snapshot KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#64748B]">Pending review</p>
          <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#0F172A]">
            {pendingJobs.length}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#64748B]">Changes requested</p>
          <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#0F172A]">
            {changesJobs.length}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#64748B]">Workspace members</p>
          <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#0F172A]">
            {members.length > 0 ? members.length : activeWorkspace.memberCount}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3.5">
          <p className="text-[11px] font-medium text-[#64748B]">Approval gate</p>
          <p className="mt-1 text-sm font-semibold text-[#0F172A] truncate">
            {activeWorkspace.requireApproval ? 'Required for editors' : 'Optional review'}
          </p>
        </div>
      </div>

      {/* Incoming invites banner (always visible when present) */}
      {incomingInvites.length > 0 && (
        <section className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1E3A8A]">
            <Mail className="w-4 h-4 shrink-0" />
            <span>
              You have {incomingInvites.length}{' '}
              {incomingInvites.length === 1 ? 'pending team invitation' : 'pending team invitations'}
            </span>
          </div>
          <div className="space-y-2">
            {incomingInvites.map((invite) => (
              <div
                key={invite.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-[#BFDBFE] rounded-lg px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#0F172A] truncate">
                    {invite.workspaceName}
                  </p>
                  <p className="text-xs text-[#475569]">
                    Invited by {invite.invitedByName} as{' '}
                    <span className="font-semibold text-[#0F172A]">{ROLE_LABELS[invite.role]}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyInviteId === invite.id}
                    onClick={() => void handleAcceptInvite(invite)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
                  >
                    {busyInviteId === invite.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={busyInviteId === invite.id}
                    onClick={() => void handleDeclineInvite(invite)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" />
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* APPROVALS QUEUE TAB */}
      {subTab === 'approvals' && (
        <section className="space-y-4">
          {activeWorkspace.isPersonal &&
          activeWorkspace.memberCount <= 1 &&
          !activeWorkspace.requireApproval &&
          pendingJobs.length === 0 &&
          changesJobs.length === 0 &&
          reviewedJobs.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-8 text-center space-y-3">
              <ShieldCheck className="w-8 h-8 text-[#94A3B8] mx-auto" />
              <div className="space-y-1 max-w-md mx-auto">
                <p className="text-sm font-semibold text-[#0F172A]">
                  Invite members to use approvals
                </p>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Add Owner, Admin, Editor, or Reviewer members directly to your Personal workspace — or create a separate team workspace — and turn on approval checks so drafts require sign-off before going live.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('members')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
              >
                <Users className="w-3.5 h-3.5" />
                Add members
              </button>
            </div>
          ) : (
            <>
              {/* Filter & search toolbar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white border border-[#E2E8F0] rounded-xl p-3">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'needs_action', label: 'Needs action', count: pendingJobs.length + changesJobs.length },
                      { id: 'pending_approval', label: 'Pending review', count: pendingJobs.length },
                      { id: 'changes_requested', label: 'Changes requested', count: changesJobs.length },
                      { id: 'reviewed', label: 'History', count: reviewedJobs.length },
                    ] as const
                  ).map((item) => {
                    const active = approvalFilter === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setApprovalFilter(item.id);
                          setSelectedJobIds(new Set());
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                        }`}
                      >
                        {item.id === 'reviewed' && <History className="w-3.5 h-3.5" />}
                        {item.label}
                        <span className="font-mono tabular-nums text-[10px] opacity-75">
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  {availablePlatforms.length > 1 && (
                    <select
                      aria-label="Filter by platform"
                      value={platformFilter}
                      onChange={(e) => setPlatformFilter(e.target.value as 'all' | Platform)}
                      className="px-2.5 py-1.5 text-xs text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="all">All platforms</option>
                      {availablePlatforms.map((p) => (
                        <option key={p} value={p}>
                          {PLATFORM_LABELS[p]}
                        </option>
                      ))}
                    </select>
                  )}

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search drafts or author…"
                      className="w-full sm:w-52 pl-8 pr-3 py-1.5 text-xs text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:bg-white focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              {/* Bulk approve bar */}
              {canApprove && approvalFilter !== 'reviewed' && selectablePendingIds.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl text-xs">
                  <label className="inline-flex items-center gap-2 text-[#334155] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allPendingSelected}
                      onChange={handleToggleSelectAllPending}
                      className="rounded border-[#CBD5E1] accent-[#2563EB]"
                    />
                    <span>
                      Select all pending ({selectablePendingIds.length})
                    </span>
                  </label>
                  {selectedPendingCount > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[#64748B] font-mono tabular-nums">
                        {selectedPendingCount} selected
                      </span>
                      <button
                        type="button"
                        disabled={bulkApproving}
                        onClick={() => void handleBulkApprove()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg disabled:opacity-50 whitespace-nowrap"
                      >
                        {bulkApproving ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {bulkApproving
                          ? 'Approving…'
                          : `Approve selected (${selectedPendingCount})`}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {filteredApprovalJobs.length === 0 ? (
                <div className="bg-white border border-[#E2E8F0] rounded-xl p-8 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-[#16A34A] mx-auto" />
                  <p className="text-sm font-semibold text-[#0F172A]">
                    {approvalFilter === 'reviewed' ? 'No review history yet' : 'All caught up'}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {searchQuery || platformFilter !== 'all'
                      ? 'No posts match your current search or platform filter.'
                      : approvalFilter === 'reviewed'
                        ? `Approved and reviewed posts in ${activeWorkspace.name} will appear here.`
                        : `No posts are currently waiting for review in ${activeWorkspace.name}.`}
                  </p>
                  {(searchQuery || platformFilter !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setPlatformFilter('all');
                      }}
                      className="mt-1 text-xs font-medium text-[#2563EB] hover:underline"
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredApprovalJobs.map((job) => {
                    const isEditing = editingDraftId === job.id;
                    const isBusy = busyJobId === job.id || bulkApproving;
                    const isPending = job.status === 'pending_approval';
                    const isChanges = job.status === 'changes_requested';
                    const isReviewedRow = approvalFilter === 'reviewed';
                    const charLimit = PLATFORM_CHAR_LIMITS[job.platform];
                    const draftOverLimit = isEditing && draftCaption.length > charLimit;

                    return (
                      <article
                        key={job.id}
                        className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            {canApprove && isPending && !isReviewedRow && (
                              <input
                                type="checkbox"
                                aria-label={`Select ${job.title || job.videoFileName}`}
                                checked={selectedJobIds.has(job.id)}
                                onChange={() => handleToggleSelectJob(job.id)}
                                className="mt-1.5 rounded border-[#CBD5E1] accent-[#2563EB] shrink-0 cursor-pointer"
                              />
                            )}
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                                <PlatformIcon platform={job.platform} className="w-4 h-4 shrink-0" />
                                <span className="font-medium text-[#0F172A]">
                                  {getDestinationLabel(job.platform, {
                                    youtubeFormat: job.youtubeFormat,
                                    facebookFormat: job.facebookFormat,
                                  })}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>By {job.createdByName || 'Team member'}</span>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                  <Clock className="w-3 h-3" />
                                  {formatTimestamp(job.scheduledAt)}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => onOpenJob(job.id)}
                                className="text-left text-base font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors break-words"
                              >
                                {job.title || job.videoFileName}
                              </button>
                            </div>
                          </div>
                          <StatusLabel status={job.status} />
                        </div>

                        {job.reviewedAt && (isChanges || isReviewedRow) && (
                          <div
                            className={`p-3 rounded-lg text-xs border space-y-0.5 ${
                              isChanges
                                ? 'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]'
                                : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                            }`}
                          >
                            <p className="font-medium">
                              {isChanges ? 'Changes requested' : 'Reviewed'} by{' '}
                              {job.reviewedByName || 'reviewer'} · {formatTimestamp(job.reviewedAt)}
                            </p>
                            {job.reviewNote && <p>{job.reviewNote}</p>}
                          </div>
                        )}

                        {isEditing ? (
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-[#475569]">Title</label>
                              <input
                                type="text"
                                maxLength={120}
                                value={draftTitle}
                                onChange={(e) => setDraftTitle(e.target.value)}
                                placeholder="Post title"
                                className="w-full px-3 py-2 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-medium text-[#475569]">Caption</label>
                                <span
                                  className={`text-[11px] font-mono tabular-nums ${
                                    draftOverLimit ? 'text-[#B91C1C]' : 'text-[#64748B]'
                                  }`}
                                >
                                  {draftCaption.length} / {charLimit}
                                </span>
                              </div>
                              <textarea
                                rows={3}
                                value={draftCaption}
                                onChange={(e) => setDraftCaption(e.target.value)}
                                className={`w-full px-3 py-2 text-sm text-[#0F172A] bg-white border rounded-lg focus:outline-none ${
                                  draftOverLimit
                                    ? 'border-[#F87171] focus:border-[#DC2626]'
                                    : 'border-[#CBD5E1] focus:border-[#2563EB]'
                                }`}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-[#475569]">
                                Hashtags (space separated)
                              </label>
                              <input
                                type="text"
                                value={draftHashtags}
                                onChange={(e) => setDraftHashtags(e.target.value)}
                                className="w-full px-3 py-2 text-xs font-mono text-[#2563EB] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy || draftOverLimit}
                                onClick={() => void handleSaveDraft(job, isChanges)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
                              >
                                {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                {isChanges ? 'Save & resubmit' : 'Save draft'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingDraftId(null)}
                                className="px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC]"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <p className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed">
                              {job.caption}
                            </p>
                            {job.hashtags && job.hashtags.length > 0 && (
                              <p className="text-xs font-mono text-[#2563EB] break-words">
                                {job.hashtags.join(' ')}
                              </p>
                            )}
                          </div>
                        )}

                        {/* Action Bar */}
                        {!isEditing && (
                          <div className="pt-3 border-t border-[#E2E8F0] space-y-2.5">
                            {isPending && canApprove && (
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  type="text"
                                  value={reviewNotes[job.id] || ''}
                                  onChange={(e) =>
                                    setReviewNotes((prev) => ({ ...prev, [job.id]: e.target.value }))
                                  }
                                  placeholder="Optional note on approve, or feedback when requesting changes…"
                                  className="flex-1 px-3 py-2 text-xs text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
                                />
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleApproveClick(job.id)}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg disabled:opacity-50 whitespace-nowrap"
                                  >
                                    {busyJobId === job.id ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                    )}
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleChangesClick(job.id)}
                                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#9A3412] bg-white border border-[#FDBA74] hover:bg-[#FFF7ED] rounded-lg disabled:opacity-50 whitespace-nowrap"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    Request changes
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              {!isReviewedRow && canCreate && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditDraft(job)}
                                  className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg"
                                >
                                  Edit copy
                                </button>
                              )}
                              {isChanges && canCreate && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleResubmitClick(job.id)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
                                >
                                  {busyJobId === job.id && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  )}
                                  Resubmit for approval
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenJob(job.id)}
                                className="px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A]"
                              >
                                View details
                              </button>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* WORKSPACES & MEMBERS TAB */}
      {subTab === 'members' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left column: All workspaces + Create workspace */}
          <div className="lg:col-span-5 space-y-6">
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
              <h3 className="text-sm font-semibold text-[#0F172A]">Your workspaces</h3>
              <ul className="space-y-2">
                {workspaces.map((ws) => {
                  const isActive = ws.id === activeWorkspace.id;
                  return (
                    <li key={ws.id}>
                      <button
                        type="button"
                        onClick={() => onSwitchWorkspace(ws.id)}
                        className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border text-left transition-colors ${
                          isActive
                            ? 'bg-[#EFF6FF] border-[#93C5FD]'
                            : 'bg-white border-[#E2E8F0] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#0F172A] truncate">{ws.name}</p>
                          <p className="text-[11px] text-[#64748B]">
                            {ROLE_LABELS[ws.role]} · {ws.memberCount}{' '}
                            {ws.memberCount === 1 ? 'member' : 'members'}
                            {ws.requireApproval ? ' · Approvals on' : ''}
                          </p>
                        </div>
                        {ws.pendingApprovalsCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums bg-[#6D28D9] text-white shrink-0">
                            {ws.pendingApprovalsCount}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#0F172A]">Create team workspace</h3>
                <p className="text-xs text-[#64748B]">
                  Each workspace isolates connected social accounts, brand watermarks, calendar, analytics, webhooks, and team members.
                </p>
              </div>
              <form onSubmit={handleCreateWorkspace} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="ws-name" className="text-xs font-medium text-[#475569]">
                    Workspace name
                  </label>
                  <input
                    id="ws-name"
                    type="text"
                    maxLength={80}
                    value={newWsName}
                    onChange={(e) => setNewWsName(e.target.value)}
                    placeholder="e.g. Acme Brand Studio"
                    className="w-full px-3 py-2 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <label className="flex items-start gap-2.5 text-xs text-[#334155] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newWsRequireApproval}
                    onChange={(e) => setNewWsRequireApproval(e.target.checked)}
                    className="mt-0.5 rounded border-[#CBD5E1] text-[#2563EB]"
                  />
                  <span>
                    <span className="font-medium text-[#0F172A]">Require approval before publishing</span>
                    <br />
                    <span className="text-[#64748B]">
                      Posts scheduled by editors wait in Approvals until reviewed.
                    </span>
                  </span>
                </label>
                {createWsError && (
                  <p role="alert" className="text-xs text-[#B91C1C]">
                    {createWsError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={creatingWs}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
                >
                  {creatingWs ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  Create workspace
                </button>
              </form>
            </section>
          </div>

          {/* Right column: Active workspace settings + members + invites + role guide */}
          <div className="lg:col-span-7 space-y-6">
            {/* Settings card */}
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    {activeWorkspace.name} settings
                  </h3>
                  {activeWorkspace.isPersonal && (
                    <p className="text-xs text-[#64748B]">
                      Invite Owner, Admin, Editor, or Reviewer collaborators directly into your Personal workspace.
                    </p>
                  )}
                </div>
                <span className={`px-2 py-0.5 text-[11px] font-medium rounded-full border shrink-0 ${ROLE_BADGE_STYLES[activeWorkspace.role]}`}>
                  {isPrimaryOwner ? 'Owner' : ROLE_LABELS[activeWorkspace.role]}
                </span>
              </div>

              {isOwner && (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    maxLength={80}
                    value={editingWsName}
                    onChange={(e) => setEditingWsName(e.target.value)}
                    className="flex-1 px-3 py-2 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    disabled={
                      savingSettings ||
                      !editingWsName.trim() ||
                      editingWsName.trim() === activeWorkspace.name
                    }
                    onClick={() => void handleSaveSettings({ name: editingWsName.trim() })}
                    className="px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg disabled:opacity-50"
                  >
                    Rename
                  </button>
                </div>
              )}

              <label className="flex items-start gap-2.5 text-xs text-[#334155]">
                <input
                  type="checkbox"
                  disabled={!canManageMembers || savingSettings}
                  checked={activeWorkspace.requireApproval}
                  onChange={(e) =>
                    void handleSaveSettings({ requireApproval: e.target.checked })
                  }
                  className="mt-0.5 rounded border-[#CBD5E1] text-[#2563EB]"
                />
                <span>
                  <span className="font-medium text-[#0F172A]">
                    Require approval before editor posts publish
                  </span>
                  <br />
                  <span className="text-[#64748B]">
                    When enabled, posts submitted by editors wait in the Approvals queue until a reviewer, admin, or owner approves them.
                  </span>
                </span>
              </label>

              <div className="flex items-center gap-2 text-xs text-[#475569] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                <Stamp className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                {teamWatermark?.hasLogo ? (
                  <span>
                    Brand watermark saved ({teamWatermark.logoFileName || 'logo'}) ·{' '}
                    {teamWatermark.enabled ? 'Auto-on in Upload Studio' : 'Saved, off by default'}
                  </span>
                ) : (
                  <span>
                    No brand watermark saved yet — upload a logo inside Upload Studio and click Save as default.
                  </span>
                )}
              </div>

              {!activeWorkspace.isPersonal && isPrimaryOwner && (
                <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[#64748B]">
                    Deleting removes team memberships and pending invites.
                  </span>
                  {confirmDeleteWs ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingWs}
                        onClick={() => void handleDeleteWorkspace()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-lg disabled:opacity-50"
                      >
                        {deletingWs && <Loader2 className="w-3 h-3 animate-spin" />}
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteWs(false)}
                        className="px-2.5 py-1.5 text-xs font-medium text-[#475569]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteWs(true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-white border border-[#FECACA] hover:bg-[#FEF2F2] rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete workspace
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Invite form */}
            {canManageMembers && (
              <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    {activeWorkspace.isPersonal ? 'Add member to Personal workspace' : 'Invite teammate'}
                  </h3>
                  <p className="text-xs text-[#64748B]">
                    Invitations appear inside the member’s Streamline account once they sign in with Google using that email.
                  </p>
                </div>
                <form
                  onSubmit={handleSendInvite}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@company.com"
                    className="flex-1 px-3 py-2 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  <select
                    aria-label="Member role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                    className="px-3 py-2 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
                  >
                    {isPrimaryOwner && <option value="owner">Owner (Co-owner)</option>}
                    {isOwner && <option value="admin">Admin</option>}
                    <option value="editor">Editor</option>
                    <option value="reviewer">Reviewer</option>
                  </select>
                  <button
                    type="submit"
                    disabled={inviting}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50 whitespace-nowrap"
                  >
                    {inviting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Mail className="w-3.5 h-3.5" />
                    )}
                    Invite
                  </button>
                </form>
                <p className="text-[11px] text-[#64748B]">
                  {ROLE_DESCRIPTIONS[inviteRole]}
                </p>
                {inviteError && (
                  <p role="alert" className="text-xs text-[#B91C1C]">
                    {inviteError}
                  </p>
                )}
              </section>
            )}

            {/* Members list */}
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Members ({members.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setShowRoleMatrix((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8]"
                >
                  {showRoleMatrix ? 'Hide permissions' : 'Role permissions'}
                  {showRoleMatrix ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showRoleMatrix && (
                <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="py-2 px-3 font-medium">Capability</th>
                        {(['owner', 'admin', 'editor', 'reviewer'] as WorkspaceRole[]).map((role) => (
                          <th key={role} className="py-2 px-2 font-medium text-center">
                            {ROLE_LABELS[role]}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {PERMISSION_ROWS.map((row) => (
                        <tr key={row.label}>
                          <td className="py-2 px-3 text-[#334155]">{row.label}</td>
                          {(['owner', 'admin', 'editor', 'reviewer'] as WorkspaceRole[]).map((role) => (
                            <td key={role} className="py-2 px-2 text-center">
                              {row.roles[role] ? (
                                <Check className="w-3.5 h-3.5 text-[#16A34A] mx-auto" />
                              ) : (
                                <span className="text-[#CBD5E1]">—</span>
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {membersLoading && (
                <div className="flex items-center gap-2 text-xs text-[#64748B]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
                  Loading members…
                </div>
              )}

              {membersError && (
                <div className="flex items-center gap-2 text-xs text-[#B91C1C]">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{membersError}</span>
                </div>
              )}

              {!membersLoading && members.length > 0 && (
                <ul className="divide-y divide-[#E2E8F0]">
                  {members.map((member) => {
                    const isSelf = member.userId === currentUserId;
                    const isMemberPrimaryOwner = member.userId === activeWorkspace.ownerUserId;
                    const canEditRole =
                      !isMemberPrimaryOwner &&
                      canManageMembers &&
                      (isPrimaryOwner ||
                        (isOwner && member.role !== 'owner') ||
                        (member.role !== 'owner' && member.role !== 'admin'));
                    const canRemove =
                      !isMemberPrimaryOwner &&
                      (isSelf ||
                        (canManageMembers &&
                          (isPrimaryOwner ||
                            (isOwner && member.role !== 'owner') ||
                            (member.role !== 'owner' && member.role !== 'admin'))));
                    const confirming = confirmRemoveUid === member.userId;

                    return (
                      <li
                        key={member.userId}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {member.photoURL ? (
                            <img
                              src={member.photoURL}
                              alt={member.displayName}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-full object-cover border border-[#E2E8F0] shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-[#E2E8F0] text-[#0F172A] text-xs font-semibold flex items-center justify-center shrink-0">
                              {(member.displayName || member.email || 'M')[0].toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0F172A] truncate">
                              {member.displayName}
                              {isSelf && (
                                <span className="ml-1.5 text-[11px] font-normal text-[#64748B]">
                                  (you)
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-[#64748B] truncate">{member.email}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {canEditRole ? (
                            <select
                              aria-label={`Role for ${member.displayName}`}
                              value={member.role}
                              onChange={(e) =>
                                void handleRoleChange(
                                  member.userId,
                                  e.target.value as WorkspaceRole,
                                )
                              }
                              className="px-2.5 py-1 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md"
                            >
                              {isPrimaryOwner && <option value="owner">Owner</option>}
                              {isOwner && <option value="admin">Admin</option>}
                              <option value="editor">Editor</option>
                              <option value="reviewer">Reviewer</option>
                            </select>
                          ) : (
                            <span
                              className={`px-2.5 py-1 text-xs font-medium rounded-md border ${ROLE_BADGE_STYLES[member.role]}`}
                            >
                              {isMemberPrimaryOwner ? 'Primary owner' : ROLE_LABELS[member.role]}
                            </span>
                          )}
                          {canRemove &&
                            (confirming ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveMember(member)}
                                  className="px-2 py-1 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md"
                                >
                                  {isSelf ? 'Leave' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveUid(null)}
                                  className="px-1.5 py-1 text-xs text-[#64748B] hover:text-[#0F172A]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUid(member.userId)}
                                className="px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] rounded-md"
                              >
                                {isSelf ? 'Leave' : 'Remove'}
                              </button>
                            ))}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {sentInvites.length > 0 && (
                <div className="pt-4 border-t border-[#E2E8F0] space-y-2">
                  <h4 className="text-xs font-semibold text-[#475569]">
                    Pending invitations ({sentInvites.length})
                  </h4>
                  <ul className="space-y-2">
                    {sentInvites.map((inv) => (
                      <li
                        key={inv.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-[#0F172A] truncate">{inv.email}</p>
                          <p className="text-[#64748B]">
                            {ROLE_LABELS[inv.role]} · Invited by {inv.invitedByName}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyInviteNote(inv)}
                            className="inline-flex items-center gap-1 text-[#2563EB] hover:text-[#1D4ED8] font-medium"
                          >
                            <Copy className="w-3 h-3" />
                            Copy note
                          </button>
                          {canManageMembers && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeInvite(inv.id)}
                              className="text-[#B91C1C] hover:underline"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
