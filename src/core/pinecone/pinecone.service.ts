import { Injectable, Logger } from '@nestjs/common';
import { Pinecone } from '@pinecone-database/pinecone';
import { CacheService } from '../cache/cache.service';

interface EmailEmbedding {
  id: string;
  userId: string;
  emailId: string;
  content: string;
  metadata: {
    subject: string;
    from: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    date: string;
    threadId?: string;
    isImportant: boolean;
    hasAttachments: boolean;
    labels: string[];
    // Contextual metadata
    relationshipContext: string;
    temporalContext: string;
    projectContext?: string;
    businessContext?: string;
    sentimentScore?: number;
    urgencyLevel: 'low' | 'medium' | 'high' | 'urgent';
    communicationStyle: 'formal' | 'informal' | 'mixed';
    // Enhanced context
    participants: string[];
    participantRoles: string;
    relatedTopics: string[];
    actionItems?: string[];
    decisions?: string[];
    threadPosition: 'original' | 'reply' | 'forward';
    responsePattern: string;
  };
  contextualPrefix: string;
  embedding: number[];
}

interface SearchResult {
  id: string;
  score: number;
  metadata: any;
  content: string;
  contextualPrefix: string;
}

interface HybridSearchOptions {
  query: string;
  userId: string;
  limit?: number;
  filters?: any;
  includeMetadata?: boolean;
  temporalBoost?: boolean;
  relationshipBoost?: boolean;
  useHybridSearch?: boolean;
  queryType?: 'semantic' | 'lexical' | 'hybrid' | 'analytical';
}

@Injectable()
export class PineconeService {
  private readonly logger = new Logger(PineconeService.name);
  private pinecone: Pinecone;
  private index: any;

  constructor(private readonly cacheService: CacheService) {
    this.initializePinecone();
  }

  private async initializePinecone(): Promise<void> {
    try {
      this.pinecone = new Pinecone({
        apiKey: process.env.PINECONE_API_KEY,
      });

      this.index = this.pinecone.index(process.env.PINECONE_INDEX_NAME);
      
      this.logger.log('[PINECONE] Initialized successfully');
    } catch (error) {
      this.logger.error('[PINECONE] Initialization failed:', error);
      throw error;
    }
  }

  /**
   * ADVANCED: Upsert email with contextual enrichment
   */
  async upsertEmailEmbedding(emailData: EmailEmbedding): Promise<void> {
    try {
      this.logger.debug('[PINECONE] Upserting email embedding:', {
        emailId: emailData.emailId,
        userId: emailData.userId,
        hasContextualPrefix: !!emailData.contextualPrefix
      });

      const record = {
        id: `${emailData.userId}_${emailData.emailId}`,
        values: emailData.embedding,
        metadata: {
          ...emailData.metadata,
          userId: emailData.userId,
          emailId: emailData.emailId,
          content: emailData.content,
          contextualPrefix: emailData.contextualPrefix,
          // Enhanced search fields
          searchableText: `${emailData.contextualPrefix} ${emailData.content}`,
          fullContext: `${emailData.contextualPrefix} ${emailData.metadata.subject} ${emailData.content}`,
          timestamp: Date.now(),
          embedTimestamp: new Date().toISOString()
        }
      };

      await this.index.upsert([record]);
      
      this.logger.debug('[PINECONE] Email embedding upserted successfully');
    } catch (error) {
      this.logger.error('[PINECONE] Failed to upsert email embedding:', error);
      throw error;
    }
  }

