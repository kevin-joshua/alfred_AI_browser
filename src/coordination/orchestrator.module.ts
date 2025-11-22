import { Module } from '@nestjs/common';
import { OrchestratorService } from './orchestrator.service';
import { WorkflowPlannerService } from './workflow-planner.service';
import { PerformanceOptimizerService } from './performance-optimizer.service';
import { WorkflowEngine } from '../workflows/engine/workflow.engine';
import { AgentRegistry } from '../agents/registry/agent.registry';
import { EmailAgent } from '../agents/email/email.agent';
import { CalendarAgent } from '../agents/calendar/calendar.agent';
import { DocsAgent } from '../agents/docs/docs.agent';
import { SheetsAgent } from '../agents/sheets/sheets.agent';
import { SlidesAgent } from '../agents/slides/slides.agent';
import { AIModule } from '../ai/ai.module';
import { CoreModule } from '../core/core.module';
import { AutomationsModule } from '../automations/automations.module';
import { IntentModule } from '../intent/intent.module';
@Module({
  imports: [AIModule, CoreModule, AutomationsModule, IntentModule],
  providers: [
    OrchestratorService,
    WorkflowPlannerService,
    PerformanceOptimizerService,
    WorkflowEngine,
    AgentRegistry,
    EmailAgent,
    CalendarAgent,
    DocsAgent,
    SheetsAgent,
    SlidesAgent,
  ],
  exports: [OrchestratorService, AgentRegistry],
})
export class OrchestratorModule {
  constructor(
    private readonly agentRegistry: AgentRegistry,
    private readonly emailAgent: EmailAgent,
    private readonly calendarAgent: CalendarAgent,
    private readonly docsAgent: DocsAgent,
    private readonly sheetsAgent: SheetsAgent,
    private readonly slidesAgent: SlidesAgent,
  ) {
    // Register all agents
    this.agentRegistry.registerAgent(emailAgent);
    this.agentRegistry.registerAgent(calendarAgent);
    this.agentRegistry.registerAgent(docsAgent);
    this.agentRegistry.registerAgent(sheetsAgent);
    this.agentRegistry.registerAgent(slidesAgent);
  }
}