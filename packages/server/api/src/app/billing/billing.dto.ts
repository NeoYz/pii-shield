import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { BILLING_PLANS } from './billing.models';

export class UpdateSubscriptionDto {
  @IsOptional()
  @IsString()
  @IsIn(BILLING_PLANS.map((plan) => plan.id))
  planId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  monthlyLimitTokens?: number;
}

export class UpdatePlanPricingDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  pricePerMillionTokens?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  includedTokens?: number;
}
