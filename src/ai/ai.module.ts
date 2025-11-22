import { Module } from '@nestjs/common';
import { AIService } from './ai.service';
import { IntentDetectorService } from './intent-detector';
import { OpenAIModule } from '../core/openai/openai.module';
import { CacheModule } from '../core/cache/cache.module';

@Module({
  imports: [OpenAIModule, CacheModule],
  providers: [AIService, IntentDetectorService],
  exports: [AIService, IntentDetectorService, OpenAIModule],
})
export class AIModule {} 