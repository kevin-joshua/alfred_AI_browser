import { Module } from '@nestjs/common';
import { IntentService } from './intent.service';
import { AIModule } from '../ai/ai.module';
import { AutomationsModule } from '../automations/automations.module';
import { ContextModule } from '../core/context/context.module';

@Module({
  imports: [
    AIModule,
    AutomationsModule,
    ContextModule,
  ],
  providers: [IntentService],
  exports: [IntentService],
})
export class IntentModule {} 