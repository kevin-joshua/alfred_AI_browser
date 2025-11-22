import { Module } from '@nestjs/common';
import { DocsService } from './docs.service';
import { AuthModule } from '../../auth/auth.module';
import { SupabaseModule } from '../../supabase/supabase.module';

@Module({
  imports: [AuthModule, SupabaseModule],
  providers: [DocsService],
  exports: [DocsService],
})
export class DocsModule {} 