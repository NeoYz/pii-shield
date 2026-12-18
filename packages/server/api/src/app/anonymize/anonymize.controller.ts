import { Body, Controller, Headers, Post } from '@nestjs/common';
import { AnonymizeService } from './anonymize.service';
import { AnonymizeDto, DeanonymizeDto, DetectDto } from './anonymize.dto';
import { RequireUser } from '../auth/auth.decorators';

@Controller()
export class AnonymizeController {
  constructor(private readonly anonymizeService: AnonymizeService) {}

  @Post('anonymize_unique')
  @RequireUser()
  anonymize(@Body() dto: AnonymizeDto, @Headers('x-app-id') appId?: string) {
    return this.anonymizeService.anonymize(dto, appId);
  }

  @Post('deanonymize')
  @RequireUser()
  deanonymize(
    @Body() dto: DeanonymizeDto,
    @Headers('x-app-id') appId?: string,
  ) {
    return this.anonymizeService.deanonymize(dto, appId);
  }

  /** Detect-only helper used by the admin playground. */
  @Post('detect')
  @RequireUser()
  detect(@Body() dto: DetectDto, @Headers('x-app-id') appId?: string) {
    return this.anonymizeService.detect(dto, appId);
  }
}
