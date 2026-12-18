import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto, UpdateRoleDto, UpdateStatusDto } from './users.dto';
import {
  CurrentPrincipal,
  RequireAdmin,
  RequirePlatformAdmin,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequireAdmin()
  list() {
    return this.users.list();
  }

  @Post()
  @RequirePlatformAdmin()
  create(@Body() dto: CreateUserDto, @CurrentPrincipal() principal: Principal) {
    return this.users.create(dto, principal.name);
  }

  @Post(':id/role')
  @RequirePlatformAdmin()
  updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.users.updateRole(id, dto.role, principal.name);
  }

  @Post(':id/status')
  @RequirePlatformAdmin()
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateStatusDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.users.updateStatus(id, dto.status, principal.name);
  }

  @Delete(':id')
  @RequirePlatformAdmin()
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    this.users.remove(id, principal.name);
  }
}
