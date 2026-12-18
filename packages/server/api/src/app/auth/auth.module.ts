import { Global, Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { UsersModule } from '../users/users.module';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { AuthTokensService } from './auth-tokens.service';
import { LocalAuthService } from './local-auth.service';
import { RefreshTokensRepository } from './refresh-tokens.repository';
import { ApiKeysRepository } from './api-keys.repository';
import { ApiKeysService } from './api-keys.service';
import { ApiKeysController } from './api-keys.controller';
import { OidcLoginService } from './oidc-login.service';
import { PasswordResetRepository } from './password-reset.repository';
import { PasswordResetService } from './password-reset.service';
import { PlatformModule } from '../platform/platform.module';

@Global()
@Module({
  imports: [
    UsersModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    PlatformModule,
  ],
  controllers: [AuthController, ApiKeysController],
  providers: [
    AuthService,
    AuthTokensService,
    LocalAuthService,
    RefreshTokensRepository,
    ApiKeysRepository,
    ApiKeysService,
    OidcLoginService,
    PasswordResetRepository,
    PasswordResetService,
  ],
  exports: [AuthService, AuthTokensService, LocalAuthService],
})
export class AuthModule {}
