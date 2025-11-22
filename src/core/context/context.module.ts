import { Module } from '@nestjs/common';
import { ContextService } from './context.service';
import { EnhancedContextService } from './enhanced-context.service';
import { OpenAIModule } from '../openai/openai.module';

@Module({
  imports: [OpenAIModule],
  providers: [ContextService, EnhancedContextService],
  exports: [ContextService, EnhancedContextService],
})
export class ContextModule {} 