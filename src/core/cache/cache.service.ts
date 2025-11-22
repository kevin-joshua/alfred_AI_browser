import { Injectable, Logger } from '@nestjs/common';

interface CacheItem {
  value: any;
  expiry: number;
}

@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private cache = new Map<string, CacheItem>();
  private readonly cleanupInterval = 300000; // 5 minutes
  private cleanupTimer: NodeJS.Timeout;

  // PERFORMANCE: Optimized TTL values for different data types
  private readonly TTL_CONFIG = {
    userTokens: 3600000,      // 1 hour for user tokens
    emailData: 1800000,       // 30 minutes for email data
    documents: 900000,        // 15 minutes for document content
    workflows: 600000,        // 10 minutes for workflow states
    chatHistory: 300000,      // 5 minutes for chat history
    default: 600000           // 10 minutes default
  };

  constructor() {
    // PERFORMANCE: Auto-cleanup expired entries
    this.cleanupTimer = setInterval(() => {
      this.performCleanup();
    }, this.cleanupInterval);
  }

  onModuleDestroy() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
    }
  }

  // PERFORMANCE: Smart TTL based on data type
  private getTTL(key: string): number {
    if (key.includes('tokens')) return this.TTL_CONFIG.userTokens;
    if (key.includes('email')) return this.TTL_CONFIG.emailData;
    if (key.includes('doc')) return this.TTL_CONFIG.documents;
    if (key.includes('workflow')) return this.TTL_CONFIG.workflows;
    if (key.includes('chat')) return this.TTL_CONFIG.chatHistory;
    return this.TTL_CONFIG.default;
  }

  // PERFORMANCE: Optimized set operation with smart TTL
  set(key: string, value: any, customTTL?: number): void {
    const ttl = customTTL || this.getTTL(key);
    const expiry = Date.now() + ttl;
    
    this.cache.set(key, { value, expiry });
    
    // OPTIMIZATION: Log only in debug mode to reduce I/O
    if (process.env.NODE_ENV === 'development') {
      this.logger.debug(`Cached item: ${key} (TTL: ${ttl}ms)`);
    }
  }

  // PERFORMANCE: Fast get operation with expiry check
  get(key: string): any {
    const item = this.cache.get(key);
    
    if (!item) {
      return null;
    }
    
    // PERFORMANCE: Quick expiry check
    if (Date.now() > item.expiry) {
      this.cache.delete(key);
      return null;
    }
    
    return item.value;
  }

  // PERFORMANCE: Batch operations for multiple cache operations
  setBatch(items: Array<{ key: string; value: any; ttl?: number }>): void {
    const now = Date.now();
    
    for (const item of items) {
      const ttl = item.ttl || this.getTTL(item.key);
      const expiry = now + ttl;
      this.cache.set(item.key, { value: item.value, expiry });
    }
    
    if (process.env.NODE_ENV === 'development') {
      this.logger.debug(`Batch cached ${items.length} items`);
    }
  }

  getBatch(keys: string[]): Record<string, any> {
    const result: Record<string, any> = {};
    const now = Date.now();
    
    for (const key of keys) {
      const item = this.cache.get(key);
      
      if (item && now <= item.expiry) {
        result[key] = item.value;
      }
    }
    
    return result;
  }

  // PERFORMANCE: Optimized delete operation
  delete(key: string): boolean {
    return this.cache.delete(key);
  }

  // PERFORMANCE: Pattern-based deletion for related data
  deletePattern(pattern: string): number {
    let deletedCount = 0;
    
    for (const key of this.cache.keys()) {
      if (key.includes(pattern)) {
        this.cache.delete(key);
        deletedCount++;
      }
    }
    
    if (deletedCount > 0 && process.env.NODE_ENV === 'development') {
      this.logger.debug(`Deleted ${deletedCount} items matching pattern: ${pattern}`);
    }
    
    return deletedCount;
  }

  // PERFORMANCE: Non-blocking cleanup of expired entries
  private performCleanup(): void {
    const now = Date.now();
    let cleanedCount = 0;
    
    // Use iterator for memory efficient cleanup
    for (const [key, item] of this.cache.entries()) {
      if (now > item.expiry) {
        this.cache.delete(key);
        cleanedCount++;
      }
    }
    
    if (cleanedCount > 0 && process.env.NODE_ENV === 'development') {
      this.logger.debug(`Cleaned up ${cleanedCount} expired cache entries`);
    }
  }

  // PERFORMANCE: Get cache statistics for monitoring
  getStats(): { size: number; memoryUsage: string } {
    const size = this.cache.size;
    const memoryUsage = `${Math.round(JSON.stringify([...this.cache]).length / 1024)} KB`;
    
    return { size, memoryUsage };
  }

  // PERFORMANCE: Specific optimized methods for common operations
  async getUserTokens(userId: string): Promise<any> {
    return this.get(`tokens:${userId}`);
  }

  async setUserTokens(userId: string, tokens: any): Promise<void> {
    this.set(`tokens:${userId}`, tokens, this.TTL_CONFIG.userTokens);
  }

  async getChatHistory(userId: string): Promise<any[]> {
    return this.get(`chat:${userId}`) || [];
  }

  async setChatHistory(userId: string, history: any[]): Promise<void> {
    // OPTIMIZATION: Limit chat history size for memory efficiency
    const limitedHistory = history.slice(-50); // Keep last 50 messages
    this.set(`chat:${userId}`, limitedHistory, this.TTL_CONFIG.chatHistory);
  }

  // PERFORMANCE: AI Response caching for faster repeated queries
  async getAIResponse(cacheKey: string): Promise<any> {
    return this.get(`ai:${cacheKey}`);
  }

  async setAIResponse(cacheKey: string, response: any): Promise<void> {
    // OPTIMIZATION: Cache AI responses for 15 minutes to balance freshness and performance
    this.set(`ai:${cacheKey}`, response, 900000); // 15 minutes
  }

  // PERFORMANCE: Email preview caching for RAG performance
  async getEmailPreview(cacheKey: string): Promise<any> {
    return this.get(`email:preview:${cacheKey}`);
  }

  async setEmailPreview(cacheKey: string, preview: any): Promise<void> {
    // OPTIMIZATION: Cache email previews for 30 minutes
    this.set(`email:preview:${cacheKey}`, preview, this.TTL_CONFIG.emailData);
  }

  // PERFORMANCE: Enhanced cache statistics for monitoring and optimization
  getCacheStats(): { 
    size: number; 
    memoryUsage: string; 
    hitRate?: number;
    categoryBreakdown: Record<string, number>;
    performance: {
      totalRequests: number;
      cacheHits: number;
      cacheMisses: number;
    }
  } {
    const size = this.cache.size;
    const memoryUsage = `${Math.round(JSON.stringify([...this.cache]).length / 1024)} KB`;
    
    // OPTIMIZATION: Category breakdown for better monitoring
    const categoryBreakdown: Record<string, number> = {
      tokens: 0,
      email: 0,
      ai: 0,
      docs: 0,
      workflow: 0,
      chat: 0,
      other: 0
    };

    // Count items by category
    for (const key of this.cache.keys()) {
      if (key.includes('tokens')) categoryBreakdown.tokens++;
      else if (key.includes('email')) categoryBreakdown.email++;
      else if (key.includes('ai:')) categoryBreakdown.ai++;
      else if (key.includes('doc')) categoryBreakdown.docs++;
      else if (key.includes('workflow')) categoryBreakdown.workflow++;
      else if (key.includes('chat')) categoryBreakdown.chat++;
      else categoryBreakdown.other++;
    }

    return { 
      size, 
      memoryUsage,
      categoryBreakdown,
      performance: {
        totalRequests: 0, // This could be enhanced with actual tracking
        cacheHits: 0,
        cacheMisses: 0
      }
    };
  }

  clear(): void {
    this.cache.clear();
    this.logger.log('Cache cleared');
  }
} 