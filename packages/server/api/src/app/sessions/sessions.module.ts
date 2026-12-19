import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PiiVault } from '../security/pii-vault';
import { SessionsRepository } from './sessions.repository';

@Global()
@Module({
  providers: [
    {
      provide: PiiVault,
      useFactory: (config: ConfigService) => PiiVault.fromConfig(config),
      inject: [ConfigService],
    },
    SessionsRepository,
  ],
  exports: [SessionsRepository, PiiVault],
})
export class SessionsModule {}
