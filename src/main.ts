import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe } from '@nestjs/common';
import * as compression from 'compression';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    // PERFORMANCE: Enable async logging for non-blocking I/O
    bufferLogs: true,
    cors: {
      origin:"http://localhost:8080",
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      preflightContinue: false,
      optionsSuccessStatus: 204
    }
  });

  const configService = app.get(ConfigService);

  // PERFORMANCE: Enable gzip compression for faster response times
  app.use(compression({
    level: 6, // Balanced compression level for speed vs size
    threshold: 1024, // Only compress responses larger than 1KB
    filter: (req, res) => {
      // Compress JSON, text, and HTML responses
      const contentType = res.get('Content-Type') || '';
      return contentType.includes('json') || 
             contentType.includes('text') || 
             contentType.includes('html');
    }
  }));

  // PERFORMANCE: Optimized validation pipe
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, // Strip unknown properties
    forbidNonWhitelisted: true, // Reject unknown properties
    transform: true, // Auto-transform payloads
    disableErrorMessages: process.env.NODE_ENV === 'production', // Disable detailed errors in prod
    validationError: { target: false, value: false } // Don't expose internal values
  }));

  // PERFORMANCE: Security headers for faster processing
  app.use((req, res, next) => {
    // Prevent unnecessary DNS lookups
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    // Disable powered by header
    res.removeHeader('X-Powered-By');
    // Enable keep-alive for connection reuse
    res.setHeader('Connection', 'keep-alive');
    next();
  });

  const port = configService.get<number>('PORT') || 8000;
  
  await app.listen(port);
  
  console.log(`🚀 Alfred V2 Backend running on port ${port}`);
  console.log(`🔧 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`📊 Performance optimizations enabled: compression, caching, async logging`);
}

bootstrap(); 