import { Module } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { ChatService } from './services/chat.service';
import { ResponseParserService } from './services/response-parser.service';
import { WorkflowExecutionService } from './services/workflow-execution.service';
import { PreviewGenerationService } from './services/preview-generation.service';
import { ResponseFormatterService } from './services/response-formatter.service';
import { IntentModule } from '../intent/intent.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { ContextModule } from '../core/context/context.module';
import { AutomationsModule } from '../automations/automations.module';
import { AIModule } from '../ai/ai.module';
import { OrchestratorModule } from '../coordination/orchestrator.module';
import { WorkflowModule } from '../core/workflow/workflow.module';

@Module({
  imports: [
    IntentModule,
    SupabaseModule,
    ContextModule,
    AutomationsModule,
    AIModule,
    OrchestratorModule,
    WorkflowModule,
  ],
  controllers: [ChatController],
  providers: [
    ChatService, 
    ResponseParserService,
    WorkflowExecutionService,
    PreviewGenerationService,
    ResponseFormatterService,
  ],
  exports: [ChatService],
})
export class ChatModule {} 