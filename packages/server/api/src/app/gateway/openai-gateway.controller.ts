import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { Readable } from 'node:stream';
import {
  CurrentPrincipal,
  RequireScopes,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';
import { authorizedAppId } from '../auth/app-binding';
import { ProjectsRepository } from '../projects/projects.repository';
import { TenantService } from '../projects/tenant.service';
import { ConversationAccess, conversationAccess } from '../security/ownership';
import { ChatCompletionDto } from './gateway.dto';
import { OpenAiGatewayService } from './openai-gateway.service';

/**
 * OpenAI-compatible privacy gateway.
 *
 * Requests are anonymized before they leave the process and responses are
 * restored locally. Authentication and API-key scopes are the same as the
 * rest of the data plane.
 */
@Controller('v1')
export class OpenAiGatewayController {
  constructor(
    private readonly gateway: OpenAiGatewayService,
    private readonly projects: ProjectsRepository,
    private readonly tenant: TenantService,
  ) {}

  @Get('models')
  @RequireUser()
  @RequireScopes('proxy:use')
  models(
    @CurrentPrincipal() principal: Principal,
    @Headers('x-app-id') appId?: string,
  ) {
    return {
      object: 'list',
      data: this.gateway.listModelsFor(authorizedAppId(principal, appId)),
    };
  }

  @Post('chat/completions')
  @RequireUser()
  @RequireScopes('proxy:use')
  async chat(
    @Body() dto: ChatCompletionDto,
    @CurrentPrincipal() principal: Principal,
    @Headers('x-app-id') appId: string | undefined,
    @Headers('x-conversation-id') conversationId: string | undefined,
    @Headers('x-conversation-shared') shared: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const boundApp = authorizedAppId(principal, appId);
    const access = this.access(principal, shared);
    const cancel = new AbortController();
    if (dto.stream) {
      reply.header('Content-Type', 'text/event-stream; charset=utf-8');
      reply.header('Cache-Control', 'no-cache, no-transform');
      reply.header('X-Accel-Buffering', 'no');
      const stream = Readable.from(
        this.gateway.streamChunks(
          dto,
          boundApp,
          conversationId,
          access,
          principal,
          cancel.signal,
        ),
      );
      // A disconnected client must stop the upstream request: abort the
      // upstream signal immediately and return the generator.
      reply.raw.on('close', () => {
        cancel.abort();
        if (!reply.raw.writableEnded) stream.destroy();
      });
      return new StreamableFile(stream, { type: 'text/event-stream' });
    }
    return this.gateway.chat(dto, boundApp, conversationId, access, principal);
  }

  private access(principal: Principal, shared?: string): ConversationAccess {
    const role = principal.subject
      ? this.projects.memberRole(this.tenant.projectId, principal.subject)
      : null;
    return conversationAccess(principal, role, shared === 'true');
  }
}
