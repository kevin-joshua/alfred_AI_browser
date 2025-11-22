import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { CoreModule } from './core/core.module';
import { AutomationsModule } from './automations/automations.module';
import { OrchestratorModule } from './coordination/orchestrator.module';
import { IntentModule } from './intent/intent.module';
import { HistoryModule } from './history/history.module';
import { AIModule } from './ai/ai.module';
import { InboxModule } from './inbox/inbox.module';

@Module({
  imports: [
    // PERFORMANCE: Optimized config loading with caching
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true, // Enable configuration caching for faster access
      expandVariables: true,
      envFilePath: ['.env.local', '.env'],
    }),
    
    // PERFORMANCE: Core modules loaded first for better dependency resolution
    CoreModule, // Contains optimized cache, OpenAI, and other core services
    
    // PERFORMANCE: Feature modules loaded in order of importance
    AuthModule,
    ChatModule,
    AutomationsModule,
    OrchestratorModule,
    IntentModule,
    HistoryModule,
    AIModule,
    InboxModule,
  ],
  controllers: [],
  providers: [
    // PERFORMANCE: Global performance monitoring can be added here
    // {
    //   provide: 'PERFORMANCE_MONITOR',
    //   useFactory: () => {
    //     return {
    //       startTime: Date.now(),
    //       requests: 0,
    //       responses: 0
    //     };
    //   }
    // }
  ],
})
export class AppModule {
  constructor() {
    // PERFORMANCE: Log startup optimization info
    console.log('🚀 Alfred V2 App Module initialized with performance optimizations');
    console.log('📊 Features enabled: async logging, smart caching, compression');
  }
} 