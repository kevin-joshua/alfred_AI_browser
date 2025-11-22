import { Module } from '@nestjs/common';
import { CalendarAPIService } from './calendar.service';
import { AuthModule } from '../../auth/auth.module';
import { SupabaseModule } from '../../supabase/supabase.module';

@Module({
  imports: [AuthModule, SupabaseModule],
  providers: [CalendarAPIService],
  exports: [CalendarAPIService],
})
export class CalendarModule {} 