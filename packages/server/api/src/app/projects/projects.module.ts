import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ProjectsController } from './projects.controller';
import { ProjectsRepository } from './projects.repository';
import { ProjectsService } from './projects.service';
import { TenantService } from './tenant.service';
import { TenantInterceptor } from './tenant.interceptor';

@Global()
@Module({
  controllers: [ProjectsController],
  providers: [
    ProjectsRepository,
    ProjectsService,
    TenantService,
    { provide: APP_INTERCEPTOR, useClass: TenantInterceptor },
  ],
  exports: [ProjectsRepository, ProjectsService, TenantService],
})
export class ProjectsModule {}
