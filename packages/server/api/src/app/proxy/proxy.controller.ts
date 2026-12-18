import { Body, Controller, Post } from '@nestjs/common';
import { ProxyService } from './proxy.service';
import { ProxyChatDto, ProxyToolResultDto } from './proxy.dto';
import { RequireUser } from '../auth/auth.decorators';

@Controller('proxy')
export class ProxyController {
  constructor(private readonly proxy: ProxyService) {}

  @Post('chat')
  @RequireUser()
  chat(@Body() dto: ProxyChatDto) {
    return this.proxy.chat(dto);
  }

  @Post('tool-result')
  @RequireUser()
  toolResult(@Body() dto: ProxyToolResultDto) {
    return this.proxy.toolResult(dto);
  }
}
