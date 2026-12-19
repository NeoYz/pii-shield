import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import {
  CurrentPrincipal,
  RequireProjectRole,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';
import { CreatePolicyDraftDto, SimulatePolicyDto } from './policy.dto';
import { PolicyScopeType } from './policy.models';
import { PolicyService } from './policy.service';

@Controller('policies')
export class PolicyController {
  constructor(private readonly policies: PolicyService) {}

  /** Dry-run simulation against the effective policy (optionally + request layer). */
  @Post('simulate')
  @RequireUser()
  simulate(@Body() dto: SimulatePolicyDto) {
    return this.policies.simulate({
      appId: dto.appId,
      request: dto.request,
      entities: dto.entities,
    });
  }

  @Get('effective/:appId')
  @RequireUser()
  effective(@Param('appId') appId: string) {
    return this.policies.effectiveForApplication(appId);
  }

  @Get(':scopeType/:scopeId')
  @RequireUser()
  list(
    @Param('scopeType') scopeType: PolicyScopeType,
    @Param('scopeId') scopeId: string,
  ) {
    return this.policies.list(scopeType, scopeId);
  }

  @Get(':scopeType/:scopeId/diff/:from/:to')
  @RequireUser()
  diff(
    @Param('scopeType') scopeType: PolicyScopeType,
    @Param('scopeId') scopeId: string,
    @Param('from', ParseIntPipe) from: number,
    @Param('to', ParseIntPipe) to: number,
  ) {
    return this.policies.diff(scopeType, scopeId, from, to);
  }

  @Post(':scopeType/:scopeId/draft')
  @RequireUser()
  @RequireProjectRole('admin')
  createDraft(
    @Param('scopeType') scopeType: PolicyScopeType,
    @Param('scopeId') scopeId: string,
    @Body() dto: CreatePolicyDraftDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.policies.createDraft(
      scopeType,
      scopeId,
      dto.document,
      principal,
    );
  }

  @Post(':scopeType/:scopeId/publish/:version')
  @RequireUser()
  @RequireProjectRole('admin')
  publish(
    @Param('scopeType') scopeType: PolicyScopeType,
    @Param('scopeId') scopeId: string,
    @Param('version', ParseIntPipe) version: number,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.policies.publish(scopeType, scopeId, version, principal);
  }

  @Post(':scopeType/:scopeId/rollback/:version')
  @RequireUser()
  @RequireProjectRole('admin')
  rollback(
    @Param('scopeType') scopeType: PolicyScopeType,
    @Param('scopeId') scopeId: string,
    @Param('version', ParseIntPipe) version: number,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.policies.rollback(scopeType, scopeId, version, principal);
  }
}
