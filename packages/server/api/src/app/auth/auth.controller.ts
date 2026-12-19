import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { FastifyReply, FastifyRequest } from 'fastify';
import { LocalAuthService, RequestMeta } from './local-auth.service';
import {
  clearRefreshCookie,
  refreshTokenFrom,
  setRefreshCookie,
} from './auth-cookies';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  OidcExchangeDto,
  RefreshDto,
  ResetPasswordDto,
  SignInDto,
  SignOutDto,
  SignUpDto,
} from './auth.dto';
import {
  CurrentPrincipal,
  Public,
  RequireAuthenticated,
} from './auth.decorators';
import { Principal } from './principal';
import { AuthTokensService } from './auth-tokens.service';
import { OidcLoginService } from './oidc-login.service';
import { PasswordResetService } from './password-reset.service';
import { CsrfOriginGuard } from './csrf-origin.guard';

@Controller('auth')
@UseGuards(ThrottlerGuard, CsrfOriginGuard)
export class AuthController {
  constructor(
    private readonly auth: LocalAuthService,
    private readonly tokens: AuthTokensService,
    private readonly oidc: OidcLoginService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Get('status')
  @Public()
  status() {
    return this.auth.status();
  }

  @Get('oidc/config')
  @Public()
  oidcConfig() {
    return this.oidc.uiConfig();
  }

  @Post('oidc/start')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  oidcStart() {
    return this.oidc.start();
  }

  @Post('oidc/exchange')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async oidcExchange(
    @Body() dto: OidcExchangeDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const session = await this.oidc.exchange(dto, requestMeta(request));
    setRefreshCookie(reply, session.refreshToken, this.tokens.refreshTtl);
    return session;
  }

  @Post('sign-up')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async signUp(
    @Body() dto: SignUpDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const session = await this.auth.signUp(dto, requestMeta(request));
    setRefreshCookie(reply, session.refreshToken, this.tokens.refreshTtl);
    return session;
  }

  @Post('sign-in')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async signIn(
    @Body() dto: SignInDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const session = await this.auth.signIn(dto, requestMeta(request));
    setRefreshCookie(reply, session.refreshToken, this.tokens.refreshTtl);
    return session;
  }

  @Post('refresh')
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(
    @Body() dto: RefreshDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const token = refreshTokenFrom(request, dto.refreshToken);
    const session = await this.auth.refresh(token, requestMeta(request));
    setRefreshCookie(reply, session.refreshToken, this.tokens.refreshTtl);
    return session;
  }

  @Post('sign-out')
  @Public()
  signOut(
    @Body() dto: SignOutDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const token = refreshTokenFrom(request, dto.refreshToken);
    const result = token
      ? this.auth.signOut(token)
      : { success: true as const };
    clearRefreshCookie(reply);
    return result;
  }

  @Post('forgot-password')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.passwordReset.forgotPassword(dto.email);
  }

  @Post('reset-password')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.passwordReset.resetPassword(dto.token, dto.newPassword);
  }

  @Post('change-password')
  @RequireAuthenticated()
  changePassword(
    @CurrentPrincipal() principal: Principal,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(principal, dto);
  }
}

function requestMeta(request: FastifyRequest): RequestMeta {
  const rawBootstrap = request.headers['x-bootstrap-token'];
  return {
    userAgent: request.headers['user-agent'] ?? '',
    ip: request.ip,
    bootstrapToken: Array.isArray(rawBootstrap)
      ? rawBootstrap[0]
      : rawBootstrap,
  };
}
