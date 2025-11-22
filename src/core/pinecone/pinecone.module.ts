import { Module } from '@nestjs/common';
import { PineconeService } from './pinecone.service';
import { CacheModule } from '../cache/cache.module';

@Module({
  imports: [CacheModule],
  providers: [PineconeService],
  exports: [PineconeService],
})
export class PineconeModule {} 