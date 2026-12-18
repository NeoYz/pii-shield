import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { FinetuneService } from './finetune.service';
import { CreateFinetuneJobDto } from './finetune.dto';
import {
  CurrentPrincipal,
  RequireProjectRole,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('finetune')
export class FinetuneController {
  constructor(private readonly finetune: FinetuneService) {}

  @Get('jobs')
  @RequireUser()
  listJobs() {
    return this.finetune.list();
  }

  @Post('jobs')
  @RequireUser()
  @RequireProjectRole('admin')
  createJob(
    @Body() dto: CreateFinetuneJobDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.finetune.create(dto, principal.name);
  }

  @Get('jobs/:id')
  @RequireUser()
  getJob(@Param('id') id: string) {
    return this.finetune.get(id);
  }

  @Post('jobs/:id/cancel')
  @RequireUser()
  @RequireProjectRole('admin')
  cancelJob(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    return this.finetune.cancel(id, principal.name);
  }

  @Delete('jobs/:id')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(204)
  removeJob(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    this.finetune.remove(id, principal.name);
  }

  @Get('models')
  @RequireUser()
  listModels() {
    return this.finetune.listModels();
  }

  @Delete('models/:id')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(204)
  removeModel(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    this.finetune.removeModel(id, principal.name);
  }
}
