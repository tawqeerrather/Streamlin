import crypto from 'node:crypto';
import type { Request } from 'express';
import { adminDb } from './firebaseAdmin.ts';
import {
  hasWorkspacePermission,
  type WorkspaceInvite,
  type WorkspaceMember,
  type WorkspacePermission,
  type WorkspaceRole,
  type WorkspaceSummary,
} from '../src/types.ts';

export interface WorkspaceContext {
  scopeId: string; // Equals userId for personal workspace, or workspaceId for team workspace
  workspaceId: string;
  name: string;
  isPersonal: boolean;
  ownerUserId: string;
  role: WorkspaceRole;
  requireApproval: boolean;
}

export class WorkspaceHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const WORKSPACE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function generateWorkspaceId(): string {
  return `ws_${crypto.randomBytes(8).toString('hex')}`;
}

export function memberDocId(workspaceId: string, userId: string): string {
  return `${workspaceId}_${userId}`;
}

export function isValidWorkspaceRole(value: unknown): value is WorkspaceRole {
  return value === 'owner' || value === 'admin' || value === 'editor' || value === 'reviewer';
}

export function isValidInvitableRole(value: unknown): value is WorkspaceRole {
  return value === 'owner' || value === 'admin' || value === 'editor' || value === 'reviewer';
}

export function getWorkspaceIdFromRequest(req: Request): string | null {
  const headerVal = req.headers['x-workspace-id'];
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!WORKSPACE_ID_REGEX.test(trimmed)) {
    throw new WorkspaceHttpError(400, 'Invalid workspace ID header.');
  }
  return trimmed;
}

