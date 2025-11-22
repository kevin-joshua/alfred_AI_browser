import { Module } from '@nestjs/common';
import { EmailAgent } from './email/email.agent';
import { CalendarAgent } from './calendar.agent';
import { DocsAgent } from './docs/docs.agent';
import { SheetsAgent } from './sheets.agent';
import { SlidesAgent } from './slides.agent';
import { AgentService } from './agent.service';

// Import required modules
import { GmailModule } from '../core/gmail/gmail.module';
import { AIModule } from '../ai/ai.module';
import { AutomationsModule } from '../automations/automations.module';
import { ContextModule } from '../core/context/context.module';
import { DocsModule } from '../core/docs/docs.module';
import { EmailRAGModule } from '../core/email-rag/email-rag.module';

@Module({
  imports: [
    GmailModule,
    AIModule,
    AutomationsModule,
    ContextModule,
    DocsModule,
    EmailRAGModule,
  ],
  providers: [
    EmailAgent,
    CalendarAgent,
    DocsAgent,
    SheetsAgent,
    SlidesAgent,
    AgentService,
  ],
  exports: [
    EmailAgent,
    CalendarAgent,
    DocsAgent,
    SheetsAgent,
    SlidesAgent,
    AgentService,
  ],
})
export class AgentsModule {}