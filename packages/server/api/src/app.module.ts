import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { AuthGuard } from './app/auth/auth.guard';
import { AuthModule } from './app/auth/auth.module';
import { DatabaseModule } from './app/database/database.module';
import { PiiModule } from './app/pii/pii.module';
import { AppsModule } from './app/apps/apps.module';
import { SessionsModule } from './app/sessions/sessions.module';
import { AuditModule } from './app/audit/audit.module';
import { AnonymizeModule } from './app/anonymize/anonymize.module';
import { SystemModule } from './app/system/system.module';
import { TelemetryModule } from './app/telemetry/telemetry.module';
import { CustomRecognizersModule } from './app/custom-recognizers/custom-recognizers.module';
import { SettingsModule } from './app/settings/settings.module';
import { FinetuneModule } from './app/finetune/finetune.module';
import { PlatformModule } from './app/platform/platform.module';
import { MailModule } from './app/mail/mail.module';
import { InvitationsModule } from './app/invitations/invitations.module';
import { RetentionModule } from './app/retention/retention.module';
import { ProxyModule } from './app/proxy/proxy.module';
import { GatewayModule } from './app/gateway/gateway.module';
import { ProviderModule } from './app/gateway/provider.module';
import { PolicyModule } from './app/policy/policy.module';
import { UsersModule } from './app/users/users.module';
import { BillingModule } from './app/billing/billing.module';
import { ProjectsModule } from './app/projects/projects.module';
import { SecurityModule } from './app/security/security.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env'] }),
    TelemetryModule,
    AuthModule,
    DatabaseModule,
    SettingsModule,
    PiiModule,
    AppsModule,
    SessionsModule,
    AuditModule,
    AnonymizeModule,
    SystemModule,
    CustomRecognizersModule,
    FinetuneModule,
    PlatformModule,
    MailModule,
    InvitationsModule,
    RetentionModule,
    ProxyModule,
    GatewayModule,
    ProviderModule,
    PolicyModule,
    UsersModule,
    BillingModule,
    ProjectsModule,
    SecurityModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
