import { Module } from '@nestjs/common';
import { SheetsService } from './sheets.service';
import { AuthModule } from '../../auth/auth.module';
import { SupabaseModule } from '../../supabase/supabase.module';

@Module({
  imports: [AuthModule, SupabaseModule],
  providers: [SheetsService],
  exports: [SheetsService],
})
export class SheetsModule {} 