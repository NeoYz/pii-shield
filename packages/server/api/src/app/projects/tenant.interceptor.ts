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
    const projectId = this.resolveProject({ requested, principal });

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
    return this.tenant.run(projectId, () => next.handle());
  }

  private resolveProject({
    requested,
    principal,
  }: {
    requested?: string;
    principal?: Principal;
  }): string {
    if (requested) {
      if (!this.projects.findById(requested)) {
        throw new NotFoundException(`Project '${requested}' not found.`);
      }
      if (principal?.subject && !principal.isPlatformAdmin) {
        const isMember = this.projects.isMember(requested, principal.subject);
        if (!isMember) {
          throw new ForbiddenException(`No access to project '${requested}'.`);
        }
      }
      return requested;
    }

    if (principal?.subject && !principal.isPlatformAdmin) {
      const first = this.projects.findMembershipsForUser(principal.subject)[0];
      if (first) return first.id;
    }
    if (principal?.isPlatformAdmin) {
      const first = this.projects.findAll()[0];
      if (first) return first.id;
    }
    const fallback = this.projects.findAll()[0];
    return fallback?.id ?? '00000000-0000-0000-0000-000000000001';
  }
}
