import { Module } from '@nestjs/common';
import { WorkflowManagerService } from './workflow-manager.service';
import { WorkflowStorageService } from './workflow-storage.service';
import { ResponseFormatterService } from './response-formatter.service';
import { OrchestratorModule } from '../../coordination/orchestrator.module';
import { IntentModule } from '../../intent/intent.module';
import { AutomationsModule } from '../../automations/automations.module';
import { AIModule } from '../../ai/ai.module';
import { ContextModule } from '../context/context.module';
import { AgentsModule } from '../../agents/agents.module';

@Module({
  imports: [
    OrchestratorModule,
    IntentModule,
    AutomationsModule,
    AIModule,
    ContextModule,
    AgentsModule,
  ],
  providers: [
    WorkflowManagerService,
    WorkflowStorageService,
    ResponseFormatterService,
  ],
  exports: [
    WorkflowManagerService,
    WorkflowStorageService,
    ResponseFormatterService,
  ],
})
export class WorkflowModule {}