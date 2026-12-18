import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';
import { InvitationsService } from './invitations.service';
import { AcceptInvitationDto, CreateInvitationDto } from './invitations.dto';
import {
  CurrentPrincipal,
  Public,
  RequirePlatformAdmin,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';
import { AuthTokensService } from '../auth/auth-tokens.service';
import { setRefreshCookie } from '../auth/auth-cookies';

@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly tokens: AuthTokensService,
  ) {}

  @Get()
  @RequirePlatformAdmin()
  list() {
    return this.invitations.list();
  }

  @Post()
  @RequirePlatformAdmin()
  create(
    @Body() dto: CreateInvitationDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.invitations.create(dto, principal.name);
  }

  @Post('accept')
  @Public()
  async accept(
    @Body() dto: AcceptInvitationDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const session = await this.invitations.accept(dto, {
      userAgent: request.headers['user-agent'] ?? '',
      ip: request.ip,
    });
    setRefreshCookie(reply, session.refreshToken, this.tokens.refreshTtl);
    return session;
  }

  @Delete(':id')
  @RequirePlatformAdmin()
  @HttpCode(204)
  revoke(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    this.invitations.revoke(id, principal.name);
  }
}
