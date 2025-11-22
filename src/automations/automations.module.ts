import { Module, forwardRef } from '@nestjs/common';
import { EmailService } from './email.service';
import { CalendarService } from './calendar.service';
import { ChatService } from './chat.service';
import { DocsAutomationService } from './docs.service';
import { SheetsAutomationService } from './sheets.service';
import { SlidesAutomationService } from './slides.service';
import { AutomationRegistry } from './registry';
import { AIModule } from '../ai/ai.module';
import { GmailModule } from '../core/gmail/gmail.module';
import { CalendarModule } from '../core/calendar/calendar.module';
import { DocsModule } from '../core/docs/docs.module';
import { SheetsModule } from '../core/sheets/sheets.module';
import { SlidesModule } from '../core/slides/slides.module';
import { EmailRAGModule } from '../core/email-rag/email-rag.module';
import { HistoryModule } from '../history/history.module';
import { SupabaseModule } from '../supabase/supabase.module';

@Module({
  imports: [
    AIModule,
    GmailModule,
    CalendarModule,
    DocsModule,
    SheetsModule,
    SlidesModule,
    EmailRAGModule,
    HistoryModule,
    SupabaseModule
  ],
  providers: [
    EmailService,
    CalendarService,
    ChatService,
    DocsAutomationService,
    SheetsAutomationService,
    SlidesAutomationService,
    {
      provide: AutomationRegistry,
      useClass: AutomationRegistry,
    },
  ],
  exports: [
    EmailService, 
    CalendarService, 
    ChatService,
    DocsAutomationService,
    SheetsAutomationService,
    SlidesAutomationService,
    AutomationRegistry
  ],
})
export class AutomationsModule {} 