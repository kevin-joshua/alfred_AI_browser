import { Module } from '@nestjs/common';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { CalendarModule } from '../core/calendar/calendar.module';
import { GmailModule } from '../core/gmail/gmail.module';
import { EmailRAGModule } from '../core/email-rag/email-rag.module';
import { AIModule } from '../ai/ai.module';
import { SupabaseModule } from '../supabase/supabase.module';

@Module({
  imports: [
    CalendarModule,
    GmailModule,
    EmailRAGModule,
    AIModule,
    SupabaseModule
  ],
  controllers: [InboxController],
  providers: [InboxService],
  exports: [InboxService]
})
export class InboxModule {}