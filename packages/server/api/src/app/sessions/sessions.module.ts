import { Global, Module } from '@nestjs/common';
import { SessionsRepository } from './sessions.repository';

@Global()
@Module({
  providers: [SessionsRepository],
  exports: [SessionsRepository],
})
export class SessionsModule {}
