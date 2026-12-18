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
import { RecognizerRegistryService } from './recognizer-registry.service';
import { UpdateRecognizerOverrideDto } from './recognizer-registry.dto';
import {
  CurrentPrincipal,
  RequireProjectRole,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('recognizers')
export class RecognizerRegistryController {
  constructor(private readonly registry: RecognizerRegistryService) {}

  @Get()
  @RequireUser()
  list() {
    return this.registry.list();
  }

  @Put(':name')
  @RequireUser()
  @RequireProjectRole('admin')
  update(
    @Param('name') name: string,
    @Body() dto: UpdateRecognizerOverrideDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.registry.update(name, dto, principal.name);
  }

  @Post(':name')
  @RequireUser()
  @RequireProjectRole('admin')
  updatePost(
    @Param('name') name: string,
    @Body() dto: UpdateRecognizerOverrideDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.registry.update(name, dto, principal.name);
  }

  @Delete(':name')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(204)
  reset(@Param('name') name: string, @CurrentPrincipal() principal: Principal) {
    this.registry.reset(name, principal.name);
  }
}
