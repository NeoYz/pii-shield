import { Body, Controller, Headers, Post } from '@nestjs/common';
import { ProxyService } from './proxy.service';
import { ProxyChatDto, ProxyToolResultDto } from './proxy.dto';
import {
  CurrentPrincipal,
  RequireUser,
  RequireScopes,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';
import { authorizedAppId } from '../auth/app-binding';
import { ProjectsRepository } from '../projects/projects.repository';
import { TenantService } from '../projects/tenant.service';
import { ConversationAccess, conversationAccess } from '../security/ownership';

@Controller('proxy')
@RequireScopes('proxy:use')
export class ProxyController {
  constructor(
    private readonly proxy: ProxyService,
    private readonly projects: ProjectsRepository,
    private readonly tenant: TenantService,
  ) {}

  @Post('chat')
  @RequireUser()
  chat(
    @Body() dto: ProxyChatDto,
    @CurrentPrincipal() principal: Principal,
    @Headers('x-conversation-shared') shared?: string,
  ) {
    return this.proxy.chat({
      ...dto,
      appId: authorizedAppId(principal, dto.appId),
      access: this.access(principal, shared),
      principal,
    });
  }

  @Post('tool-result')
  @RequireUser()
  toolResult(
    @Body() dto: ProxyToolResultDto,
    @CurrentPrincipal() principal: Principal,
    @Headers('x-conversation-shared') shared?: string,
  ) {
    return this.proxy.toolResult({
      ...dto,
      appId: authorizedAppId(principal, dto.appId),
      access: this.access(principal, shared),
    });
  }

  /**
   * Private conversation state is keyed by the authenticated principal.
   * A shared scope requires both an explicit request and a project-management
   * role; otherwise the request stays private.
   */
  private access(principal: Principal, shared?: string): ConversationAccess {
    const role = principal.subject
      ? this.projects.memberRole(this.tenant.projectId, principal.subject)
      : null;
    return conversationAccess(principal, role, shared === 'true');
  }
}