  /**
   * ADVANCED: Multi-stage hybrid search with contextual ranking
   */
  async hybridSearch(options: HybridSearchOptions): Promise<SearchResult[]> {
    const startTime = Date.now();
    
    try {
      this.logger.debug('[PINECONE] Performing hybrid search:', {
        query: options.query.substring(0, 100),
        queryType: options.queryType,
        userId: options.userId,
        useHybridSearch: options.useHybridSearch
      });

      // Check cache first
      const cacheKey = `hybrid_search_${options.userId}_${Buffer.from(options.query).toString('base64').slice(0, 50)}`;
      const cachedResults = await this.cacheService.getEmailPreview(cacheKey);
      if (cachedResults) {
        this.logger.debug('[PINECONE] Using cached search results');
        return cachedResults;
      }

      const baseFilter = {
        userId: { $eq: options.userId }
      };

      // Apply additional filters
      const filter = options.filters ? { ...baseFilter, ...options.filters } : baseFilter;

      const searchResults = await this.index.query({
        filter,
        topK: options.limit || 20,
        includeMetadata: options.includeMetadata !== false,
        includeValues: false
      });

      // Process and enrich results
      const processedResults = await this.processSearchResults(searchResults, options);

      // Cache results
      await this.cacheService.setEmailPreview(cacheKey, processedResults);

      const searchTime = Date.now() - startTime;
      this.logger.debug('[PINECONE] Hybrid search completed:', {
        resultCount: processedResults.length,
        searchTime: `${searchTime}ms`,
        queryType: options.queryType
      });

      return processedResults;

    } catch (error) {
      this.logger.error('[PINECONE] Hybrid search failed:', error);
      throw error;
    }
  }

  /**
   * ADVANCED: Semantic search with query embedding
   */
  async semanticSearch(
    queryEmbedding: number[],
    userId: string,
    options: {
      limit?: number;
      filters?: any;
      temporalBoost?: boolean;
      relationshipBoost?: boolean;
    } = {}
  ): Promise<SearchResult[]> {
    try {
      this.logger.debug('[PINECONE] Performing semantic search:', {
        userId,
        embeddingDimensions: queryEmbedding.length,
        limit: options.limit
      });

      const filter = {
        userId: { $eq: userId },
        ...options.filters
      };

      const searchResults = await this.index.query({
        vector: queryEmbedding,
        filter,
        topK: options.limit || 10,
        includeMetadata: true,
        includeValues: false
      });

      return this.processSearchResults(searchResults, { 
        userId, 
        query: '',
        temporalBoost: options.temporalBoost,
        relationshipBoost: options.relationshipBoost
      });

    } catch (error) {
      this.logger.error('[PINECONE] Semantic search failed:', error);
      throw error;
    }
  }

  /**
   * Process and rank search results with contextual intelligence
   */
  private async processSearchResults(results: any, options: HybridSearchOptions): Promise<SearchResult[]> {
    const processedResults: SearchResult[] = results.matches.map((match: any) => ({
      id: match.id,
      score: match.score,
      metadata: match.metadata,
      content: match.metadata?.content || '',
      contextualPrefix: match.metadata?.contextualPrefix || ''
    }));

    // Apply contextual ranking boosts
    if (options.temporalBoost) {
      this.applyTemporalBoost(processedResults);
    }

    if (options.relationshipBoost) {
      this.applyRelationshipBoost(processedResults, options.userId);
    }

    // Re-sort by adjusted scores
    processedResults.sort((a, b) => b.score - a.score);

    return processedResults;
  }

  /**
   * Apply temporal relevance boosting
   */
  private applyTemporalBoost(results: SearchResult[]): void {
    const now = Date.now();
    const oneWeekMs = 7 * 24 * 60 * 60 * 1000;
    const oneMonthMs = 30 * 24 * 60 * 60 * 1000;

    results.forEach(result => {
      const emailDate = new Date(result.metadata.date).getTime();
      const ageMs = now - emailDate;

      let temporalBoost = 1.0;
      if (ageMs < oneWeekMs) {
        temporalBoost = 1.2; // 20% boost for recent emails
      } else if (ageMs < oneMonthMs) {
        temporalBoost = 1.1; // 10% boost for last month
      }

      result.score *= temporalBoost;
    });
  }

  /**
   * Apply relationship importance boosting
   */
  private applyRelationshipBoost(results: SearchResult[], userId: string): void {
    results.forEach(result => {
      let relationshipBoost = 1.0;

      // Boost based on email importance
      if (result.metadata.isImportant) {
        relationshipBoost *= 1.15;
      }

      // Boost based on urgency
      const urgencyBoosts = {
        'urgent': 1.3,
        'high': 1.2,
        'medium': 1.1,
        'low': 1.0
      };
      relationshipBoost *= urgencyBoosts[result.metadata.urgencyLevel] || 1.0;

      // Boost based on thread position
      if (result.metadata.threadPosition === 'original') {
        relationshipBoost *= 1.1;
      }

      result.score *= relationshipBoost;
    });
  }

