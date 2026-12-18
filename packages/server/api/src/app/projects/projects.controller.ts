import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { AddProjectMemberDto, CreateProjectDto } from './projects.dto';
import {
  CurrentPrincipal,
  RequireAdmin,
  RequirePlatformAdmin,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @RequireUser()
  list(@CurrentPrincipal() principal: Principal) {
    return this.projects.list(principal);
  }

  @Post()
  @RequirePlatformAdmin()
  create(
    @Body() dto: CreateProjectDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.projects.create(dto, principal);
  }

  @Get(':id')
  @RequireUser()
  get(@Param('id') id: string) {
    return this.projects.get(id);
  }

  @Get(':id/members')
  @RequireAdmin()
  members(@Param('id') id: string) {
    return this.projects.listMembers(id);
  }

  @Post(':id/members')
  @RequirePlatformAdmin()
  addMember(
    @Param('id') id: string,
    @Body() dto: AddProjectMemberDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.projects.addMember(id, dto, principal.name);
  }

  @Get(':id/export')
  @RequirePlatformAdmin()
  exportData(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.projects.exportData(id, principal.name);
  }

  @Delete(':id/data')
  @RequirePlatformAdmin()
  deleteData(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.projects.deleteData(id, principal.name);
  }

  @Delete(':id/members/:userId')
  @RequirePlatformAdmin()
  @HttpCode(204)
  removeMember(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    this.projects.removeMember(id, userId, principal.name);
  }
}
