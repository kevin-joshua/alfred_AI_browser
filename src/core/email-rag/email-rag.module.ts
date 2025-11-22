import { Module } from '@nestjs/common';
import { EmailRAGService } from './email-rag.service';
import { EmailRAGController } from './email-rag.controller';
import { OpenAIModule } from '../openai/openai.module';
import { PineconeModule } from '../pinecone/pinecone.module';
import { GmailModule } from '../gmail/gmail.module';
import { CacheModule } from '../cache/cache.module';
import { SupabaseModule } from '../../supabase/supabase.module';

@Module({
  imports: [
    OpenAIModule,
    PineconeModule, 
    GmailModule,
    CacheModule,
    SupabaseModule
  ],
  controllers: [EmailRAGController],
  providers: [EmailRAGService],
  exports: [EmailRAGService],
})
export class EmailRAGModule {} 