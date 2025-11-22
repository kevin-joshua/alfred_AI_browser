import { Module } from '@nestjs/common';
import { SlidesService } from './slides.service';
import { AuthModule } from '../../auth/auth.module';
import { SupabaseModule } from '../../supabase/supabase.module';

@Module({
  imports: [AuthModule, SupabaseModule],
  providers: [SlidesService],
  exports: [SlidesService],
})
export class SlidesModule {} 