export async function ensurePersonalWorkspaceRecord(user: {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
}): Promise<Record<string, unknown>> {
  if (!adminDb) {
    throw new WorkspaceHttpError(503, 'Firestore Admin SDK is not initialized.');
  }
  const wsRef = adminDb.collection('workspaces').doc(user.uid);
  const memberRef = adminDb.collection('workspaceMembers').doc(memberDocId(user.uid, user.uid));
  const [wsSnap, memberSnap] = await Promise.all([wsRef.get(), memberRef.get()]);
  const nowIso = new Date().toISOString();

  const labelBase = (user.name || '').trim() || (user.email ? user.email.split('@')[0] : '');
  const defaultName = labelBase ? `${labelBase}'s workspace` : 'Personal workspace';

  let wsData: Record<string, unknown>;
  if (!wsSnap.exists) {
    wsData = {
      name: defaultName.slice(0, 80),
      ownerUserId: user.uid,
      isPersonal: true,
      requireApproval: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await wsRef.set(wsData);
  } else {
    wsData = wsSnap.data() as Record<string, unknown>;
  }

  if (!memberSnap.exists) {
    await memberRef.set({
      workspaceId: user.uid,
      userId: user.uid,
      email: user.email || '',
      displayName: user.name || user.email || 'Owner',
      photoURL: user.picture || null,
      role: 'owner',
      joinedAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return wsData;
}

export async function resolveWorkspaceContextById(
  workspaceId: string | null | undefined,
  user: { uid: string; email?: string; name?: string },
): Promise<WorkspaceContext> {
  if (!workspaceId || workspaceId === user.uid) {
    if (adminDb) {
      try {
        const wsSnap = await adminDb.collection('workspaces').doc(user.uid).get();
        if (wsSnap.exists) {
          const wsData = wsSnap.data() as Record<string, unknown>;
          return {
            scopeId: user.uid,
            workspaceId: user.uid,
            name: String(wsData['name'] || 'Personal workspace'),
            isPersonal: true,
            ownerUserId: user.uid,
            role: 'owner',
            requireApproval: Boolean(wsData['requireApproval']),
          };
        }
      } catch {
        // Fall through to default personal context when DB read is unavailable
      }
    }
    return {
      scopeId: user.uid,
      workspaceId: user.uid,
      name: 'Personal workspace',
      isPersonal: true,
      ownerUserId: user.uid,
      role: 'owner',
      requireApproval: false,
    };
  }

  if (!WORKSPACE_ID_REGEX.test(workspaceId)) {
    throw new WorkspaceHttpError(400, 'Invalid workspace ID.');
  }
  if (!adminDb) {
    throw new WorkspaceHttpError(503, 'Firestore Admin SDK is not initialized.');
  }

  const [wsSnap, memberSnap] = await Promise.all([
    adminDb.collection('workspaces').doc(workspaceId).get(),
    adminDb.collection('workspaceMembers').doc(memberDocId(workspaceId, user.uid)).get(),
  ]);

  if (!wsSnap.exists) {
    throw new WorkspaceHttpError(404, 'Workspace not found.');
  }
  if (!memberSnap.exists) {
    throw new WorkspaceHttpError(403, 'You are not a member of this workspace.');
  }

  const wsData = wsSnap.data() as Record<string, unknown>;
  const memberData = memberSnap.data() as Record<string, unknown>;
  const role: WorkspaceRole = isValidWorkspaceRole(memberData['role'])
    ? memberData['role']
    : 'reviewer';
  const ownerUserId = String(wsData['ownerUserId'] || '');

  return {
    scopeId: workspaceId,
    workspaceId,
    name: String(wsData['name'] || 'Team workspace'),
    isPersonal: Boolean(wsData['isPersonal']) && ownerUserId === user.uid,
    ownerUserId,
    role,
    requireApproval: Boolean(wsData['requireApproval']),
  };
}

export async function resolveWorkspaceContext(
  req: Request,
  user: { uid: string; email?: string; name?: string },
): Promise<WorkspaceContext> {
  const requestedId = getWorkspaceIdFromRequest(req);
  return resolveWorkspaceContextById(requestedId, user);
}

export function assertWorkspacePermission(
  ctx: WorkspaceContext,
  permission: WorkspacePermission,
  customMessage?: string,
): void {
  if (hasWorkspacePermission(ctx.role, permission)) return;
  const labels: Record<WorkspacePermission, string> = {
    manage_workspace: 'Only workspace owners can manage workspace settings.',
    manage_members: 'Only workspace owners and admins can manage team members.',
    manage_connections: 'Only workspace owners and admins can manage connected social accounts.',
    manage_webhooks: 'Only workspace owners and admins can manage webhooks.',
    manage_presets: 'Reviewers cannot create or delete caption presets.',
    create_jobs: 'Reviewers have read-only access to uploads and cannot schedule posts.',
    approve_jobs: 'Only reviewers, admins, or owners can approve or request changes on posts.',
    delete_jobs: 'Only workspace owners and admins can delete publish jobs.',
    retry_jobs: 'Only workspace owners and admins can retry failed jobs.',
    reschedule_jobs: 'Reviewers cannot reschedule jobs.',
  };
  throw new WorkspaceHttpError(403, customMessage || labels[permission]);
}

export function toWorkspaceMember(raw: Record<string, unknown>): WorkspaceMember {
  return {
    workspaceId: String(raw['workspaceId'] || ''),
    userId: String(raw['userId'] || ''),
    email: String(raw['email'] || ''),
    displayName: String(raw['displayName'] || raw['email'] || 'Team member'),
    photoURL: typeof raw['photoURL'] === 'string' ? raw['photoURL'] : null,
    role: isValidWorkspaceRole(raw['role']) ? raw['role'] : 'reviewer',
    joinedAt: String(raw['joinedAt'] || ''),
    updatedAt: String(raw['updatedAt'] || ''),
  };
}

export function toWorkspaceInvite(id: string, raw: Record<string, unknown>): WorkspaceInvite {
  return {
    id,
    workspaceId: String(raw['workspaceId'] || ''),
    workspaceName: String(raw['workspaceName'] || 'Team workspace'),
    email: String(raw['email'] || ''),
    role: isValidInvitableRole(raw['role']) ? raw['role'] : 'editor',
    invitedByUid: String(raw['invitedByUid'] || ''),
    invitedByName: String(raw['invitedByName'] || 'Workspace admin'),
    status:
      raw['status'] === 'accepted' ||
      raw['status'] === 'declined' ||
      raw['status'] === 'revoked'
        ? raw['status']
        : 'pending',
    createdAt: String(raw['createdAt'] || ''),
    updatedAt: String(raw['updatedAt'] || ''),
  };
}

async function countPendingApprovalsForScope(scopeId: string): Promise<number> {
  if (!adminDb) return 0;
  try {
    const snap = await adminDb
      .collection('publishJobs')
      .where('userId', '==', scopeId)
      .where('status', '==', 'pending_approval')
      .limit(100)
      .get();
    return snap.size;
  } catch {
    return 0;
  }
}

export async function listUserWorkspaces(user: {
  uid: string;
  email?: string;
  emailVerified?: boolean;
}): Promise<{ workspaces: WorkspaceSummary[]; incomingInvites: WorkspaceInvite[] }> {
  const nowIso = new Date().toISOString();
  const personalPending = await countPendingApprovalsForScope(user.uid);
  const personal: WorkspaceSummary = {
    id: user.uid,
    name: 'Personal workspace',
    isPersonal: true,
    ownerUserId: user.uid,
    role: 'owner',
    requireApproval: false,
    memberCount: 1,
    pendingApprovalsCount: personalPending,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (!adminDb) {
    return { workspaces: [personal], incomingInvites: [] };
  }

  const [personalWsSnap, personalMembersSnap, membershipsSnap] = await Promise.all([
    adminDb.collection('workspaces').doc(user.uid).get(),
    adminDb.collection('workspaceMembers').where('workspaceId', '==', user.uid).limit(50).get(),
    adminDb.collection('workspaceMembers').where('userId', '==', user.uid).limit(30).get(),
  ]);

  if (personalWsSnap.exists) {
    const wsData = personalWsSnap.data() as Record<string, unknown>;
    personal.name = String(wsData['name'] || 'Personal workspace');
    personal.requireApproval = Boolean(wsData['requireApproval']);
    personal.createdAt = String(wsData['createdAt'] || nowIso);
    personal.updatedAt = String(wsData['updatedAt'] || nowIso);
  }
  personal.memberCount = Math.max(1, personalMembersSnap.size);

  const teamWorkspaces: WorkspaceSummary[] = [];
  const otherMemberships = membershipsSnap.docs.filter(
    (d) => String(d.data()['workspaceId'] || '') !== user.uid,
  );

  if (otherMemberships.length > 0) {
    const wsIds = otherMemberships.map((d) => String(d.data()['workspaceId'] || '')).filter(Boolean);
    const wsRefs = wsIds.map((id) => adminDb!.collection('workspaces').doc(id));
    const wsSnaps = wsRefs.length > 0 ? await adminDb.getAll(...wsRefs) : [];

    const wsMap = new Map<string, Record<string, unknown>>();
    for (const snap of wsSnaps) {
      if (snap.exists) {
        wsMap.set(snap.id, snap.data() as Record<string, unknown>);
      }
    }

    const enriched = await Promise.all(
      otherMemberships.map(async (mDoc) => {
        const mData = mDoc.data() as Record<string, unknown>;
        const wsId = String(mData['workspaceId'] || '');
        const wsData = wsMap.get(wsId);
        if (!wsData) return null;

        const [membersCountSnap, pendingCount] = await Promise.all([
          adminDb!
            .collection('workspaceMembers')
            .where('workspaceId', '==', wsId)
            .limit(50)
            .get(),
          countPendingApprovalsForScope(wsId),
        ]);

        const role: WorkspaceRole = isValidWorkspaceRole(mData['role'])
          ? mData['role']
          : 'reviewer';

        return {
          id: wsId,
          name: String(wsData['name'] || 'Team workspace'),
          isPersonal: false,
          ownerUserId: String(wsData['ownerUserId'] || ''),
          role,
          requireApproval: Boolean(wsData['requireApproval']),
          memberCount: Math.max(1, membersCountSnap.size),
          pendingApprovalsCount: pendingCount,
          createdAt: String(wsData['createdAt'] || nowIso),
          updatedAt: String(wsData['updatedAt'] || nowIso),
        } satisfies WorkspaceSummary;
      }),
    );

    for (const item of enriched) {
      if (item) teamWorkspaces.push(item);
    }
    teamWorkspaces.sort((a, b) => a.name.localeCompare(b.name));
  }

  let incomingInvites: WorkspaceInvite[] = [];
  const normalizedEmail = user.email?.trim().toLowerCase();
  if (normalizedEmail && user.emailVerified) {
    const inviteSnap = await adminDb
      .collection('workspaceInvites')
      .where('email', '==', normalizedEmail)
      .where('status', '==', 'pending')
      .limit(25)
      .get();
    incomingInvites = inviteSnap.docs
      .map((d) => toWorkspaceInvite(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  return {
    workspaces: [personal, ...teamWorkspaces],
    incomingInvites,
  };
}
