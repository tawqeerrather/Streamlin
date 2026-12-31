import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  ALL_PLATFORMS,
  type AnalyticsDailyPoint,
  type AnalyticsPlatformSummary,
  type AnalyticsResponse,
  type ApprovalStatus,
  type BillingCycle,
  type BrandWatermarkRecord,
  type CaptionPresetRecord,
  type FacebookFormat,
  type JobStatus,
  type PlanTier,
  type Platform,
  type PublishJobRecord,
  type VideoAssetRecord,
  type WatermarkConfig,
  type WebhookEvent,
  type WebhookProvider,
  type WebhookSummary,
  type WorkspaceInvite,
  type WorkspaceMember,
  type WorkspacePlanState,
  type WorkspaceRole,
  type WorkspaceSummary,
  type YouTubeFormat,
} from '../types';

function requireCurrentUser() {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to continue.');
  }
  return user;
}

function makeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function tsToIso(value: unknown, fallback = ''): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return fallback;
}

function cleanRole(value: unknown): WorkspaceRole {
  return value === 'owner' || value === 'admin' || value === 'editor' || value === 'reviewer'
    ? value
    : 'reviewer';
}

function cleanPlatform(value: unknown): Platform {
  return ALL_PLATFORMS.includes(value as Platform) ? (value as Platform) : 'youtube';
}

function cleanJobStatus(value: unknown): JobStatus {
  const valid: JobStatus[] = [
    'pending_approval',
    'changes_requested',
    'queued',
    'uploading',
    'published',
    'failed',
  ];
  return valid.includes(value as JobStatus) ? (value as JobStatus) : 'queued';
}

function cleanApprovalStatus(value: unknown): ApprovalStatus {
  return value === 'not_required' ||
    value === 'pending' ||
    value === 'approved' ||
    value === 'changes_requested'
    ? value
    : 'not_required';
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) out[key] = val;
  }
  return out;
}

function maskWebhookDisplayUrl(rawUrl: string, provider: WebhookProvider): string {
  try {
    const u = new URL(rawUrl.trim());
    const parts = u.pathname.split('/').filter(Boolean);
    const tail = parts.length > 0 ? parts[parts.length - 1].slice(-4) : '****';
    return `${u.origin}/${provider === 'discord' ? 'api/webhooks/…' : 'services/…'}${tail}`.slice(
      0,
      256,
    );
  } catch {
    return `${provider === 'discord' ? 'Discord' : 'Slack'} webhook (saved)`.slice(0, 256);
  }
}

function memberDocKey(workspaceId: string, userId: string): string {
  return `${workspaceId}_${userId}`;
}

export function resolveScopeId(activeWorkspaceId: string | null): string {
  const user = requireCurrentUser();
  return activeWorkspaceId && activeWorkspaceId.trim() ? activeWorkspaceId.trim() : user.uid;
}

function docToPublishJob(id: string, data: Record<string, unknown>): PublishJobRecord {
  const status = cleanJobStatus(data['status']);
  const createdAt = tsToIso(data['createdAt'], new Date().toISOString());
  const updatedAt = tsToIso(data['updatedAt'], createdAt);
  const scheduledAt = typeof data['scheduledAt'] === 'string' ? data['scheduledAt'] : createdAt;
  const hashtags = Array.isArray(data['hashtags'])
    ? (data['hashtags'] as unknown[]).filter((h): h is string => typeof h === 'string')
    : [];

  return {
    id,
    userId: String(data['userId'] || ''),
    videoAssetId: String(data['videoAssetId'] || ''),
    videoFileName: String(data['videoFileName'] || 'video.mp4'),
    videoSizeBytes: typeof data['videoSizeBytes'] === 'number' ? data['videoSizeBytes'] : 0,
    videoDurationSeconds:
      typeof data['videoDurationSeconds'] === 'number' ? data['videoDurationSeconds'] : 0,
    platform: cleanPlatform(data['platform']),
    youtubeFormat:
      data['youtubeFormat'] === 'shorts' || data['youtubeFormat'] === 'video'
        ? (data['youtubeFormat'] as YouTubeFormat)
        : undefined,
    facebookFormat:
      data['facebookFormat'] === 'reels' || data['facebookFormat'] === 'video'
        ? (data['facebookFormat'] as FacebookFormat)
        : undefined,
    title: typeof data['title'] === 'string' ? data['title'] : undefined,
    caption: String(data['caption'] || ''),
    hashtags,
    scheduledAt,
    nextAttemptAt: typeof data['nextAttemptAt'] === 'string' ? data['nextAttemptAt'] : scheduledAt,
    status,
    platformPostId: typeof data['platformPostId'] === 'string' ? data['platformPostId'] : null,
    platformPostUrl: typeof data['platformPostUrl'] === 'string' ? data['platformPostUrl'] : null,
    errorMessage: typeof data['errorMessage'] === 'string' ? data['errorMessage'] : null,
    attemptCount: typeof data['attemptCount'] === 'number' ? data['attemptCount'] : 0,
    maxAttempts: 3,
    statusHistory: [
      {
        status,
        timestamp: updatedAt,
        message:
          status === 'pending_approval'
            ? 'Waiting for team review.'
            : status === 'changes_requested'
              ? String(data['reviewNote'] || 'Changes requested.')
              : status === 'queued'
                ? 'Scheduled in workspace queue.'
                : status === 'published'
                  ? 'Published.'
                  : status === 'failed'
                    ? String(data['errorMessage'] || 'Publish failed.')
                    : 'Uploading…',
      },
    ],
    workspaceId: typeof data['workspaceId'] === 'string' ? data['workspaceId'] : undefined,
    createdByUid: typeof data['createdByUid'] === 'string' ? data['createdByUid'] : undefined,
    createdByName: typeof data['createdByName'] === 'string' ? data['createdByName'] : undefined,
    createdByEmail: typeof data['createdByEmail'] === 'string' ? data['createdByEmail'] : undefined,
    approvalStatus: cleanApprovalStatus(data['approvalStatus']),
    reviewNote: typeof data['reviewNote'] === 'string' ? data['reviewNote'] : null,
    reviewedByUid: typeof data['reviewedByUid'] === 'string' ? data['reviewedByUid'] : null,
    reviewedByName: typeof data['reviewedByName'] === 'string' ? data['reviewedByName'] : null,
    reviewedAt: typeof data['reviewedAt'] === 'string' ? data['reviewedAt'] : null,
    createdAt,
    updatedAt,
  };
}

