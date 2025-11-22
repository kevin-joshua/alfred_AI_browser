import { Injectable, Logger } from '@nestjs/common';
import { getSupabase } from '../../supabase/supabase.client';

export interface ContextEntry {
  id: string;
  stepId: string;
  workflowId?: string;
  type: 'rag_response' | 'agent_result' | 'user_input' | 'system_message';
  source: string; // Which service/agent generated this
  data: any; // Full data object
  summary: string; // Human readable summary
  metadata: {
    timestamp: string;
    userId: string;
    references?: string[]; // References to other context entries
    tags?: string[]; // Searchable tags
    compressed?: boolean;
    originalSize?: number;
  };
  searchableContent?: string; // Optimized for retrieval
}

export interface ContextQuery {
  workflowId?: string;
  stepId?: string;
  userId: string;
  type?: ContextEntry['type'];
  source?: string;
  tags?: string[];
  limit?: number;
  includeReferences?: boolean;
}

export interface ContextReference {
  contextId: string;
  stepId: string;
  type: 'depends_on' | 'references' | 'derived_from';
  relevanceScore?: number;
}

@Injectable()
export class EnhancedContextService {
  private readonly logger = new Logger(EnhancedContextService.name);
  private readonly supabase = getSupabase();
  private contextCache = new Map<string, ContextEntry>();
  
  constructor() {
    // Initialize context cache cleanup
    this.startCacheCleanup();
  }

