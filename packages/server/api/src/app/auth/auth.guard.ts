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
  RequiredRole,
} from './auth.decorators';
import { AuthenticatedRequest } from './principal';

/**
 * Global guard implementing default-deny: every route needs a valid
 * principal unless it is marked `@Public()`.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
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
      throw new UnauthorizedException('Missing or invalid credentials');
    }

    const role =
      this.reflector.getAllAndOverride<RequiredRole>(
        REQUIRED_ROLE_KEY,
        targets,
      ) ?? 'user';
    if (role === 'platform-admin' && !principal.isPlatformAdmin) {
      throw new ForbiddenException('Platform admin role required');
    }
    if (role === 'admin' && !principal.isAdmin) {
      throw new ForbiddenException('Admin role required');
    }
    if (role === 'user' && !principal.isUser) {
      throw new ForbiddenException('User role required');
    }

    request.principal = principal;
    return true;
  }
}
