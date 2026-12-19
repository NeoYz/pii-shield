import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import {
  CurrentPrincipal,
  RequireProjectRole,
  Public,
  RequireAuthenticated,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';
import { PiiService } from '../pii/pii.service';
import { AppsService } from '../apps/apps.service';
import { SessionsRepository } from '../sessions/sessions.repository';
import { AuditService } from '../audit/audit.service';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { NerModelService } from '../pii/ner-model.service';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { UpdateNerModelDto } from './ner-model.dto';
import { DatabaseService } from '../database/database.service';

@Controller()
export class SystemController {
  constructor(
    private readonly auth: AuthService,
    private readonly pii: PiiService,
    private readonly apps: AppsService,
    private readonly sessions: SessionsRepository,
    private readonly audit: AuditService,
    private readonly ner: NerCoordinator,
    private readonly nerModels: NerModelService,
    private readonly registry: RecognizerRegistryService,
    private readonly database: DatabaseService,
  ) {}

  @Get('health')
  @Public()
  health(): { status: string } {
    // Liveness probe: always public, no database or auth dependency.
    return { status: 'ok' };
  }

  @Get('ready')
  @Public()
  ready(): { status: string; ner: Array<{ id: string; status: string }> } {
    // Readiness probe: the process can serve traffic only with a usable DB
    // and no enabled NER backend stuck in a failed state.
    try {
      this.database.db.prepare('SELECT 1').get();
    } catch {
      throw new ServiceUnavailableException('Database is not ready');
    }
    const ner = this.ner.readiness();
    if (ner.some((backend) => backend.enabled && backend.status === 'failed')) {
      throw new ServiceUnavailableException('A required NER backend failed');
    }
    return {
      status: 'ready',
      ner: ner.map((backend) => ({
        id: backend.id,
        status: backend.status,
      })),
    };
  }

  @Get('me')
  @RequireAuthenticated()
  me(@CurrentPrincipal() principal: Principal) {
    return {
      authEnabled: this.auth.enabled,
      subject: principal.subject ?? null,
      name: principal.name,
      kind: principal.kind,
      roles: [...principal.roles].sort(),
      isUser: principal.isUser,
      isAdmin: principal.isAdmin,
      isPlatformAdmin: principal.isPlatformAdmin,
      expiresAt: principal.expiresAt ?? null,
    };
  }

  @Get('supported-entities')
  @RequireUser()
  supportedEntities(): string[] {
    return this.registry.supportedEntitiesForCurrentProject();
  }

  @Get('ner-backends')
  @RequireUser()
  nerBackends() {
    return {
      backends: this.ner.status,
      defaults: this.ner.backends,
    };
  }

  @Get('ner-models')
  @RequireUser()
  nerModelsList() {
    return {
      current: this.nerModels.current,
      default: this.nerModels.defaultModel,
      catalog: this.nerModels.catalog,
    };
  }

  @Put('ner-models')
  @RequireUser()
  @RequireProjectRole('admin')
  updateNerModel(@Body() dto: UpdateNerModelDto) {
    return { current: this.nerModels.update(dto.model) };
  }

  @Post('ner-models')
  @RequireUser()
  @RequireProjectRole('admin')
  updateNerModelPost(@Body() dto: UpdateNerModelDto) {
    return { current: this.nerModels.update(dto.model) };
  }

  @Delete('ner-models')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(200)
  resetNerModel() {
    return { current: this.nerModels.reset() };
  }

  @Get('stats')
  @RequireUser()
  stats() {
    const apps = this.apps.list().items;
    return {
      apps: apps.length,
      sessions: this.sessions.count(),
      supportedEntities: this.pii.supportedEntities.length,
      strategiesConfigured: apps.reduce(
        (total, app) => total + Object.keys(app.config).length,
        0,
      ),
      recentAudit: this.audit.list({ limit: 5 }),
    };
  }
}
