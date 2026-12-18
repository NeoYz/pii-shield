import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { BillingService } from './billing.service';
import { UpdatePlanPricingDto, UpdateSubscriptionDto } from './billing.dto';
import {
  CurrentPrincipal,
  RequireProjectRole,
  RequirePlatformAdmin,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @RequireUser()
  overview() {
    return this.billing.overview();
  }

  @Get('usage')
  @RequireUser()
  usage(@Query('limit') limit?: string) {
    return this.billing.usageEvents(limit ? Number(limit) : 50);
  }

  @Post('plans/:planId')
  @RequirePlatformAdmin()
  updatePlanPricing(
    @Param('planId') planId: string,
    @Body() dto: UpdatePlanPricingDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.billing.updatePlanPricing(planId, dto, principal.name);
  }

  @Post('subscription')
  @RequireUser()
  @RequireProjectRole('admin')
  updateSubscription(
    @Body() dto: UpdateSubscriptionDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    const planId = dto.planId ?? this.billing.subscription().planId;
    return this.billing.updateSubscription(
      planId,
      principal.name,
      dto.monthlyLimitTokens,
    );
  }
}
