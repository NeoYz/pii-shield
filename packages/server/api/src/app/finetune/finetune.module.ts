import { Module } from '@nestjs/common';
import { FinetuneController } from './finetune.controller';
import { FinetuneRepository } from './finetune.repository';
import { FinetuneService } from './finetune.service';

@Module({
  controllers: [FinetuneController],
  providers: [FinetuneRepository, FinetuneService],
})
export class FinetuneModule {}
