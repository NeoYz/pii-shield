import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { AppsService } from './apps.service';
import {
  AllowListDto,
  EntityKeywordAllowListDto,
  EntityTypeAllowListDto,
  NerBackendsDto,
  RegisterAppDto,
  UpdateAppConfigDto,
} from './apps.dto';
import {
  CurrentPrincipal,
  RequireProjectRole,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('apps')
export class AppsController {
  constructor(private readonly apps: AppsService) {}

  @Post()
  @RequireUser()
  @RequireProjectRole('admin')
  register(
    @Body() dto: RegisterAppDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.register(dto, principal.name);
  }

  @Get()
  @RequireUser()
  list() {
    return this.apps.list();
  }

  @Get(':appId')
  @RequireUser()
  get(@Param('appId') appId: string) {
    return this.apps.get(appId);
  }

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
    return this.apps.setEntityKeywordAllowList(appId, dto, principal.name);
  }

  @Post(':appId/entity-keyword-allow-list')
  @RequireUser()
  @RequireProjectRole('admin')
  updateEntityKeywordAllowListPost(
    @Param('appId') appId: string,
    @Body() dto: EntityKeywordAllowListDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.apps.setEntityKeywordAllowList(appId, dto, principal.name);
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
}