function docToWorkspaceInvite(id: string, data: Record<string, unknown>): WorkspaceInvite {
  const createdAt = tsToIso(data['createdAt'], new Date().toISOString());
  const statusVal = data['status'];
  const status: WorkspaceInvite['status'] =
    statusVal === 'pending' ||
    statusVal === 'accepted' ||
    statusVal === 'declined' ||
    statusVal === 'revoked'
      ? statusVal
      : 'pending';

  return {
    id,
    workspaceId: String(data['workspaceId'] || ''),
    workspaceName: String(data['workspaceName'] || 'Workspace'),
    email: String(data['email'] || ''),
    role: cleanRole(data['role']),
    invitedByUid: String(data['invitedByUid'] || ''),
    invitedByName: String(data['invitedByName'] || 'Team owner'),
    status,
    createdAt,
    updatedAt: tsToIso(data['updatedAt'], createdAt),
  };
}

function docToWorkspaceMember(data: Record<string, unknown>): WorkspaceMember {
  const joinedAt = tsToIso(data['joinedAt'], new Date().toISOString());
  return {
    workspaceId: String(data['workspaceId'] || ''),
    userId: String(data['userId'] || ''),
    email: String(data['email'] || ''),
    displayName: String(data['displayName'] || 'Member'),
    photoURL: typeof data['photoURL'] === 'string' ? data['photoURL'] : null,
    role: cleanRole(data['role']),
    joinedAt,
    updatedAt: tsToIso(data['updatedAt'], joinedAt),
  };
}

// --- Workspaces & Members ---

