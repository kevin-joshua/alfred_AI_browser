import { Module } from '@nestjs/common';
import { GmailService } from './gmail.service';
import { AuthModule } from '../../auth/auth.module';
import { SupabaseModule } from '../../supabase/supabase.module';

@Module({
  imports: [AuthModule, SupabaseModule],
  providers: [GmailService],
  exports: [GmailService],
})
export class GmailModule {} 