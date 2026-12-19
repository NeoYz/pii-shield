import { Global, Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import { RedisThrottlerStorage } from '../security/redis-throttler.storage';
import { SecurityModule } from '../security/security.module';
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
import { OidcStateRepository } from './oidc-state.repository';
import { CsrfOriginGuard } from './csrf-origin.guard';
import { PasswordResetRepository } from './password-reset.repository';
import { PasswordResetService } from './password-reset.service';
import { PlatformModule } from '../platform/platform.module';

@Global()
@Module({
  imports: [
    UsersModule,
    ThrottlerModule.forRootAsync({
      imports: [SecurityModule],
      inject: [ConfigService, RedisThrottlerStorage],
      useFactory: (_config: ConfigService, storage: RedisThrottlerStorage) => ({
        throttlers: [{ ttl: 60_000, limit: 120 }],
        storage,
      }),
    }),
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
    OidcStateRepository,
    CsrfOriginGuard,
    PasswordResetRepository,
    PasswordResetService,
  ],
  exports: [
    AuthService,
    AuthTokensService,
    LocalAuthService,
    ApiKeysService,
    ApiKeysRepository,
  ],
})
export class AuthModule {}
