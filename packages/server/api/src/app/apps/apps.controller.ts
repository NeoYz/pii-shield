import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { AppsService, boundedGraceSeconds } from './apps.service';
import {
  AllowListDto,
  AppSettingsDto,
  AuditQueryDto,
  CloneApplicationDto,
  CreateAppCredentialDto,
  CreateApplicationDto,
  EntityKeywordAllowListDto,
  EntityTypeAllowListDto,
  ImportApplicationDto,
  LifecycleDto,
  ListApplicationsQueryDto,
  NerBackendsDto,
  PublishConfigurationDto,
  PublishDraftDto,
  RegisterAppDto,
  UpdateAppConfigDto,
  UpdateApplicationDto,
  ValidateConfigurationDto,
} from './apps.dto';
import {
  CurrentPrincipal,
  RequireProjectRole,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

/**
 * Application management V2.
 *
 * Every operation is project-scoped by the tenant interceptor and
 * application-scoped by the repository (`WHERE project_id = ?`). Mutations
 * require a project admin role; reads require an authenticated user.
 * The legacy per-field endpoints are kept for backward compatibility.
 */
@Controller('apps')
export class AppsController {
  constructor(private readonly apps: AppsService) {}

  @Get()
  @RequireUser()
  list(@Query() query: ListApplicationsQueryDto) {
    return this.apps.list(query);
  }

  @Get('templates')
  @RequireUser()
  templates() {
    return this.apps.templates();
  }

  @Post()
  @RequireUser()
  @RequireProjectRole('admin')
  create(
    @Body() dto: CreateApplicationDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.create(dto, principal.name);
  }

  @Post('import')
  @RequireUser()
  @RequireProjectRole('admin')
  import(
    @Body() dto: ImportApplicationDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.importConfiguration(dto, principal.name);
  }

  @Get(':appId')
  @RequireUser()
  get(@Param('appId') appId: string) {
    return this.apps.get(appId);
  }

  @Patch(':appId')
  @RequireUser()
  @RequireProjectRole('admin')
  update(
    @Param('appId') appId: string,
    @Body() dto: UpdateApplicationDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.update(appId, dto, principal.name);
  }

  @Delete(':appId')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(204)
  remove(
    @Param('appId') appId: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    this.apps.remove(appId, principal.name);
  }

  @Post(':appId/lifecycle')
  @RequireUser()
  @RequireProjectRole('admin')
  lifecycle(
    @Param('appId') appId: string,
    @Body() dto: LifecycleDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setLifecycle(appId, dto.action, principal.name);
  }

  @Post(':appId/clone')
  @RequireUser()
  @RequireProjectRole('admin')
  clone(
    @Param('appId') appId: string,
    @Body() dto: CloneApplicationDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.clone(appId, dto, principal.name);
  }

  @Get(':appId/effective-config')
  @RequireUser()
  effectiveConfig(@Param('appId') appId: string) {
    return this.apps.effectiveConfiguration(appId);
  }

  @Post(':appId/validate')
  @RequireUser()
  @RequireProjectRole('admin')
  validate(
    @Param('appId') appId: string,
    @Body() dto: ValidateConfigurationDto,
  ) {
    return this.apps.validateConfiguration(appId, dto);
  }

  @Post(':appId/publish')
  @RequireUser()
  @RequireProjectRole('admin')
  publish(
    @Param('appId') appId: string,
    @Body() dto: PublishConfigurationDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.publishConfiguration(appId, dto, principal.name);
  }

  @Get(':appId/config-draft')
  @RequireUser()
  getDraft(@Param('appId') appId: string) {
    return this.apps.getDraft(appId);
  }

  @Put(':appId/config-draft')
  @RequireUser()
  @RequireProjectRole('admin')
  saveDraft(
    @Param('appId') appId: string,
    @Body() dto: ValidateConfigurationDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.saveDraft(appId, dto, principal.name);
  }

  @Delete(':appId/config-draft')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(204)
  discardDraft(
    @Param('appId') appId: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    this.apps.discardDraft(appId, principal.name);
  }

  @Get(':appId/config-draft/diff')
  @RequireUser()
  draftDiff(@Param('appId') appId: string) {
    return { appId, diff: this.apps.getDraft(appId).diff };
  }

  @Post(':appId/config-draft/publish')
  @RequireUser()
  @RequireProjectRole('admin')
  publishDraft(
    @Param('appId') appId: string,
    @Body() dto: PublishDraftDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.publishDraft(appId, dto.expectedVersion, principal.name);
  }

  @Get(':appId/config-versions')
  @RequireUser()
  versions(@Param('appId') appId: string) {
    return this.apps.listVersions(appId);
  }

  @Post(':appId/rollback/:version')
  @RequireUser()
  @RequireProjectRole('admin')
  rollback(
    @Param('appId') appId: string,
    @Param('version', ParseIntPipe) version: number,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.rollback(appId, version, principal.name);
  }

  @Get(':appId/metrics')
  @RequireUser()
  metrics(@Param('appId') appId: string, @Query('since') since?: string) {
    return this.apps.metrics(appId, since);
  }

  @Get(':appId/audit')
  @RequireUser()
  audit(@Param('appId') appId: string, @Query() query: AuditQueryDto) {
    return this.apps.auditHistory(appId, query);
  }

  @Get(':appId/export')
  @RequireUser()
  @RequireProjectRole('admin')
  export(@Param('appId') appId: string) {
    return this.apps.exportConfiguration(appId);
  }

  /* ------------------------------ credentials ------------------------------ */

  @Get(':appId/api-keys')
  @RequireUser()
  @RequireProjectRole('admin')
  listCredentials(@Param('appId') appId: string) {
    return this.apps.listCredentials(appId);
  }

  @Post(':appId/api-keys')
  @RequireUser()
  @RequireProjectRole('admin')
  createCredential(
    @Param('appId') appId: string,
    @Body() dto: CreateAppCredentialDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.createCredential(appId, dto, principal.name);
  }

  @Delete(':appId/api-keys/:keyId')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(204)
  revokeCredential(
    @Param('appId') appId: string,
    @Param('keyId') keyId: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    this.apps.revokeCredential(appId, keyId, principal.name);
  }

  @Post(':appId/api-keys/:keyId/rotate')
  @RequireUser()
  @RequireProjectRole('admin')
  rotateCredential(
    @Param('appId') appId: string,
    @Param('keyId') keyId: string,
    @Query('graceSeconds') graceSeconds: string | undefined,
    @CurrentPrincipal() principal: Principal,
  ) {
    const grace = Math.min(
      Math.max(Number(graceSeconds ?? 86_400), 0),
      604_800,
    );
    return this.apps.rotateCredential(appId, keyId, grace, principal.name);
  }

  /* --------------------- legacy per-field configuration -------------------- */

  @Put(':appId/config')
  @RequireUser()
  @RequireProjectRole('admin')
  updateConfig(
    @Param('appId') appId: string,
    @Body() dto: UpdateAppConfigDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.updateConfig(appId, dto, principal.name);
  }

  @Post(':appId/config')
  @RequireUser()
  @RequireProjectRole('admin')
  updateConfigPost(
    @Param('appId') appId: string,
    @Body() dto: UpdateAppConfigDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.updateConfig(appId, dto, principal.name);
  }

  @Patch(':appId/settings')
  @RequireUser()
  @RequireProjectRole('admin')
  updateSettings(
    @Param('appId') appId: string,
    @Body() dto: AppSettingsDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.updateSettings(appId, dto, principal.name);
  }

  @Put(':appId/allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  updateAllowList(
    @Param('appId') appId: string,
    @Body() dto: AllowListDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setAllowList(appId, dto.allowList, principal.name);
  }

  /** Legacy alias kept for the existing console. */
  @Post(':appId/allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  updateAllowListPost(
    @Param('appId') appId: string,
    @Body() dto: AllowListDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setAllowList(appId, dto.allowList, principal.name);
  }

  @Get(':appId/allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  getAllowList(@Param('appId') appId: string) {
    return this.apps.getAllowList(appId);
  }

  @Get(':appId/entity-type-allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  getEntityTypeAllowList(@Param('appId') appId: string) {
    return this.apps.getEntityTypeAllowList(appId);
  }

  @Get(':appId/entity-keyword-allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  getEntityKeywordAllowList(@Param('appId') appId: string) {
    return this.apps.getEntityKeywordAllowList(appId);
  }

  @Put(':appId/entity-type-allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  updateEntityTypeAllowList(
    @Param('appId') appId: string,
    @Body() dto: EntityTypeAllowListDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setEntityTypeAllowList(
      appId,
      dto.entityTypeAllowList,
      principal.name,
    );
  }

  @Post(':appId/entity-type-allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  updateEntityTypeAllowListPost(
    @Param('appId') appId: string,
    @Body() dto: EntityTypeAllowListDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setEntityTypeAllowList(
      appId,
      dto.entityTypeAllowList,
      principal.name,
    );
  }

  @Put(':appId/entity-keyword-allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  updateEntityKeywordAllowList(
    @Param('appId') appId: string,
    @Body() dto: EntityKeywordAllowListDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setEntityKeywordAllowList(
      appId,
      dto.entityKeywordAllowList,
      principal.name,
    );
  }

  @Post(':appId/entity-keyword-allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  updateEntityKeywordAllowListPost(
    @Param('appId') appId: string,
    @Body() dto: EntityKeywordAllowListDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setEntityKeywordAllowList(
      appId,
      dto.entityKeywordAllowList,
      principal.name,
    );
  }

  @Put(':appId/ner-backends')
  @RequireUser()
  @RequireProjectRole('admin')
  updateNerBackends(
    @Param('appId') appId: string,
    @Body() dto: NerBackendsDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setNerBackends(appId, dto.nerBackends, principal.name);
  }

  @Post(':appId/ner-backends')
  @RequireUser()
  @RequireProjectRole('admin')
  updateNerBackendsPost(
    @Param('appId') appId: string,
    @Body() dto: NerBackendsDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setNerBackends(appId, dto.nerBackends, principal.name);
  }

  /** Kept for clients that registered with only a name. */
  @Post('register')
  @RequireUser()
  @RequireProjectRole('admin')
  register(
    @Body() dto: RegisterAppDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.register(dto, principal.name);
  }
}