  /**
   * Store rich context from RAG responses, agent results, etc.
   */
  async storeContext(entry: Omit<ContextEntry, 'id' | 'metadata'> & { 
    metadata: Partial<ContextEntry['metadata']> & { userId: string } 
  }): Promise<string> {
    try {
      const contextId = `ctx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      
      const fullEntry: ContextEntry = {
        ...entry,
        id: contextId,
        metadata: {
          timestamp: new Date().toISOString(),
          ...entry.metadata
        }
      };

      // Generate searchable content for better retrieval
      if (!fullEntry.searchableContent) {
        fullEntry.searchableContent = this.generateSearchableContent(fullEntry);
      }

      // Store in database with compression for large objects
      const compressedEntry = this.compressLargeContext(fullEntry);
      
      const { error } = await this.supabase
        .from('enhanced_context')
        .insert({
          id: contextId,
          step_id: fullEntry.stepId,
          workflow_id: fullEntry.workflowId,
          type: fullEntry.type,
          source: fullEntry.source,
          data: compressedEntry.data,
          summary: fullEntry.summary,
          metadata: compressedEntry.metadata,
          searchable_content: fullEntry.searchableContent,
          user_id: fullEntry.metadata.userId
        });

      if (error) {
        this.logger.error('[ENHANCED-CONTEXT] Error storing context:', error);
        throw error;
      }

      // Cache for immediate access
      this.contextCache.set(contextId, compressedEntry);
      
      this.logger.debug('[ENHANCED-CONTEXT] Stored context entry:', {
        contextId,
        type: fullEntry.type,
        source: fullEntry.source,
        stepId: fullEntry.stepId,
        dataSize: JSON.stringify(fullEntry.data).length,
        compressed: compressedEntry.metadata.compressed
      });

      return contextId;
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Failed to store context:', error);
      throw error;
    }
  }

  /**
   * Retrieve context with smart decompression and reference resolution
   */
  async getContext(contextId: string, includeReferences = true): Promise<ContextEntry | null> {
    try {
      // Check cache first
      if (this.contextCache.has(contextId)) {
        const cached = this.contextCache.get(contextId);
        return includeReferences ? await this.resolveReferences(cached) : cached;
      }

      // Fetch from database
      const { data, error } = await this.supabase
        .from('enhanced_context')
        .select('*')
        .eq('id', contextId)
        .single();

      if (error || !data) {
        this.logger.warn('[ENHANCED-CONTEXT] Context not found:', contextId);
        return null;
      }

      const entry: ContextEntry = {
        id: data.id,
        stepId: data.step_id,
        workflowId: data.workflow_id,
        type: data.type,
        source: data.source,
        data: data.data,
        summary: data.summary,
        metadata: data.metadata,
        searchableContent: data.searchable_content
      };

      // Decompress if needed
      const decompressed = this.decompressContext(entry);
      
      // Cache for future access
      this.contextCache.set(contextId, decompressed);

      return includeReferences ? await this.resolveReferences(decompressed) : decompressed;
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Error retrieving context:', error);
      return null;
    }
  }

  /**
   * Query contexts based on various criteria
   */
  async queryContexts(query: ContextQuery): Promise<ContextEntry[]> {
    try {
      let dbQuery = this.supabase
        .from('enhanced_context')
        .select('*')
        .eq('user_id', query.userId);

      if (query.workflowId) dbQuery = dbQuery.eq('workflow_id', query.workflowId);
      if (query.stepId) dbQuery = dbQuery.eq('step_id', query.stepId);
      if (query.type) dbQuery = dbQuery.eq('type', query.type);
      if (query.source) dbQuery = dbQuery.eq('source', query.source);
      
      if (query.tags && query.tags.length > 0) {
        // Use JSONB containment for tags
        dbQuery = dbQuery.contains('metadata->tags', query.tags);
      }

      const { data, error } = await dbQuery
        .order('metadata->timestamp', { ascending: false })
        .limit(query.limit || 50);

      if (error) {
        this.logger.error('[ENHANCED-CONTEXT] Error querying contexts:', error);
        return [];
      }

      const contexts: ContextEntry[] = (data || []).map(d => ({
        id: d.id,
        stepId: d.step_id,
        workflowId: d.workflow_id,
        type: d.type,
        source: d.source,
        data: d.data,
        summary: d.summary,
        metadata: d.metadata,
        searchableContent: d.searchable_content
      }));

      // Decompress contexts
      const decompressed = contexts.map(ctx => this.decompressContext(ctx));

      // Resolve references if requested
      if (query.includeReferences) {
        return await Promise.all(decompressed.map(ctx => this.resolveReferences(ctx)));
      }

      return decompressed;
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Error in query contexts:', error);
      return [];
    }
  }

  /**
   * Get context chain for a workflow step (all dependencies)
   */
  async getContextChain(stepId: string, userId: string): Promise<ContextEntry[]> {
    try {
      const contexts = await this.queryContexts({
        stepId,
        userId,
        includeReferences: true
      });

      // Build dependency chain
      const chain = new Map<string, ContextEntry>();
      const visited = new Set<string>();

      const buildChain = async (contextId: string) => {
        if (visited.has(contextId)) return;
        visited.add(contextId);

        const context = await this.getContext(contextId, false);
        if (!context) return;

        chain.set(contextId, context);

        // Follow references
        if (context.metadata.references) {
          for (const refId of context.metadata.references) {
            await buildChain(refId);
          }
        }
      };

      for (const context of contexts) {
        await buildChain(context.id);
      }

      return Array.from(chain.values()).sort((a, b) => 
        new Date(a.metadata.timestamp).getTime() - new Date(b.metadata.timestamp).getTime()
      );
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Error building context chain:', error);
      return [];
    }
  }

  /**
   * Store RAG response with proper context linking
   */
  async storeRAGResponse(
    stepId: string, 
    workflowId: string | undefined,
    userId: string,
    ragResponse: any,
    query: string
  ): Promise<string> {
    return await this.storeContext({
      stepId,
      workflowId,
      type: 'rag_response',
      source: 'EmailRAGService',
      data: ragResponse,
      summary: `RAG query: "${query}" - Found ${ragResponse.results?.directMatches?.length || 0} emails`,
      searchableContent: this.extractRAGSearchableContent(ragResponse, query),
      metadata: {
        userId,
        tags: ['rag', 'email', 'query'],
        references: []
      }
    });
  }

  /**
   * Store agent execution result with context references
   */
  async storeAgentResult(
    stepId: string,
    workflowId: string | undefined,
    userId: string,
    agentName: string,
    result: any,
    referencedContexts: string[] = []
  ): Promise<string> {
    return await this.storeContext({
      stepId,
      workflowId,
      type: 'agent_result',
      source: agentName,
      data: result,
      summary: this.generateResultSummary(result, agentName),
      metadata: {
        userId,
        tags: [agentName.toLowerCase(), 'agent_result'],
        references: referencedContexts
      }
    });
  }

  /**
   * Get available context for a workflow step
   */
  async getStepContext(
    stepId: string, 
    workflowId: string | undefined,
    userId: string,
    dependsOnSteps: string[] = []
  ): Promise<{
    currentStep: ContextEntry[];
    dependencies: ContextEntry[];
    ragResponses: ContextEntry[];
    agentResults: ContextEntry[];
  }> {
    try {
      const [currentStep, ragResponses, agentResults] = await Promise.all([
        this.queryContexts({ stepId, userId, includeReferences: true }),
        this.queryContexts({ workflowId, userId, type: 'rag_response', includeReferences: false }),
        this.queryContexts({ workflowId, userId, type: 'agent_result', includeReferences: false })
      ]);

      // Get dependency contexts
      const dependencies: ContextEntry[] = [];
      for (const depStepId of dependsOnSteps) {
        const depContexts = await this.queryContexts({ 
          stepId: depStepId, 
          userId, 
          includeReferences: true 
        });
        dependencies.push(...depContexts);
      }

      return {
        currentStep,
        dependencies,
        ragResponses,
        agentResults
      };
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Error getting step context:', error);
      return {
        currentStep: [],
        dependencies: [],
        ragResponses: [],
        agentResults: []
      };
    }
  }

  // Private helper methods
  private generateSearchableContent(entry: ContextEntry): string {
    try {
      const parts = [
        entry.summary,
        entry.source,
        entry.stepId
      ];

      if (entry.type === 'rag_response' && entry.data?.results) {
        const results = entry.data.results;
        if (results.summary) parts.push(results.summary);
        if (results.insights) parts.push(results.insights.join(' '));
        if (results.directMatches) {
          results.directMatches.slice(0, 3).forEach((match: any) => {
            if (match.content) parts.push(match.content.substring(0, 200));
            if (match.metadata?.subject) parts.push(match.metadata.subject);
            if (match.metadata?.from) parts.push(match.metadata.from);
          });
        }
      }

      return parts.filter(Boolean).join(' ').substring(0, 2000);
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Error generating searchable content:', error);
      return entry.summary || '';
    }
  }

  private extractRAGSearchableContent(ragResponse: any, query: string): string {
    try {
      const parts = [query];
      
      if (ragResponse.results?.summary) {
        parts.push(ragResponse.results.summary);
      }
      
      if (ragResponse.results?.directMatches) {
        ragResponse.results.directMatches.slice(0, 5).forEach((match: any) => {
          if (match.metadata?.subject) parts.push(match.metadata.subject);
          if (match.metadata?.from) parts.push(match.metadata.from);
          if (match.content) parts.push(match.content.substring(0, 300));
        });
      }

      return parts.join(' ').substring(0, 2000);
    } catch (error) {
      return query;
    }
  }

  private generateResultSummary(result: any, agentName: string): string {
    try {
      if (typeof result === 'string') {
        const parsed = JSON.parse(result);
        if (parsed.message) return parsed.message.substring(0, 200);
        if (parsed.data?.summary) return parsed.data.summary.substring(0, 200);
      }
      
      if (result.message) return result.message.substring(0, 200);
      if (result.summary) return result.summary.substring(0, 200);
      
      return `${agentName} execution result`;
    } catch (error) {
      return `${agentName} execution result`;
    }
  }

  private compressLargeContext(entry: ContextEntry): ContextEntry {
    try {
      const dataString = JSON.stringify(entry.data);
      const originalSize = dataString.length;
      
      // Compress if larger than 50KB
      if (originalSize > 50000) {
        // For RAG responses, preserve essential data and compress content
        if (entry.type === 'rag_response' && entry.data.results) {
          const compressed = {
            ...entry.data,
            results: {
              ...entry.data.results,
              directMatches: entry.data.results.directMatches?.slice(0, 10).map((match: any) => ({
                ...match,
                content: match.content?.substring(0, 1000) + '...[compressed]'
              }))
            }
          };
          
          return {
            ...entry,
            data: compressed,
            metadata: {
              ...entry.metadata,
              compressed: true,
              originalSize
            }
          };
        }
        
        // Generic compression - keep structure but truncate large strings
        const compressed = this.deepCompressObject(entry.data);
        return {
          ...entry,
          data: compressed,
          metadata: {
            ...entry.metadata,
            compressed: true,
            originalSize
          }
        };
      }
      
      return entry;
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Error compressing context:', error);
      return entry;
    }
  }

  private deepCompressObject(obj: any, maxStringLength = 1000): any {
    if (typeof obj === 'string') {
      return obj.length > maxStringLength ? obj.substring(0, maxStringLength) + '...[compressed]' : obj;
    }
    
    if (Array.isArray(obj)) {
      return obj.slice(0, 20).map(item => this.deepCompressObject(item, maxStringLength));
    }
    
    if (obj && typeof obj === 'object') {
      const compressed: any = {};
      for (const [key, value] of Object.entries(obj)) {
        compressed[key] = this.deepCompressObject(value, maxStringLength);
      }
      return compressed;
    }
    
    return obj;
  }

  private decompressContext(entry: ContextEntry): ContextEntry {
    // For now, return as-is. In future, implement actual decompression
    return entry;
  }

  private async resolveReferences(entry: ContextEntry): Promise<ContextEntry> {
    // For now, return as-is. In future, resolve referenced contexts
    return entry;
  }

  private startCacheCleanup(): void {
    setInterval(() => {
      const now = Date.now();
      const maxAge = 15 * 60 * 1000; // 15 minutes
      
      for (const [key, context] of this.contextCache.entries()) {
        const age = now - new Date(context.metadata.timestamp).getTime();
        if (age > maxAge) {
          this.contextCache.delete(key);
        }
      }
    }, 5 * 60 * 1000); // Clean every 5 minutes
  }

  /**
   * Create database schema
   */
  async createSchema(): Promise<void> {
    try {
      const { error } = await this.supabase.rpc('create_enhanced_context_table', {
        sql: `
          CREATE TABLE IF NOT EXISTS enhanced_context (
            id TEXT PRIMARY KEY,
            step_id TEXT NOT NULL,
            workflow_id TEXT,
            type TEXT NOT NULL,
            source TEXT NOT NULL,
            data JSONB NOT NULL,
            summary TEXT NOT NULL,
            metadata JSONB NOT NULL,
            searchable_content TEXT,
            user_id TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
          );
          
          CREATE INDEX IF NOT EXISTS idx_enhanced_context_user_step ON enhanced_context(user_id, step_id);
          CREATE INDEX IF NOT EXISTS idx_enhanced_context_workflow ON enhanced_context(workflow_id);
          CREATE INDEX IF NOT EXISTS idx_enhanced_context_type ON enhanced_context(type);
          CREATE INDEX IF NOT EXISTS idx_enhanced_context_source ON enhanced_context(source);
          CREATE INDEX IF NOT EXISTS idx_enhanced_context_searchable ON enhanced_context USING gin(to_tsvector('english', searchable_content));
          CREATE INDEX IF NOT EXISTS idx_enhanced_context_tags ON enhanced_context USING gin((metadata->'tags'));
        `
      });

      if (error) {
        this.logger.error('[ENHANCED-CONTEXT] Error creating schema:', error);
      } else {
        this.logger.log('[ENHANCED-CONTEXT] Schema created successfully');
      }
    } catch (error) {
      this.logger.error('[ENHANCED-CONTEXT] Error in createSchema:', error);
    }
  }
}