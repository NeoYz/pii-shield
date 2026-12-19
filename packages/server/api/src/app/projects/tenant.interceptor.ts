import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { Principal } from '../auth/principal';
import { ProjectsRepository } from './projects.repository';
import { TenantService } from './tenant.service';
import {
  PROJECT_ROLE_KEY,
  ProjectRoleRequirement,
} from '../auth/auth.decorators';
import { ProjectRole } from './projects.models';
import { DEFAULT_PROJECT_ID } from './projects.models';
const ROLE_RANK: Record<ProjectRole, number> = {
  member: 1,
  admin: 2,
  owner: 3,
};

export function satisfiesProjectRole(
  role: ProjectRole | null,
  required: ProjectRoleRequirement,
): boolean {
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[required];
}

export interface ProjectLookup {
  findById(id: string): unknown;
  isMember(projectId: string, userId: string): boolean;
  findMembershipsForUser(userId: string): Array<{ id: string }>;
  findAll(): Array<{ id: string }>;
}

/**
 * Resolve the tenant for one request.
 *
 * A caller-supplied `X-Project-Id` is only accepted when the principal is a
 * member of that project (platform admins bypass). An authenticated principal
 * with no membership never falls back to another tenant's project: that would
 * turn an empty membership list into cross-tenant access.
 *
 * The legacy default project is only used in open mode (authentication
 * disabled), where there is no principal identity to isolate.
 */
export function resolveProjectId({
  requested,
  principal,
  projects,
}: {
  requested?: string;
  principal?: Principal;
  projects: ProjectLookup;
}): string {
  const authenticated = Boolean(principal && principal.kind !== 'anonymous');
  const isPlatformAdmin = Boolean(principal?.isPlatformAdmin);

  // An application-scoped API key carries its tenant: callers need not be
  // project members, but they can never select another project.
  if (authenticated && !isPlatformAdmin && principal?.projectId) {
    if (requested && requested !== principal.projectId) {
      throw new ForbiddenException(
        `Credential is scoped to project '${principal.projectId}'.`,
      );
    }
    if (!projects.findById(principal.projectId)) {
      throw new ForbiddenException('Credential project no longer exists.');
    }
    return principal.projectId;
  }

  if (requested) {
    if (!projects.findById(requested)) {
      throw new NotFoundException(`Project '${requested}' not found.`);
    }
    if (authenticated && !isPlatformAdmin) {
      if (!principal?.subject) {
        throw new ForbiddenException(
          'Authenticated principal has no subject; project access denied.',
        );
      }
      if (!projects.isMember(requested, principal.subject)) {
        throw new ForbiddenException(`No access to project '${requested}'.`);
      }
    }
    return requested;
  }

  if (authenticated && !isPlatformAdmin) {
    if (!principal?.subject) {
      throw new ForbiddenException(
        'Authenticated principal has no project membership.',
      );
    }
    const first = projects.findMembershipsForUser(principal.subject)[0];
    if (first) return first.id;
    throw new ForbiddenException(
      'Authenticated principal has no project membership.',
    );
  }

  const first = projects.findAll()[0];
  return first?.id ?? DEFAULT_PROJECT_ID;
}

@Injectable()
export class TenantInterceptor implements NestInterceptor {
  constructor(
    private readonly tenant: TenantService,
    private readonly projects: ProjectsRepository,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    const principal = request.principal as Principal | undefined;
    const rawHeader = request.headers['x-project-id'];
    const requested = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const projectId = resolveProjectId({
      requested,
      principal,
      projects: this.projects,
    });

    const required = this.reflector.getAllAndOverride<ProjectRoleRequirement>(
      PROJECT_ROLE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (required && principal && !principal.isPlatformAdmin) {
      const role: ProjectRole | null = principal.subject
        ? this.projects.memberRole(projectId, principal.subject)
        : null;
      if (!satisfiesProjectRole(role, required)) {
        throw new ForbiddenException(
          `Project role '${required}' required for project '${projectId}'.`,
        );
      }
    }

    request.projectId = projectId;
    // Subscribe *inside* the AsyncLocalStorage scope: `next.handle()` only
    // creates the Observable, and Nest subscribes after intercept() returns.
    // Wrapping the subscription keeps tenant context alive for the handler,
    // promises and RxJS continuations.
    return new Observable((subscriber) =>
      this.tenant.run(projectId, () => next.handle().subscribe(subscriber)),
    );
  }
}
