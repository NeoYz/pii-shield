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
  constructor(private readonly gateway: OpenAiGatewayService) {}

  @Get('models')
  @RequireUser()
  models() {
    return { object: 'list', data: this.gateway.listModels() };
  }

  @Post('chat/completions')
  @RequireUser()
  @RequireScopes('proxy:use')
  async chat(
    @Body() dto: ChatCompletionDto,
    @CurrentPrincipal() principal: Principal,
    @Headers('x-app-id') appId: string | undefined,
    @Headers('x-conversation-id') conversationId: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const boundApp = authorizedAppId(principal, appId);
    if (dto.stream) {
      reply.header('Content-Type', 'text/event-stream; charset=utf-8');
      reply.header('Cache-Control', 'no-cache, no-transform');
      reply.header('X-Accel-Buffering', 'no');
      return new StreamableFile(
        Readable.from(this.gateway.streamChunks(dto, boundApp, conversationId)),
        { type: 'text/event-stream' },
      );
    }
    return this.gateway.chat(dto, boundApp, conversationId);
  }
}
