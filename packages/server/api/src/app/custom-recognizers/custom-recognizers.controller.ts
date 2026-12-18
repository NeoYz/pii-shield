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
import { CustomRecognizersService } from './custom-recognizers.service';
import {
  CreateCustomRecognizerDto,
  UpdateCustomRecognizerDto,
} from './custom-recognizers.dto';
import {
  CurrentPrincipal,
  RequireProjectRole,
  RequireUser,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

@Controller('custom-recognizers')
export class CustomRecognizersController {
  constructor(private readonly service: CustomRecognizersService) {}

  @Get()
  @RequireUser()
  list() {
    return this.service.list();
  }

  @Post()
  @RequireUser()
  @RequireProjectRole('admin')
  create(
    @Body() dto: CreateCustomRecognizerDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.service.create(dto, principal.name);
  }

  @Put(':id')
  @RequireUser()
  @RequireProjectRole('admin')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCustomRecognizerDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.service.update(id, dto, principal.name);
  }

  @Post(':id')
  @RequireUser()
  @RequireProjectRole('admin')
  updatePost(
    @Param('id') id: string,
    @Body() dto: UpdateCustomRecognizerDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.service.update(id, dto, principal.name);
  }

  @Delete(':id')
  @RequireUser()
  @RequireProjectRole('admin')
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    this.service.remove(id, principal.name);
  }
}
