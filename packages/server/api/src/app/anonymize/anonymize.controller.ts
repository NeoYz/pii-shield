import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Post,
} from '@nestjs/common';
import { AnonymizeService } from './anonymize.service';
import { AnonymizeDto, DeanonymizeDto, DetectDto } from './anonymize.dto';
import { CurrentPrincipal, RequireUser } from '../auth/auth.decorators';
import { Principal } from '../auth/principal';
import { authorizedAppId } from '../auth/app-binding';
import { PolicyService } from '../policy/policy.service';
import { ProjectsRepository } from '../projects/projects.repository';
import { TenantService } from '../projects/tenant.service';
import { canManageProjectData, principalOwnerId } from '../security/ownership';
import { SessionAccess } from '../sessions/sessions.repository';

@Controller()
export class AnonymizeController {
  constructor(
    private readonly anonymizeService: AnonymizeService,
    private readonly policies: PolicyService,
    private readonly projects: ProjectsRepository,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  @Post('anonymize_unique')
  @RequireUser()
  anonymize(
    @Body() dto: AnonymizeDto,
    @CurrentPrincipal() principal: Principal,
    @Headers('x-app-id') appId?: string,
  ) {
    return this.anonymizeService.anonymize(
      dto,
      authorizedAppId(principal, appId),
      principalOwnerId(principal),
    );
  }

  @Post('deanonymize')
  @RequireUser()
  deanonymize(
    @Body() dto: DeanonymizeDto,
    @CurrentPrincipal() principal: Principal,
    @Headers('x-app-id') appId?: string,
  ) {
    const boundApp = authorizedAppId(principal, appId);
    const role = principal.subject
      ? this.projects.memberRole(this.tenant.projectId, principal.subject)
      : null;
    if (!this.policies.canRestore(boundApp, role)) {
      throw new ForbiddenException(
        'Your project role may not restore PII under the active policy.',
      );
    }
    return this.anonymizeService.deanonymize(
      dto,
      boundApp,
      this.sessionAccess(principal, role),
    );
  }

  /** Detect-only helper used by the admin playground. */
  @Post('detect')
  @RequireUser()
  detect(
    @Body() dto: DetectDto,
    @CurrentPrincipal() principal: Principal,
    @Headers('x-app-id') appId?: string,
  ) {
    return this.anonymizeService.detect(dto, authorizedAppId(principal, appId));
  }

  /**
   * Owner is always the authenticated principal. `manage` is an explicit
   * role-based grant, never derived from knowing a session id.
   */
  private sessionAccess(
    principal: Principal,
    role: ReturnType<ProjectsRepository['memberRole']>,
  ): SessionAccess {
    return {
      ownerId: principalOwnerId(principal),
      manage: canManageProjectData(principal, role),
    };
  }
}
