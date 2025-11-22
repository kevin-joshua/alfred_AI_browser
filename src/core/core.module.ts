import { Module } from '@nestjs/common';
import { OpenAIModule } from './openai/openai.module';
import { GmailModule } from './gmail/gmail.module';
import { CalendarModule } from './calendar/calendar.module';
import { DocsModule } from './docs/docs.module';
import { SheetsModule } from './sheets/sheets.module';
import { SlidesModule } from './slides/slides.module';
import { CacheModule } from './cache/cache.module';
import { PineconeModule } from './pinecone/pinecone.module';
import { EmailRAGModule } from './email-rag/email-rag.module';
import { ContextModule } from './context/context.module';

@Module({
  imports: [
    OpenAIModule, 
    GmailModule, 
    CalendarModule,
    DocsModule,
    SheetsModule,
    SlidesModule,
    CacheModule,
    PineconeModule,
    EmailRAGModule,
    ContextModule
  ],
  exports: [
    OpenAIModule, 
    GmailModule, 
    CalendarModule,
    DocsModule,
    SheetsModule,
    SlidesModule,
    CacheModule,
    PineconeModule,
    EmailRAGModule,
    ContextModule
  ],
})
export class CoreModule {} 