  /**
   * Batch upsert for bulk operations
   */
  async batchUpsertEmails(emailEmbeddings: EmailEmbedding[]): Promise<void> {
    try {
      this.logger.debug('[PINECONE] Batch upserting emails:', {
        count: emailEmbeddings.length
      });

      const records = emailEmbeddings.map(email => ({
        id: `${email.userId}_${email.emailId}`,
        values: email.embedding,
        metadata: {
          ...email.metadata,
          userId: email.userId,
          emailId: email.emailId,
          content: email.content,
          contextualPrefix: email.contextualPrefix,
          searchableText: `${email.contextualPrefix} ${email.content}`,
          fullContext: `${email.contextualPrefix} ${email.metadata.subject} ${email.content}`,
          timestamp: Date.now(),
          embedTimestamp: new Date().toISOString()
        }
      }));

      // Process in batches of 100 (Pinecone limit)
      const batchSize = 100;
      for (let i = 0; i < records.length; i += batchSize) {
        const batch = records.slice(i, i + batchSize);
        await this.index.upsert(batch);
        
        this.logger.debug('[PINECONE] Batch processed:', {
          batchNumber: Math.floor(i / batchSize) + 1,
          batchSize: batch.length
        });
      }

      this.logger.log('[PINECONE] Batch upsert completed successfully');
    } catch (error) {
      this.logger.error('[PINECONE] Batch upsert failed:', error);
      throw error;
    }
  }

  /**
   * Delete all embeddings for a user
   */
  async deleteUserEmbeddings(userId: string): Promise<void> {
    try {
      this.logger.debug('[PINECONE] Deleting all embeddings for user:', { userId });

      // Delete by user filter
      await this.index.deleteMany({
        userId: { $eq: userId }
      });

      this.logger.log('[PINECONE] User embeddings deleted successfully');
    } catch (error) {
      this.logger.error('[PINECONE] Failed to delete user embeddings:', error);
      throw error;
    }
  }

  /**
   * Delete specific email embedding
   */
  async deleteEmailEmbedding(userId: string, emailId: string): Promise<void> {
    try {
      const id = `${userId}_${emailId}`;
      await this.index.deleteOne(id);
      
      this.logger.debug('[PINECONE] Email embedding deleted:', { userId, emailId });
    } catch (error) {
      this.logger.error('[PINECONE] Failed to delete email embedding:', error);
      throw error;
    }
  }

  /**
   * Get embedding statistics for a user
   */
  async getUserEmbeddingStats(userId: string): Promise<any> {
    try {
      const stats = await this.index.describeIndexStats({
        filter: { userId: { $eq: userId } }
      });

      return {
        totalVectors: stats.totalVectorCount,
        dimension: stats.dimension,
        indexFullness: stats.indexFullness,
        userId
      };
    } catch (error) {
      this.logger.error('[PINECONE] Failed to get user stats:', error);
      throw error;
    }
  }

  /**
   * Search by email thread
   */
  async searchByThread(threadId: string, userId: string): Promise<SearchResult[]> {
    try {
      return await this.hybridSearch({
        query: '',
        userId,
        filters: {
          threadId: { $eq: threadId }
        },
        queryType: 'lexical'
      });
    } catch (error) {
      this.logger.error('[PINECONE] Thread search failed:', error);
      throw error;
    }
  }

  /**
   * Search by date range
   */
  async searchByDateRange(
    userId: string,
    startDate: string,
    endDate: string,
    limit: number = 50
  ): Promise<SearchResult[]> {
    try {
      return await this.hybridSearch({
        query: '',
        userId,
        limit,
        filters: {
          date: {
            $gte: startDate,
            $lte: endDate
          }
        },
        queryType: 'lexical',
        temporalBoost: true
      });
    } catch (error) {
      this.logger.error('[PINECONE] Date range search failed:', error);
      throw error;
    }
  }

  /**
   * Get health status
   */
  async getHealthStatus(): Promise<any> {
    try {
      const stats = await this.index.describeIndexStats();
      return {
        status: 'healthy',
        totalVectors: stats.totalVectorCount,
        dimension: stats.dimension,
        indexFullness: stats.indexFullness,
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      this.logger.error('[PINECONE] Health check failed:', error);
      return {
        status: 'unhealthy',
        error: error.message,
        timestamp: new Date().toISOString()
      };
    }
  }
} 