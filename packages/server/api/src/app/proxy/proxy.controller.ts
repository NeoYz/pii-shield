import { Body, Controller, Post } from '@nestjs/common';
import { ProxyService } from './proxy.service';
import { ProxyChatDto, ProxyToolResultDto } from './proxy.dto';
import {
  CurrentPrincipal,
  RequireUser,
  RequireScopes,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';
import { authorizedAppId } from '../auth/app-binding';

@Controller('proxy')
@RequireScopes('proxy:use')
export class ProxyController {
  constructor(private readonly proxy: ProxyService) {}

  @Post('chat')
  @RequireUser()
  chat(@Body() dto: ProxyChatDto, @CurrentPrincipal() principal: Principal) {
    return this.proxy.chat({
      ...dto,
      appId: authorizedAppId(principal, dto.appId),
    });
  }

  @Post('tool-result')
  @RequireUser()
  toolResult(
    @Body() dto: ProxyToolResultDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.proxy.toolResult({
      ...dto,
      appId: authorizedAppId(principal, dto.appId),
    });
  }
}
