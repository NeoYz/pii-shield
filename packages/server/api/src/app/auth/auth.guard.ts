import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service';
import {
  IS_PUBLIC_KEY,
  REQUIRED_ROLE_KEY,
  REQUIRED_SCOPES_KEY,
  RequiredRole,
} from './auth.decorators';
import { AuthenticatedRequest } from './principal';
import { scopedKeyMayAccess } from './scopes';
import { TelemetryService } from '../telemetry/telemetry.service';

/**
 * Global guard implementing default-deny: every route needs a valid
 * principal unless it is marked `@Public()`.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly telemetry?: TelemetryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC_KEY,
      targets,
    );
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (isPublic) {
      request.principal = this.auth.openPrincipal;
      return true;
    }

    const principal = await this.auth.authenticate(request);
    if (!principal) {
      this.telemetry?.recordAuthFailure('unauthenticated');
      throw new UnauthorizedException('Missing or invalid credentials');
    }

    const role =
      this.reflector.getAllAndOverride<RequiredRole>(
        REQUIRED_ROLE_KEY,
        targets,
      ) ?? 'user';
    if (role === 'platform-admin' && !principal.isPlatformAdmin) {
      this.telemetry?.recordAuthFailure('forbidden');
      throw new ForbiddenException('Platform admin role required');
    }
    if (role === 'admin' && !principal.isAdmin) {
      this.telemetry?.recordAuthFailure('forbidden');
      throw new ForbiddenException('Admin role required');
    }
    if (role === 'user' && !principal.isUser) {
      this.telemetry?.recordAuthFailure('forbidden');
      throw new ForbiddenException('User role required');
    }

    // API keys are additionally constrained by their scopes. Scoped keys are
    // deny-by-default: an endpoint must declare a scope they hold.
    if (principal.kind === 'service') {
      const requiredScopes =
        this.reflector.getAllAndOverride<string[]>(
          REQUIRED_SCOPES_KEY,
          targets,
        ) ?? [];
      if (!scopedKeyMayAccess(principal.scopes, requiredScopes)) {
        this.telemetry?.recordAuthFailure('forbidden');
        throw new ForbiddenException(
          'API key scope does not permit this endpoint.',
        );
      }
    }

    request.principal = principal;
    return true;
  }
}
