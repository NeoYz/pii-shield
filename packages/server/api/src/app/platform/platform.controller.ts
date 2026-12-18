import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { PlatformService } from './platform.service';
import {
  UpdateAppearanceDto,
  UpdatePlanDto,
  UpdatePlatformSettingsDto,
} from './platform.dto';
import {
  CurrentPrincipal,
  Public,
  RequirePlatformAdmin,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get()
  @Public()
  get() {
    return this.platform.getPlatform();
  }

  @Post('appearance')
  @RequirePlatformAdmin()
  updateAppearance(
    @Body() dto: UpdateAppearanceDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.platform.updateAppearance(dto, principal.name);
  }

  @Post('settings')
  @RequirePlatformAdmin()
  updateSettings(
    @Body() dto: UpdatePlatformSettingsDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.platform.updateSettings(dto, principal.name);
  }

  @Post('presets/:id')
  @RequirePlatformAdmin()
  applyPreset(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.platform.applyPreset(id, principal.name);
  }

  @Post('plan')
  @RequirePlatformAdmin()
  updatePlan(
    @Body() dto: UpdatePlanDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.platform.updatePlan(dto, principal.name);
  }
}