export async function fsEnsurePersonalWorkspace(): Promise<void> {
  const user = requireCurrentUser();
  if (!user.emailVerified || !user.email) return;

  const wsRef = doc(db, 'workspaces', user.uid);
  const memberRef = doc(db, 'workspaceMembers', memberDocKey(user.uid, user.uid));
  const [wsSnap, memberSnap] = await Promise.all([getDoc(wsRef), getDoc(memberRef)]);
  const labelBase = (user.displayName || '').trim() || user.email.split('@')[0] || 'Creator';

  if (!wsSnap.exists()) {
    await setDoc(wsRef, {
      name: `${labelBase}'s workspace`.slice(0, 80),
      ownerUserId: user.uid,
      isPersonal: true,
      requireApproval: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  if (!memberSnap.exists()) {
    await setDoc(
      memberRef,
      stripUndefined({
        workspaceId: user.uid,
        userId: user.uid,
        email: user.email.slice(0, 254),
        displayName: (user.displayName || user.email).slice(0, 120),
        photoURL: user.photoURL ? user.photoURL.slice(0, 512) : null,
        role: 'owner',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  }
}

export async function fsFetchWorkspaces(): Promise<{
  workspaces: WorkspaceSummary[];
  incomingInvites: WorkspaceInvite[];
}> {
  const user = requireCurrentUser();
  await fsEnsurePersonalWorkspace();

  const [ownedSnap, myMembersSnap, personalMembersSnap, inviteSnap] = await Promise.all([
    getDocs(query(collection(db, 'workspaces'), where('ownerUserId', '==', user.uid), limit(25))),
    getDocs(query(collection(db, 'workspaceMembers'), where('userId', '==', user.uid), limit(30))),
    getDocs(
      query(collection(db, 'workspaceMembers'), where('workspaceId', '==', user.uid), limit(50)),
    ),
    user.email && user.emailVerified
      ? getDocs(
          query(
            collection(db, 'workspaceInvites'),
            where('email', '==', user.email.trim().toLowerCase()),
            limit(25),
          ),
        )
      : Promise.resolve(null),
  ]);

  const wsMap = new Map<string, { data: Record<string, unknown>; role: WorkspaceRole }>();
  const myRoleByWs = new Map<string, WorkspaceRole>();
  for (const d of myMembersSnap.docs) {
    const data = d.data() as Record<string, unknown>;
    const wsId = String(data['workspaceId'] || '');
    if (wsId) myRoleByWs.set(wsId, cleanRole(data['role']));
  }

  for (const d of ownedSnap.docs) {
    wsMap.set(d.id, { data: d.data() as Record<string, unknown>, role: 'owner' });
  }

  const missingWsIds = Array.from(myRoleByWs.keys()).filter((id) => !wsMap.has(id));
  if (missingWsIds.length > 0) {
    const fetched = await Promise.all(
      missingWsIds.slice(0, 20).map(async (id) => {
        try {
          const snap = await getDoc(doc(db, 'workspaces', id));
          return snap.exists() ? { id: snap.id, data: snap.data() as Record<string, unknown> } : null;
        } catch {
          return null;
        }
      }),
    );
    for (const item of fetched) {
      if (item) {
        wsMap.set(item.id, { data: item.data, role: myRoleByWs.get(item.id) ?? 'reviewer' });
      }
    }
  }

  const nowIso = new Date().toISOString();
  const workspaces: WorkspaceSummary[] = [];

  for (const [id, entry] of wsMap.entries()) {
    const d = entry.data;
    const ownerUserId = String(d['ownerUserId'] || user.uid);
    const isPersonal = id === user.uid || Boolean(d['isPersonal'] && ownerUserId === user.uid);
    const memberCount = id === user.uid ? Math.max(1, personalMembersSnap.size) : 1;

    workspaces.push({
      id,
      name: String(d['name'] || (isPersonal ? 'Personal workspace' : 'Team workspace')),
      isPersonal,
      ownerUserId,
      role: ownerUserId === user.uid ? 'owner' : entry.role,
      requireApproval: Boolean(d['requireApproval']),
      memberCount,
      pendingApprovalsCount: 0,
      createdAt: tsToIso(d['createdAt'], nowIso),
      updatedAt: tsToIso(d['updatedAt'], nowIso),
    });
  }

  if (!workspaces.some((w) => w.id === user.uid)) {
    const labelBase = (user.displayName || '').trim() || (user.email?.split('@')[0] ?? 'Personal');
    workspaces.unshift({
      id: user.uid,
      name: `${labelBase}'s workspace`.slice(0, 80),
      isPersonal: true,
      ownerUserId: user.uid,
      role: 'owner',
      requireApproval: false,
      memberCount: Math.max(1, personalMembersSnap.size),
      pendingApprovalsCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  workspaces.sort((a, b) => (a.isPersonal ? -1 : b.isPersonal ? 1 : a.name.localeCompare(b.name)));

  const incomingInvites: WorkspaceInvite[] = inviteSnap
    ? inviteSnap.docs
        .map((d) => docToWorkspaceInvite(d.id, d.data() as Record<string, unknown>))
        .filter((inv) => inv.status === 'pending')
    : [];

  return { workspaces, incomingInvites };
}

export async function fsCreateWorkspace(input: {
  name: string;
  requireApproval?: boolean;
}): Promise<WorkspaceSummary> {
  const user = requireCurrentUser();
  if (!user.email) throw new Error('Account email is required to create a workspace.');
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Workspace name is required.');

  const wsId = makeId('ws');
  const wsRef = doc(db, 'workspaces', wsId);
  const memberRef = doc(db, 'workspaceMembers', memberDocKey(wsId, user.uid));

  await setDoc(wsRef, {
    name,
    ownerUserId: user.uid,
    isPersonal: false,
    requireApproval: Boolean(input.requireApproval),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(memberRef, {
    workspaceId: wsId,
    userId: user.uid,
    email: user.email.slice(0, 254),
    displayName: (user.displayName || user.email).slice(0, 120),
    photoURL: user.photoURL ? user.photoURL.slice(0, 512) : null,
    role: 'owner',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const nowIso = new Date().toISOString();
  return {
    id: wsId,
    name,
    isPersonal: false,
    ownerUserId: user.uid,
    role: 'owner',
    requireApproval: Boolean(input.requireApproval),
    memberCount: 1,
    pendingApprovalsCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function fsUpdateWorkspace(
  workspaceId: string,
  input: { name?: string; requireApproval?: boolean },
): Promise<WorkspaceSummary> {
  const wsRef = doc(db, 'workspaces', workspaceId);
  const snap = await getDoc(wsRef);
  if (!snap.exists()) {
    await fsEnsurePersonalWorkspace();
  }
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof input.name === 'string') {
    const trimmed = input.name.trim().slice(0, 80);
    if (!trimmed) throw new Error('Workspace name cannot be empty.');
    updates['name'] = trimmed;
  }
  if (typeof input.requireApproval === 'boolean') {
    updates['requireApproval'] = input.requireApproval;
  }
  await updateDoc(wsRef, updates);
  const updatedSnap = await getDoc(wsRef);
  const d = (updatedSnap.data() || {}) as Record<string, unknown>;
  const user = requireCurrentUser();
  const nowIso = new Date().toISOString();
  return {
    id: workspaceId,
    name: String(d['name'] || 'Workspace'),
    isPersonal: workspaceId === user.uid || Boolean(d['isPersonal']),
    ownerUserId: String(d['ownerUserId'] || user.uid),
    role: 'owner',
    requireApproval: Boolean(d['requireApproval']),
    memberCount: 1,
    pendingApprovalsCount: 0,
    createdAt: tsToIso(d['createdAt'], nowIso),
    updatedAt: tsToIso(d['updatedAt'], nowIso),
  };
}

export async function fsDeleteWorkspace(workspaceId: string): Promise<void> {
  const user = requireCurrentUser();
  if (workspaceId === user.uid) {
    throw new Error('You cannot delete your personal workspace.');
  }
  await deleteDoc(doc(db, 'workspaces', workspaceId));
}

export async function fsFetchWorkspaceMembers(workspaceId: string): Promise<{
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
}> {
  const user = requireCurrentUser();
  const [membersSnap, invitesSnap] = await Promise.all([
    getDocs(
      query(collection(db, 'workspaceMembers'), where('workspaceId', '==', workspaceId), limit(50)),
    ),
    getDocs(
      query(collection(db, 'workspaceInvites'), where('workspaceId', '==', workspaceId), limit(50)),
    ).catch(() => null),
  ]);

  const members = membersSnap.docs.map((d) =>
    docToWorkspaceMember(d.data() as Record<string, unknown>),
  );

  if (members.length === 0 && workspaceId === user.uid && user.email) {
    const nowIso = new Date().toISOString();
    members.push({
      workspaceId,
      userId: user.uid,
      email: user.email,
      displayName: user.displayName || user.email,
      photoURL: user.photoURL || null,
      role: 'owner',
      joinedAt: nowIso,
      updatedAt: nowIso,
    });
  }

  const invites = invitesSnap
    ? invitesSnap.docs
        .map((d) => docToWorkspaceInvite(d.id, d.data() as Record<string, unknown>))
        .filter((inv) => inv.status === 'pending')
    : [];

  return { members, invites };
}

export async function fsInviteWorkspaceMember(
  workspaceId: string,
  input: { email: string; role: WorkspaceRole },
): Promise<WorkspaceInvite> {
  const user = requireCurrentUser();
  const email = input.email.trim().toLowerCase().slice(0, 254);
  if (!email.includes('@')) throw new Error('Enter a valid email address.');

  let workspaceName = 'Workspace';
  const wsSnap = await getDoc(doc(db, 'workspaces', workspaceId));
  if (wsSnap.exists()) {
    workspaceName = String((wsSnap.data() as Record<string, unknown>)['name'] || 'Workspace').slice(
      0,
      80,
    );
  } else if (workspaceId === user.uid) {
    await fsEnsurePersonalWorkspace();
    const afterSnap = await getDoc(doc(db, 'workspaces', workspaceId));
    if (afterSnap.exists()) {
      workspaceName = String(
        (afterSnap.data() as Record<string, unknown>)['name'] || 'Personal workspace',
      ).slice(0, 80);
    }
  }

  const inviteId = makeId('inv');
  const invitedByName = (user.displayName || user.email || 'Owner').slice(0, 120);
  await setDoc(doc(db, 'workspaceInvites', inviteId), {
    workspaceId,
    workspaceName,
    email,
    role: input.role,
    invitedByUid: user.uid,
    invitedByName,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const nowIso = new Date().toISOString();
  return {
    id: inviteId,
    workspaceId,
    workspaceName,
    email,
    role: input.role,
    invitedByUid: user.uid,
    invitedByName,
    status: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function fsRevokeWorkspaceInvite(inviteId: string): Promise<void> {
  await updateDoc(doc(db, 'workspaceInvites', inviteId), {
    status: 'revoked',
    updatedAt: serverTimestamp(),
  });
}

export async function fsAcceptWorkspaceInvite(inviteId: string): Promise<string> {
  const user = requireCurrentUser();
  if (!user.email) throw new Error('Signed-in account is missing an email address.');
  const invRef = doc(db, 'workspaceInvites', inviteId);
  const invSnap = await getDoc(invRef);
  if (!invSnap.exists()) throw new Error('Invitation not found.');
  const inv = docToWorkspaceInvite(invSnap.id, invSnap.data() as Record<string, unknown>);
  if (inv.status !== 'pending') throw new Error('This invitation is no longer pending.');

  const batch = writeBatch(db);
  const memberRef = doc(db, 'workspaceMembers', memberDocKey(inv.workspaceId, user.uid));
  batch.set(memberRef, {
    workspaceId: inv.workspaceId,
    userId: user.uid,
    email: user.email.trim().toLowerCase().slice(0, 254),
    displayName: (user.displayName || user.email).slice(0, 120),
    photoURL: user.photoURL ? user.photoURL.slice(0, 512) : null,
    role: inv.role,
    inviteId,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(invRef, {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
  return inv.workspaceId;
}

export async function fsDeclineWorkspaceInvite(inviteId: string): Promise<void> {
  await updateDoc(doc(db, 'workspaceInvites', inviteId), {
    status: 'declined',
    updatedAt: serverTimestamp(),
  });
}

export async function fsUpdateWorkspaceMemberRole(
  workspaceId: string,
  memberUid: string,
  role: WorkspaceRole,
): Promise<WorkspaceMember> {
  const ref = doc(db, 'workspaceMembers', memberDocKey(workspaceId, memberUid));
  await updateDoc(ref, {
    role,
    updatedAt: serverTimestamp(),
  });
  const snap = await getDoc(ref);
  return docToWorkspaceMember((snap.data() || {}) as Record<string, unknown>);
}

export async function fsRemoveWorkspaceMember(
  workspaceId: string,
  memberUid: string,
): Promise<void> {
  await deleteDoc(doc(db, 'workspaceMembers', memberDocKey(workspaceId, memberUid)));
}

// --- Plans & Billing (preview mode on Starter Tier) ---

export async function fsFetchWorkspacePlan(activeWorkspaceId: string | null): Promise<WorkspacePlanState> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const monthStartMs = monthStart.getTime();

  const [wsSnap, jobsSnap, membersSnap, hooksSnap] = await Promise.all([
    getDoc(doc(db, 'workspaces', scopeId)).catch(() => null),
    getDocs(query(collection(db, 'publishJobs'), where('userId', '==', scopeId), limit(300))).catch(
      () => null,
    ),
    getDocs(
      query(collection(db, 'workspaceMembers'), where('workspaceId', '==', scopeId), limit(50)),
    ).catch(() => null),
    getDocs(query(collection(db, 'webhooks'), where('userId', '==', scopeId), limit(30))).catch(
      () => null,
    ),
  ]);

  const wsData = wsSnap?.exists() ? (wsSnap.data() as Record<string, unknown>) : {};
  const plan: PlanTier = wsData['plan'] === 'pro' ? 'pro' : 'free';
  const billingCycle: BillingCycle = wsData['billingCycle'] === 'annual' ? 'annual' : 'monthly';
  const updatedAt = wsData['planUpdatedAt'] ? tsToIso(wsData['planUpdatedAt'], '') || null : null;

  const postsThisMonth = jobsSnap
    ? jobsSnap.docs.filter((d) => {
        const ms = Date.parse(tsToIso(d.data()['createdAt'], ''));
        return Number.isFinite(ms) && ms >= monthStartMs;
      }).length
    : 0;

  return {
    plan,
    billingCycle,
    status: 'preview',
    isPreviewMode: true,
    updatedAt,
    usage: {
      connectedAccounts: 0,
      postsThisMonth,
      members: Math.max(1, membersSnap?.size ?? 1),
      webhooks: hooksSnap?.size ?? 0,
    },
  };
}

export async function fsUpdateWorkspacePlan(
  activeWorkspaceId: string | null,
  input: { plan: PlanTier; billingCycle: BillingCycle },
): Promise<WorkspacePlanState> {
  const user = requireCurrentUser();
  const scopeId = resolveScopeId(activeWorkspaceId);
  const wsRef = doc(db, 'workspaces', scopeId);
  const snap = await getDoc(wsRef);
  if (!snap.exists() && scopeId === user.uid) {
    await fsEnsurePersonalWorkspace();
  }

  await updateDoc(wsRef, {
    plan: input.plan,
    billingCycle: input.billingCycle,
    planStatus: 'preview',
    planUpdatedAt: serverTimestamp(),
    planUpdatedByUid: user.uid,
    updatedAt: serverTimestamp(),
  });

  return fsFetchWorkspacePlan(activeWorkspaceId);
}

// --- Video Assets ---

export async function fsCreateVideoAsset(
  activeWorkspaceId: string | null,
  file: {
    name: string;
    type: string;
    size: number;
    durationSeconds?: number;
    width?: number;
    height?: number;
  },
): Promise<VideoAssetRecord> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const id = makeId('vid');
  const mimeType: VideoAssetRecord['mimeType'] =
    file.type === 'video/quicktime' || file.type === 'video/webm' ? file.type : 'video/mp4';
  const fileName = (file.name.trim() || 'video.mp4').slice(0, 255);
  const sizeBytes = Math.max(0, Math.min(2147483648, Math.round(file.size)));
  const durationSeconds =
    Number.isFinite(file.durationSeconds) && (file.durationSeconds ?? 0) >= 0
      ? Math.min(86400, Number(file.durationSeconds))
      : 0;
  const width =
    Number.isFinite(file.width) && (file.width ?? 0) > 0
      ? Math.min(16384, Math.round(Number(file.width)))
      : 0;
  const height =
    Number.isFinite(file.height) && (file.height ?? 0) > 0
      ? Math.min(16384, Math.round(Number(file.height)))
      : 0;

  await setDoc(doc(db, 'videoAssets', id), {
    userId: scopeId,
    fileName,
    mimeType,
    sizeBytes,
    durationSeconds,
    width,
    height,
    fileDeleted: false,
    watermarkApplied: false,
    uploadedAt: serverTimestamp(),
  });

  return {
    id,
    userId: scopeId,
    fileName,
    mimeType,
    sizeBytes,
    durationSeconds,
    width,
    height,
    fileDeleted: false,
    watermarkApplied: false,
    uploadedAt: new Date().toISOString(),
  };
}

export async function fsFetchVideos(activeWorkspaceId: string | null): Promise<VideoAssetRecord[]> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const snap = await getDocs(
    query(collection(db, 'videoAssets'), where('userId', '==', scopeId), limit(60)),
  );
  return snap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      if (data['fileDeleted'] === true) return null;
      const mime: VideoAssetRecord['mimeType'] =
        data['mimeType'] === 'video/quicktime' || data['mimeType'] === 'video/webm'
          ? data['mimeType']
          : 'video/mp4';
      return {
        id: d.id,
        userId: String(data['userId'] || scopeId),
        fileName: String(data['fileName'] || 'video.mp4'),
        mimeType: mime,
        sizeBytes: typeof data['sizeBytes'] === 'number' ? data['sizeBytes'] : 0,
        durationSeconds: typeof data['durationSeconds'] === 'number' ? data['durationSeconds'] : 0,
        width: typeof data['width'] === 'number' ? data['width'] : 0,
        height: typeof data['height'] === 'number' ? data['height'] : 0,
        fileDeleted: false,
        watermarkApplied: Boolean(data['watermarkApplied']),
        sourceAssetId:
          typeof data['sourceAssetId'] === 'string' ? data['sourceAssetId'] : undefined,
        uploadedAt: tsToIso(data['uploadedAt'], ''),
      } as VideoAssetRecord;
    })
    .filter((v): v is VideoAssetRecord => v !== null)
    .sort((a, b) => (Date.parse(b.uploadedAt) || 0) - (Date.parse(a.uploadedAt) || 0));
}

// --- Publish Jobs ---

export async function fsFetchJobs(activeWorkspaceId: string | null): Promise<PublishJobRecord[]> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const snap = await getDocs(
    query(collection(db, 'publishJobs'), where('userId', '==', scopeId), limit(250)),
  );
  return snap.docs
    .map((d) => docToPublishJob(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => (Date.parse(b.scheduledAt) || 0) - (Date.parse(a.scheduledAt) || 0));
}

export async function fsFetchJob(jobId: string): Promise<PublishJobRecord> {
  const snap = await getDoc(doc(db, 'publishJobs', jobId));
  if (!snap.exists()) throw new Error('Publish job not found.');
  return docToPublishJob(snap.id, snap.data() as Record<string, unknown>);
}

export async function fsCreatePublishJobs(
  activeWorkspaceId: string | null,
  input: {
    videoAssetId: string;
    submitForApproval?: boolean;
    jobs: Array<{
      platform: Platform;
      youtubeFormat?: YouTubeFormat;
      facebookFormat?: FacebookFormat;
      title?: string;
      caption: string;
      hashtags: string[];
      scheduledAt?: string;
    }>;
  },
): Promise<PublishJobRecord[]> {
  const user = requireCurrentUser();
  const scopeId = resolveScopeId(activeWorkspaceId);

  let videoFileName = 'video.mp4';
  try {
    const assetSnap = await getDoc(doc(db, 'videoAssets', input.videoAssetId));
    if (assetSnap.exists()) {
      videoFileName = String(
        (assetSnap.data() as Record<string, unknown>)['fileName'] || 'video.mp4',
      ).slice(0, 255);
    }
  } catch {
    // keep default
  }

  const needsApproval = Boolean(input.submitForApproval);
  const status: JobStatus = needsApproval ? 'pending_approval' : 'queued';
  const approvalStatus: ApprovalStatus = needsApproval ? 'pending' : 'not_required';
  const batch = writeBatch(db);
  const nowIso = new Date().toISOString();
  const created: PublishJobRecord[] = [];

  for (const item of input.jobs.slice(0, 50)) {
    const jobId = makeId('job');
    const scheduledAt = item.scheduledAt || nowIso;
    const payload = stripUndefined({
      userId: scopeId,
      workspaceId: scopeId,
      videoAssetId: input.videoAssetId,
      videoFileName,
      platform: item.platform,
      youtubeFormat: item.platform === 'youtube' ? item.youtubeFormat || 'shorts' : undefined,
      facebookFormat: item.platform === 'facebook' ? item.facebookFormat || 'reels' : undefined,
      title: item.title ? item.title.trim().slice(0, 120) : undefined,
      caption: item.caption.trim().slice(0, 2200),
      hashtags: item.hashtags.slice(0, 30).map((h) => String(h).slice(0, 64)),
      scheduledAt,
      nextAttemptAt: scheduledAt,
      status,
      approvalStatus,
      createdByUid: user.uid,
      createdByName: (user.displayName || user.email || 'Creator').slice(0, 120),
      createdByEmail: user.email ? user.email.slice(0, 254) : undefined,
      attemptCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'publishJobs', jobId), payload);
    created.push(
      docToPublishJob(jobId, {
        ...payload,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    );
  }

  await batch.commit();
  return created;
}

export async function fsBulkCreatePublishJobs(
  activeWorkspaceId: string | null,
  jobs: Array<{
    videoAssetId: string;
    platform: Platform;
    youtubeFormat?: YouTubeFormat;
    facebookFormat?: FacebookFormat;
    title?: string;
    caption: string;
    hashtags: string[];
    scheduledAt: string;
  }>,
): Promise<{ jobs: PublishJobRecord[]; createdCount: number }> {
  const user = requireCurrentUser();
  const scopeId = resolveScopeId(activeWorkspaceId);
  const nowIso = new Date().toISOString();
  const created: PublishJobRecord[] = [];
  const fileNameCache = new Map<string, string>();

  const uniqueAssetIds = Array.from(new Set(jobs.map((j) => j.videoAssetId)));
  await Promise.all(
    uniqueAssetIds.slice(0, 40).map(async (assetId) => {
      try {
        const snap = await getDoc(doc(db, 'videoAssets', assetId));
        if (snap.exists()) {
          fileNameCache.set(
            assetId,
            String((snap.data() as Record<string, unknown>)['fileName'] || 'video.mp4').slice(
              0,
              255,
            ),
          );
        }
      } catch {
        fileNameCache.set(assetId, 'video.mp4');
      }
    }),
  );

  const batch = writeBatch(db);
  for (const item of jobs.slice(0, 100)) {
    const jobId = makeId('job');
    const payload = stripUndefined({
      userId: scopeId,
      workspaceId: scopeId,
      videoAssetId: item.videoAssetId,
      videoFileName: fileNameCache.get(item.videoAssetId) || 'video.mp4',
      platform: item.platform,
      youtubeFormat: item.platform === 'youtube' ? item.youtubeFormat || 'shorts' : undefined,
      facebookFormat: item.platform === 'facebook' ? item.facebookFormat || 'reels' : undefined,
      title: item.title ? item.title.trim().slice(0, 120) : undefined,
      caption: item.caption.trim().slice(0, 2200),
      hashtags: item.hashtags.slice(0, 30).map((h) => String(h).slice(0, 64)),
      scheduledAt: item.scheduledAt,
      nextAttemptAt: item.scheduledAt,
      status: 'queued',
      approvalStatus: 'not_required',
      createdByUid: user.uid,
      createdByName: (user.displayName || user.email || 'Creator').slice(0, 120),
      createdByEmail: user.email ? user.email.slice(0, 254) : undefined,
      attemptCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'publishJobs', jobId), payload);
    created.push(docToPublishJob(jobId, { ...payload, createdAt: nowIso, updatedAt: nowIso }));
  }

  await batch.commit();
  return { jobs: created, createdCount: created.length };
}

export async function fsRetryJob(jobId: string): Promise<PublishJobRecord> {
  const ref = doc(db, 'publishJobs', jobId);
  await updateDoc(ref, {
    status: 'queued',
    errorMessage: null,
    nextAttemptAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
  return fsFetchJob(jobId);
}

export async function fsRescheduleJob(
  jobId: string,
  scheduledAt: string,
): Promise<PublishJobRecord> {
  const ref = doc(db, 'publishJobs', jobId);
  await updateDoc(ref, {
    scheduledAt,
    nextAttemptAt: scheduledAt,
    updatedAt: serverTimestamp(),
  });
  return fsFetchJob(jobId);
}

export async function fsDeleteJob(jobId: string): Promise<void> {
  await deleteDoc(doc(db, 'publishJobs', jobId));
}

export async function fsApproveJob(
  jobId: string,
  input?: { note?: string; scheduledAt?: string },
): Promise<PublishJobRecord> {
  const user = requireCurrentUser();
  const ref = doc(db, 'publishJobs', jobId);
  const updates: Record<string, unknown> = {
    status: 'queued',
    approvalStatus: 'approved',
    reviewNote: input?.note ? input.note.trim().slice(0, 1000) : null,
    reviewedByUid: user.uid,
    reviewedByName: (user.displayName || user.email || 'Reviewer').slice(0, 120),
    reviewedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };
  if (input?.scheduledAt) {
    updates['nextAttemptAt'] = input.scheduledAt;
  }
  await updateDoc(ref, updates);
  return fsFetchJob(jobId);
}

export async function fsRequestJobChanges(
  jobId: string,
  note: string,
): Promise<PublishJobRecord> {
  const user = requireCurrentUser();
  const ref = doc(db, 'publishJobs', jobId);
  await updateDoc(ref, {
    status: 'changes_requested',
    approvalStatus: 'changes_requested',
    reviewNote: note.trim().slice(0, 1000),
    reviewedByUid: user.uid,
    reviewedByName: (user.displayName || user.email || 'Reviewer').slice(0, 120),
    reviewedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
  return fsFetchJob(jobId);
}

export async function fsSubmitJobForApproval(jobId: string): Promise<PublishJobRecord> {
  const ref = doc(db, 'publishJobs', jobId);
  await updateDoc(ref, {
    status: 'pending_approval',
    approvalStatus: 'pending',
    updatedAt: serverTimestamp(),
  });
  return fsFetchJob(jobId);
}

export async function fsUpdateJobContent(
  jobId: string,
  input: {
    title?: string;
    caption: string;
    hashtags: string[];
    youtubeFormat?: YouTubeFormat;
    facebookFormat?: FacebookFormat;
  },
): Promise<PublishJobRecord> {
  const ref = doc(db, 'publishJobs', jobId);
  const updates = stripUndefined({
    title: input.title !== undefined ? input.title.trim().slice(0, 120) : undefined,
    caption: input.caption.trim().slice(0, 2200),
    hashtags: input.hashtags.slice(0, 30).map((h) => String(h).slice(0, 64)),
    youtubeFormat: input.youtubeFormat,
    facebookFormat: input.facebookFormat,
    updatedAt: serverTimestamp(),
  });
  await updateDoc(ref, updates);
  return fsFetchJob(jobId);
}

// --- Caption Presets ---

export async function fsFetchPresets(
  activeWorkspaceId: string | null,
): Promise<CaptionPresetRecord[]> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const snap = await getDocs(
    query(collection(db, 'captionPresets'), where('userId', '==', scopeId), limit(50)),
  );
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    const createdAt = tsToIso(data['createdAt'], new Date().toISOString());
    return {
      id: d.id,
      userId: String(data['userId'] || scopeId),
      name: String(data['name'] || 'Preset'),
      description: String(data['description'] || ''),
      platforms: Array.isArray(data['platforms'])
        ? (data['platforms'] as unknown[]).map(cleanPlatform)
        : [],
      hashtags: String(data['hashtags'] || ''),
      caption: String(data['caption'] || ''),
      createdAt,
      updatedAt: tsToIso(data['updatedAt'], createdAt),
    };
  });
}

export async function fsCreatePreset(
  activeWorkspaceId: string | null,
  input: {
    name: string;
    description: string;
    platforms: Platform[];
    caption: string;
    hashtags: string;
  },
): Promise<CaptionPresetRecord> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const id = makeId('pre');
  const payload = {
    userId: scopeId,
    name: input.name.trim().slice(0, 60),
    description: input.description.trim().slice(0, 200),
    platforms: input.platforms.slice(0, 9),
    caption: input.caption.trim().slice(0, 2200),
    hashtags: input.hashtags.trim().slice(0, 500),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'captionPresets', id), payload);
  const nowIso = new Date().toISOString();
  return {
    id,
    userId: scopeId,
    name: payload.name,
    description: payload.description,
    platforms: payload.platforms,
    caption: payload.caption,
    hashtags: payload.hashtags,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function fsDeletePreset(presetId: string): Promise<void> {
  await deleteDoc(doc(db, 'captionPresets', presetId));
}

// --- Webhooks (owner/admin only, no raw secrets stored client-side) ---

export async function fsFetchWebhooks(
  activeWorkspaceId: string | null,
): Promise<WebhookSummary[]> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const snap = await getDocs(
    query(collection(db, 'webhooks'), where('userId', '==', scopeId), limit(30)),
  );
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    const createdAt = tsToIso(data['createdAt'], new Date().toISOString());
    const events = Array.isArray(data['events'])
      ? (data['events'] as unknown[]).filter(
          (e): e is WebhookEvent => e === 'queued' || e === 'published' || e === 'failed',
        )
      : [];
    return {
      id: d.id,
      provider: data['provider'] === 'slack' ? 'slack' : 'discord',
      name: String(data['name'] || 'Webhook'),
      maskedUrl: String(data['maskedUrl'] || ''),
      events,
      enabled: Boolean(data['enabled']),
      lastStatus:
        data['lastStatus'] === 'ok' || data['lastStatus'] === 'error'
          ? (data['lastStatus'] as 'ok' | 'error')
          : null,
      lastError: typeof data['lastError'] === 'string' ? data['lastError'] : null,
      lastTriggeredAt:
        typeof data['lastTriggeredAt'] === 'string' ? data['lastTriggeredAt'] : null,
      createdAt,
      updatedAt: tsToIso(data['updatedAt'], createdAt),
    };
  });
}

export async function fsCreateWebhook(
  activeWorkspaceId: string | null,
  input: {
    provider: WebhookProvider;
    name: string;
    url: string;
    events: WebhookEvent[];
    enabled?: boolean;
  },
): Promise<WebhookSummary> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const id = makeId('wh');
  const maskedUrl = maskWebhookDisplayUrl(input.url, input.provider);
  const name = input.name.trim().slice(0, 60);
  const events = input.events.slice(0, 3);
  const enabled = input.enabled ?? true;
  await setDoc(doc(db, 'webhooks', id), {
    userId: scopeId,
    provider: input.provider,
    name,
    maskedUrl,
    events,
    enabled,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const nowIso = new Date().toISOString();
  return {
    id,
    provider: input.provider,
    name,
    maskedUrl,
    events,
    enabled,
    lastStatus: null,
    lastError: null,
    lastTriggeredAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function fsUpdateWebhook(
  webhookId: string,
  input: { name?: string; events?: WebhookEvent[]; enabled?: boolean },
): Promise<WebhookSummary> {
  const ref = doc(db, 'webhooks', webhookId);
  const updates = stripUndefined({
    name: input.name !== undefined ? input.name.trim().slice(0, 60) : undefined,
    events: input.events !== undefined ? input.events.slice(0, 3) : undefined,
    enabled: input.enabled,
    updatedAt: serverTimestamp(),
  });
  await updateDoc(ref, updates);
  const snap = await getDoc(ref);
  const data = (snap.data() || {}) as Record<string, unknown>;
  const createdAt = tsToIso(data['createdAt'], new Date().toISOString());
  return {
    id: snap.id,
    provider: data['provider'] === 'slack' ? 'slack' : 'discord',
    name: String(data['name'] || 'Webhook'),
    maskedUrl: String(data['maskedUrl'] || ''),
    events: Array.isArray(data['events']) ? (data['events'] as WebhookEvent[]) : [],
    enabled: Boolean(data['enabled']),
    lastStatus:
      data['lastStatus'] === 'ok' || data['lastStatus'] === 'error'
        ? (data['lastStatus'] as 'ok' | 'error')
        : null,
    lastError: typeof data['lastError'] === 'string' ? data['lastError'] : null,
    lastTriggeredAt: typeof data['lastTriggeredAt'] === 'string' ? data['lastTriggeredAt'] : null,
    createdAt,
    updatedAt: tsToIso(data['updatedAt'], createdAt),
  };
}

export async function fsDeleteWebhook(webhookId: string): Promise<void> {
  await deleteDoc(doc(db, 'webhooks', webhookId));
}

// --- Brand Watermarks ---

export async function fsFetchBrandWatermark(
  activeWorkspaceId: string | null,
): Promise<BrandWatermarkRecord | null> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const snap = await getDoc(doc(db, 'brandWatermarks', scopeId));
  if (!snap.exists()) return null;
  const d = snap.data() as Record<string, unknown>;
  const logoMime =
    d['logoMimeType'] === 'image/png' ||
    d['logoMimeType'] === 'image/jpeg' ||
    d['logoMimeType'] === 'image/webp'
      ? d['logoMimeType']
      : null;
  const logoBase64 = typeof d['logoBase64'] === 'string' ? d['logoBase64'] : null;

  return {
    enabled: Boolean(d['enabled']),
    position:
      d['position'] === 'top-left' ||
      d['position'] === 'top-right' ||
      d['position'] === 'bottom-left' ||
      d['position'] === 'bottom-right' ||
      d['position'] === 'center'
        ? d['position']
        : 'bottom-right',
    scalePercent: typeof d['scalePercent'] === 'number' ? d['scalePercent'] : 18,
    opacityPercent: typeof d['opacityPercent'] === 'number' ? d['opacityPercent'] : 80,
    marginPercent: typeof d['marginPercent'] === 'number' ? d['marginPercent'] : 4,
    hasLogo: Boolean(logoBase64 && logoMime),
    logoFileName: typeof d['logoFileName'] === 'string' ? d['logoFileName'] : null,
    logoMimeType: logoMime,
    logoDataUrl: logoBase64 && logoMime ? `data:${logoMime};base64,${logoBase64}` : null,
    updatedAt: tsToIso(d['updatedAt'], new Date().toISOString()),
  };
}

export async function fsSaveBrandWatermark(
  activeWorkspaceId: string | null,
  input: WatermarkConfig & {
    logoBase64?: string | null;
    logoMimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | null;
    logoFileName?: string | null;
    clearLogo?: boolean;
  },
): Promise<BrandWatermarkRecord> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  const ref = doc(db, 'brandWatermarks', scopeId);
  const existingSnap = await getDoc(ref);
  const existingData = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : {};

  const logoBase64 = input.clearLogo
    ? null
    : input.logoBase64 !== undefined
      ? input.logoBase64
      : typeof existingData['logoBase64'] === 'string'
        ? existingData['logoBase64']
        : null;
  const logoMimeType = input.clearLogo
    ? null
    : input.logoMimeType !== undefined
      ? input.logoMimeType
      : existingData['logoMimeType'] === 'image/png' ||
          existingData['logoMimeType'] === 'image/jpeg' ||
          existingData['logoMimeType'] === 'image/webp'
        ? existingData['logoMimeType']
        : null;
  const logoFileName = input.clearLogo
    ? null
    : input.logoFileName !== undefined
      ? input.logoFileName
      : typeof existingData['logoFileName'] === 'string'
        ? existingData['logoFileName']
        : null;

  const payload = {
    userId: scopeId,
    enabled: Boolean(input.enabled),
    position: input.position,
    scalePercent: Math.max(5, Math.min(60, Math.round(input.scalePercent))),
    opacityPercent: Math.max(10, Math.min(100, Math.round(input.opacityPercent))),
    marginPercent: Math.max(0, Math.min(30, Math.round(input.marginPercent))),
    logoFileName: logoFileName ? logoFileName.slice(0, 255) : null,
    logoMimeType,
    logoBase64: logoBase64 ? logoBase64.slice(0, 600000) : null,
    updatedAt: serverTimestamp(),
  };

  if (existingSnap.exists()) {
    await updateDoc(ref, {
      enabled: payload.enabled,
      position: payload.position,
      scalePercent: payload.scalePercent,
      opacityPercent: payload.opacityPercent,
      marginPercent: payload.marginPercent,
      logoFileName: payload.logoFileName,
      logoMimeType: payload.logoMimeType,
      logoBase64: payload.logoBase64,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(ref, payload);
  }

  return (await fsFetchBrandWatermark(activeWorkspaceId))!;
}

export async function fsDeleteBrandWatermark(activeWorkspaceId: string | null): Promise<void> {
  const scopeId = resolveScopeId(activeWorkspaceId);
  await deleteDoc(doc(db, 'brandWatermarks', scopeId));
}

// --- Client Analytics computed from real Firestore publishJobs ---

export async function fsFetchAnalytics(
  activeWorkspaceId: string | null,
  days = 30,
): Promise<AnalyticsResponse> {
  const jobs = await fsFetchJobs(activeWorkspaceId);
  const now = new Date();
  const safeDays = Math.max(7, Math.min(90, days));
  const dailySeries: AnalyticsDailyPoint[] = [];
  const byDate = new Map<string, AnalyticsDailyPoint>();

  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(now.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    const point: AnalyticsDailyPoint = {
      date: key,
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      posts: 0,
      engagementRate: 0,
    };
    dailySeries.push(point);
    byDate.set(key, point);
  }

  const published = jobs.filter((j) => j.status === 'published');
  const platformCounts = new Map<Platform, number>();
  for (const job of published) {
    platformCounts.set(job.platform, (platformCounts.get(job.platform) ?? 0) + 1);
    const dateKey = (job.scheduledAt || job.createdAt).slice(0, 10);
    const bucket = byDate.get(dateKey);
    if (bucket) bucket.posts += 1;
  }

  const platforms: AnalyticsPlatformSummary[] = ALL_PLATFORMS.map((platform) => {
    const count = platformCounts.get(platform) ?? 0;
    return {
      platform,
      connected: false,
      postsCount: count,
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      engagementRate: 0,
      status: count > 0 ? 'no_posts' : 'unsupported',
      note: 'Connect platform OAuth (requires upgraded project IAM) to pull live views and engagement.',
    };
  });

  return {
    days: safeDays,
    generatedAt: now.toISOString(),
    totals: {
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      engagementRate: 0,
      publishedPosts: published.length,
      connectedPlatforms: 0,
      metricsPlatforms: 0,
    },
    dailySeries,
    platforms,
    posts: [],
  };
}
