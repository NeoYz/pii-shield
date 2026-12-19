import { Principal } from '../auth/principal';
import { ProjectRole } from '../projects/projects.models';

/**
 * Stable identity of the authenticated caller.
 *
 * A conversation or session identifier is never authorization on its own: the
 * storage key always includes this identity (or an explicitly shared scope),
 * and the repository compares it before returning any reversible mapping.
 */
export function principalOwnerId(principal?: Principal | null): string {
  const subject = principal?.subject?.trim();
  if (subject) return subject;
  const name = principal?.name?.trim();
  if (name) return name;
  return 'anonymous';
}

/**
 * Role-based permission to manage every record of the active project
 * (platform admins bypass project membership).
 */
export function canManageProjectData(
  principal: Principal | undefined,
  role: ProjectRole | null,
): boolean {
  if (principal?.isPlatformAdmin) return true;
  return role === 'admin' || role === 'owner';
}

/**
 * Conversation scope for the secure gateway.
 *
 * Private conversations are keyed by owner. A shared conversation is only
 * used when the caller explicitly asks for it *and* is authorized to manage
 * project data; otherwise the request silently stays private (never the other
 * way around).
 */
export interface ConversationAccess {
  ownerId: string;
  shared: boolean;
}

export function conversationAccess(
  principal: Principal | undefined,
  role: ProjectRole | null,
  requestedShared: boolean,
): ConversationAccess {
  return {
    ownerId: principalOwnerId(principal),
    shared: requestedShared && canManageProjectData(principal, role),
  };
}

/**
 * Storage key for one conversation.
 *
 * Format v2: [projectId, appId, ownerId, scope, conversationId].
 * The legacy v1 key ([projectId, appId, conversationId]) is intentionally no
 * longer read: it carried no owner, so accepting it would let anyone who
 * guesses a conversation id inherit its mappings. Conversation state is
 * short-lived and re-created on the next turn.
 */
export function conversationStorageKey(input: {
  projectId: string;
  appId?: string | null;
  access: ConversationAccess;
  conversationId: string;
}): string {
  return JSON.stringify([
    input.projectId,
    input.appId ?? null,
    input.access.shared ? '*' : input.access.ownerId,
    input.access.shared ? 'shared' : 'private',
    input.conversationId,
  ]);
}
