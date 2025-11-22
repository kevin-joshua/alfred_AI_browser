import { Injectable, Logger } from '@nestjs/common';
import { OpenAIService } from '../openai/openai.service';
import { PineconeService } from '../pinecone/pinecone.service';
import { GmailService } from '../gmail/gmail.service';
import { CacheService } from '../cache/cache.service';
import { SupabaseService } from '../../supabase/supabase.service';

interface EmailQueryContext {
  query: string;
  userId: string;
  intentType: 'find' | 'summarize' | 'analyze' | 'compare' | 'extract';
  temporalScope: 'today' | 'week' | 'month' | 'custom' | 'all';
  queryComplexity: 'simple' | 'medium' | 'complex' | 'analytical';
  complexityScore: number;
  requiresAnalysis: boolean;
  requiresAggregation: boolean;
  dynamicLimits: {
    pineconeLimit: number;
    summaryEmails: number;
    insightEmails: number;
    displayEmails: number;
    maxTokens: number;
    temperature: number;
  };
}

interface RAGResponse {
  success: boolean;
  type: 'email.find' | 'email.summarize' | 'email.analyze' | 'email.compare' | 'email.extract';
  intent: string;
  query: string;
  results: {
    directMatches: any[];
    summary: string;
    insights: string[];
    actionItems: string[];
    keyDecisions: string[];
  };
  metadata: {
    totalResults: number;
    searchTime: number;
    retrievalStrategy: string;
    confidenceScore: number;
    dynamicLimits?: {
      pineconeLimit: number;
      summaryEmails: number;
      insightEmails: number;
      displayEmails: number;
      maxTokens: number;
      temperature: number;
    };
    complexityScore?: number;
    queryComplexity?: string;
  };
}

@Injectable()
export class EmailRAGService {
  private readonly logger = new Logger(EmailRAGService.name);

  constructor(
    private readonly openaiService: OpenAIService,
    private readonly pineconeService: PineconeService,
    private readonly gmailService: GmailService,
    private readonly cacheService: CacheService,
    private readonly supabaseService: SupabaseService
  ) {}

  /**
   * MAIN RAG QUERY INTERFACE - Multi-stage intelligent email retrieval
   */
  async queryEmails(query: string, userId: string, options: any = {}): Promise<RAGResponse> {
    const startTime = Date.now();
    
    try {
      this.logger.debug('[EMAIL-RAG] Processing query:', {
        query: query.substring(0, 100),
        userId,
        options
      });

      // STAGE 1: Query Understanding & Classification
      const queryContext = await this.analyzeQuery(query, userId, options);
      
      // STAGE 2: Multi-Stage Retrieval
      const retrievalResults = await this.performHybridRetrieval(queryContext);
      
      // STAGE 3: Intelligent Response Generation
      const ragResponse = await this.generateIntelligentResponse(retrievalResults, queryContext);
      
      const totalTime = Date.now() - startTime;
      this.logger.log('[EMAIL-RAG] Query completed:', {
        query: query.substring(0, 50),
        complexity: queryContext.queryComplexity,
        complexityScore: queryContext.complexityScore,
        totalResults: ragResponse.results.directMatches.length,
        searchTime: totalTime,
        dynamicLimits: queryContext.dynamicLimits,
        performanceOptimization: `${queryContext.dynamicLimits.pineconeLimit} vectors vs 30 fixed`
      });

      return {
        ...ragResponse,
        metadata: {
          ...ragResponse.metadata,
          searchTime: totalTime
        }
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Query failed:', error);
      throw new Error(`Email RAG query failed: ${error.message}`);
    }
  }

  /**
   * STAGE 1: Advanced Query Understanding & Classification
   */
  private async analyzeQuery(query: string, userId: string, options: any): Promise<EmailQueryContext> {
    try {
      this.logger.debug('[EMAIL-RAG] Analyzing query intent and entities');
      
      // Fast path for simple queries - no API call needed
      const lowerQuery = query.toLowerCase();
      if (this.isSimpleQuery(lowerQuery)) {
        const simpleIntent = this.getSimpleIntent(lowerQuery);
        const complexityScore = 2; // Simple queries are always low complexity
        
        this.logger.debug('[EMAIL-RAG] Using fast path for simple query:', {
          intent: simpleIntent,
          complexityScore
        });
        
        return {
          query,
          userId,
          intentType: simpleIntent,
          temporalScope: 'all',
          queryComplexity: 'simple',
          complexityScore,
          requiresAnalysis: false,
          requiresAggregation: false,
          dynamicLimits: this.calculateDynamicLimits(complexityScore, {}),
          ...options
        };
      }

      const analysisPrompt = `
Analyze this email search query and extract structured information:

Query: "${query}"

Extract the following information in JSON format:
{
  "intentType": "find|summarize|analyze|compare|extract",
  "temporalScope": "today|week|month|custom|all",
  "queryComplexity": "simple|medium|complex|analytical",
  "complexityScore": 1-10,
  "queryLength": number_of_words,
  "requiresAnalysis": boolean,
  "requiresAggregation": boolean
}

CRITICAL INTENT CLASSIFICATION RULES:
- **FIND QUERIES** (intentType: "find") - When user wants to locate specific emails or conversations:
  - "what conversations have i had with X" → "find"
  - "find my conversations with X" → "find"
  - "show me emails from X" → "find"
  - "get emails about X" → "find"
  - "find email from X" → "find"
  - "emails by X" → "find"
  - "conversations with X" → "find"

- **SUMMARIZE QUERIES** (intentType: "summarize") - ONLY when explicitly asking for a summary:
  - "summarize my emails" → "summarize"
  - "give me a summary of recent emails" → "summarize"
  - "summarize emails from X" → "summarize"
  - "summary of my communications" → "summarize"

- **ANALYZE QUERIES** (intentType: "analyze") - Deep analysis requests:
  - "analyze patterns in emails" → "analyze"
  - "analyze communication trends" → "analyze"
  - "analyze decision patterns" → "analyze"

- **COMPARE QUERIES** (intentType: "compare") - Comparison requests:
  - "compare email volumes" → "compare"
  - "compare communications between X and Y" → "compare"

- **EXTRACT QUERIES** (intentType: "extract") - Information extraction:
  - "extract action items from emails" → "extract"
  - "extract decisions from communications" → "extract"

COMPLEXITY SCORING:
- Simple (1-3): Single email lookup, specific person/subject, conversation queries
- Medium (4-6): Multiple emails, basic summarization, time-based queries
- Complex (7-8): Analysis, patterns, comparisons, multi-faceted queries
- Analytical (9-10): Deep analysis, trends, decision extraction, complex aggregations

CONVERSATION QUERIES ARE SIMPLE:
- "what conversations have i had with X" → complexity: "simple", score: 2
- "find my conversations with X" → complexity: "simple", score: 2
- "show me emails from X" → complexity: "simple", score: 2

Examples:
- "Find email from John today" → intentType: "find", complexity: "simple", score: 2
- "What conversations have i had with manogjna" → intentType: "find", complexity: "simple", score: 2
- "Summarize project emails from last week" → intentType: "summarize", complexity: "medium", score: 5
- "Analyze decision patterns in team communications" → intentType: "analyze", complexity: "analytical", score: 9
- "Compare email volumes between Q1 and Q2" → intentType: "compare", complexity: "complex", score: 7
`;

      // Cache key for query analysis
      const cacheKey = `query_analysis:${query.toLowerCase().trim()}`;
      const cachedAnalysis = await this.cacheService.get(cacheKey);
      
      if (cachedAnalysis) {
        this.logger.debug('[EMAIL-RAG] Using cached query analysis');
        const parsed = JSON.parse(cachedAnalysis);
        const complexityScore = this.calculateComplexityScore(query);
        const dynamicLimits = this.calculateDynamicLimits(complexityScore, parsed);
        
        return {
          query,
          userId,
          intentType: parsed.intentType || 'find',
          temporalScope: parsed.temporalScope || 'all',
          queryComplexity: this.mapScoreToComplexity(complexityScore),
          complexityScore,
          requiresAnalysis: parsed.requiresAnalysis || false,
          requiresAggregation: parsed.requiresAggregation || false,
          dynamicLimits,
          ...options
        };
      }

      const response = await this.openaiService.chat({
        messages: [
          { role: 'system', content: 'You are an expert at analyzing email search queries. Return only valid JSON. CRITICAL: Conversation queries about "what conversations" or "find conversations" are ALWAYS intentType: "find", never "summarize".' },
          { role: 'user', content: analysisPrompt }
        ],
        model: 'gpt-4o-mini',
        temperature: 0.1,
        max_tokens: 400
      });
      
      // Cache the analysis for 1 hour
      const content = response.choices[0]?.message?.content || '{}';
      await this.cacheService.set(cacheKey, content, 3600);
      
      try {
        const parsed = JSON.parse(content);
        
        // CRITICAL: Force conversation queries to be "find" intent
        let intentType = parsed.intentType || 'find';
        if (query.toLowerCase().includes('conversation') || 
            query.toLowerCase().includes('what') && query.toLowerCase().includes('had with') ||
            query.toLowerCase().includes('find') && query.toLowerCase().includes('with')) {
          intentType = 'find';
          this.logger.debug('[EMAIL-RAG] Forcing conversation query to "find" intent');
        }
        
        // Use dynamic limits based on actual query complexity
        const complexityScore = this.calculateComplexityScore(query);
        const dynamicLimits = this.calculateDynamicLimits(complexityScore, parsed);
        
        this.logger.debug('[EMAIL-RAG] Using dynamic limits based on complexity:', {
          intentType,
          complexityScore,
          limits: dynamicLimits
        });
        
        return {
          query,
          userId,
          intentType,
          temporalScope: parsed.temporalScope || 'all',
          queryComplexity: this.mapScoreToComplexity(complexityScore),
          complexityScore,
          requiresAnalysis: parsed.requiresAnalysis || false,
          requiresAggregation: parsed.requiresAggregation || false,
          dynamicLimits,
          ...options
        };
      } catch (parseError) {
        this.logger.warn('[EMAIL-RAG] Failed to parse query analysis, using defaults');
        return this.createDefaultQueryContext(query, userId, options);
      }

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Query analysis failed:', error);
      return this.createDefaultQueryContext(query, userId, options);
    }
  }

  /**
   * STAGE 2: Multi-Stage Hybrid Retrieval
   */
  private async performHybridRetrieval(queryContext: EmailQueryContext): Promise<any> {
    try {
      this.logger.debug('[EMAIL-RAG] Performing hybrid retrieval');

      // Enhanced query with context
      const contextualQuery = await this.buildContextualQuery(queryContext);
      const queryEmbedding = await this.generateQueryEmbedding(contextualQuery);

      // Build filters based on context
      const filters: any = {};
      
      if (queryContext.temporalScope !== 'all') {
        const dateRange = this.getDateRangeForScope(queryContext.temporalScope);
        if (dateRange) {
          filters.date = dateRange;
        }
      }

      // Perform semantic search with dynamic limits based on query complexity
      this.logger.debug('[EMAIL-RAG] Using dynamic limits:', {
        complexity: queryContext.queryComplexity,
        score: queryContext.complexityScore,
        limits: queryContext.dynamicLimits
      });

      // Check cache first for recent similar queries
      const resultCacheKey = `rag_results:${queryContext.userId}:${queryContext.query.toLowerCase().trim()}`;
      const cachedResults = await this.cacheService.get(resultCacheKey);
      
      let searchResults;
      if (cachedResults && queryContext.temporalScope === 'all') {
        this.logger.debug('[EMAIL-RAG] Using cached search results');
        searchResults = JSON.parse(cachedResults);
      } else {
        searchResults = await this.pineconeService.semanticSearch(
          queryEmbedding,
          queryContext.userId,
          {
            limit: queryContext.dynamicLimits.pineconeLimit,
            filters,
            temporalBoost: queryContext.temporalScope !== 'all',
            relationshipBoost: true
          }
        );
        
        // Cache for 5 minutes for recent queries
        if (queryContext.temporalScope === 'all') {
          await this.cacheService.set(resultCacheKey, JSON.stringify(searchResults), 300);
        }
      }

      return {
        searchResults,
        retrievalStrategy: this.determineStrategy(queryContext)
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Hybrid retrieval failed:', error);
      throw error;
    }
  }

  /**
   * STAGE 3: Intelligent Response Generation
   */
  private async generateIntelligentResponse(retrievalResults: any, queryContext: EmailQueryContext): Promise<RAGResponse> {
    try {
      this.logger.debug('[EMAIL-RAG] Generating intelligent response');

      const { searchResults } = retrievalResults;

      // Generate all content in a single LLM call for efficiency
      const emailAnalysis = await this.generateComprehensiveAnalysis(searchResults, queryContext);
      
      // Extract components from the analysis
      const { summary, insights, actionItems, keyDecisions } = emailAnalysis;
      
      // Calculate confidence score
      const confidenceScore = this.calculateConfidenceScore(searchResults);

      // Map intent to action type
      const actionType = this.mapIntentToType(queryContext.intentType);
      const intentDescription = this.generateIntentDescription(queryContext);

      return {
        success: true,
        type: actionType,
        intent: intentDescription,
        query: queryContext.query,
        results: {
          directMatches: searchResults || [],
          summary,
          insights,
          actionItems,
          keyDecisions
        },
        metadata: {
          totalResults: searchResults?.length || 0,
          searchTime: 0, // Will be set by caller
          retrievalStrategy: retrievalResults.retrievalStrategy,
          confidenceScore,
          dynamicLimits: queryContext.dynamicLimits,
          complexityScore: queryContext.complexityScore,
          queryComplexity: queryContext.queryComplexity
        }
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Response generation failed:', error);
      throw error;
    }
  }

  /**
   * EMBEDDING: Process and embed all user emails
   */
  async embedAllUserEmails(userId: string): Promise<{ success: boolean; embedded: number; errors: number }> {
    try {
      this.logger.log('[EMAIL-RAG] Starting email embedding for user:', { userId });

      // Get user's Gmail service - use SupabaseService like other services
      const userTokens = await this.supabaseService.getUserTokens(userId);
      if (!userTokens) {
        throw new Error('User tokens not found');
      }

             // Get emails from Gmail
       const emails = await this.gmailService.getRecentEmails(userId, 500);
      
      let embedded = 0;
      let errors = 0;
      const embeddings: any[] = [];

      for (const email of emails) {
        try {
          // Create contextual email with enhanced metadata
          const contextualEmail = await this.createContextualEmail(email, userId);
          
          // Generate embedding
          const embedding = await this.generateEmailEmbedding(contextualEmail);
          
          embeddings.push({
            ...contextualEmail,
            embedding
          });
          
          embedded++;
          
          if (embedded % 25 === 0) {
            this.logger.debug('[EMAIL-RAG] Embedding progress:', { embedded, total: emails.length });
          }
          
        } catch (error) {
          this.logger.error('[EMAIL-RAG] Failed to embed email:', error);
          errors++;
        }
      }

      // Batch upsert to Pinecone
      if (embeddings.length > 0) {
        await this.pineconeService.batchUpsertEmails(embeddings);
      }

      this.logger.log('[EMAIL-RAG] Email embedding completed:', { 
        userId, 
        embedded, 
        errors, 
        total: emails.length 
      });

      return { success: true, embedded, errors };

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Email embedding failed:', error);
      throw error;
    }
  }

  /**
   * Generate contextual email data with business intelligence
   */
  private async createContextualEmail(email: any, userId: string): Promise<any> {
    try {
      // Extract participants
      const participants = this.extractParticipants(email);
      
      // Generate contextual prefix (Anthropic-style)
      const contextualPrefix = await this.generateContextualPrefix(email, participants);
      
      // Analyze email content
      const analysis = await this.analyzeEmailContent(email.body || email.snippet || '');
      
      return {
        id: email.id,
        userId,
        emailId: email.id,
        content: email.body || email.snippet || '',
        contextualPrefix,
        metadata: {
          subject: email.subject || 'No Subject',
          from: email.from || 'Unknown',
          to: email.to || [],
          cc: email.cc || [],
          bcc: email.bcc || [],
          date: email.date || new Date().toISOString(),
          threadId: email.threadId,
          isImportant: email.labelIds?.includes('IMPORTANT') || false,
          hasAttachments: email.attachments?.length > 0 || false,
          labels: email.labelIds || [],
          // Enhanced contextual metadata
          relationshipContext: this.buildRelationshipContext(participants),
          temporalContext: this.buildTemporalContext(email.date),
          sentimentScore: analysis.sentimentScore,
          urgencyLevel: analysis.urgencyLevel,
          communicationStyle: analysis.communicationStyle,
          participants,
          participantRoles: JSON.stringify({}),
          relatedTopics: analysis.relatedTopics,
          actionItems: analysis.actionItems,
          decisions: analysis.decisions,
          threadPosition: this.determineThreadPosition(email),
          responsePattern: analysis.responsePattern
        }
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Failed to create contextual email:', error);
      throw error;
    }
  }

  /**
   * Generate Anthropic-style contextual prefix
   */
  private async generateContextualPrefix(email: any, participants: string[]): Promise<string> {
    try {
      const contextElements = [];

      // Basic email context
      const from = email.from || 'unknown sender';
      const to = email.to ? (Array.isArray(email.to) ? email.to.join(', ') : email.to) : 'unknown recipient';
      
      contextElements.push(`This email is from ${from} to ${to}`);
      
      // Subject context
      const subject = email.subject || 'no subject';
      contextElements.push(`with subject "${subject}"`);
      
      // Temporal context
      const dateContext = this.buildTemporalContext(email.date);
      if (dateContext) {
        contextElements.push(`sent ${dateContext}`);
      }
      
      // Thread context
      if (email.threadId) {
        contextElements.push('as part of a conversation thread');
      }

      return contextElements.join(', ') + '.';

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Failed to generate contextual prefix:', error);
      return 'This is an email communication.';
    }
  }

  /**
   * Utility methods
   */
  private extractParticipants(email: any): string[] {
    const participants = new Set<string>();
    
    if (email.from) participants.add(email.from);
    if (email.to) {
      if (Array.isArray(email.to)) {
        email.to.forEach((addr: string) => participants.add(addr));
      } else {
        participants.add(email.to);
      }
    }
    if (email.cc && Array.isArray(email.cc)) {
      email.cc.forEach((addr: string) => participants.add(addr));
    }
    
    return Array.from(participants);
  }

  private buildRelationshipContext(participants: string[]): string {
    return `Communication involving ${participants.length} participants`;
  }

  private buildTemporalContext(date: string): string {
    if (!date) return '';
    
    const emailDate = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - emailDate.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    
    if (diffDays === 0) return 'today';
    if (diffDays === 1) return 'yesterday';
    if (diffDays < 7) return `${diffDays} days ago`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;
    return `${Math.floor(diffDays / 30)} months ago`;
  }

  private async analyzeEmailContent(content: string): Promise<any> {
    return {
      sentimentScore: this.calculateSentiment(content),
      urgencyLevel: this.determineUrgency(content),
      communicationStyle: this.determineCommunicationStyle(content),
      relatedTopics: this.extractTopics(content),
      actionItems: this.extractActionItems(content),
      decisions: this.extractDecisions(content),
      responsePattern: this.analyzeResponsePattern(content)
    };
  }

  private calculateSentiment(content: string): number {
    const positive = ['great', 'excellent', 'good', 'pleased', 'happy', 'success'];
    const negative = ['problem', 'issue', 'concern', 'urgent', 'error', 'failed'];
    
    const lowerContent = content.toLowerCase();
    const positiveCount = positive.filter(word => lowerContent.includes(word)).length;
    const negativeCount = negative.filter(word => lowerContent.includes(word)).length;
    
    return (positiveCount - negativeCount) / (positiveCount + negativeCount + 1);
  }

  private determineUrgency(content: string): 'low' | 'medium' | 'high' | 'urgent' {
    const lowerContent = content.toLowerCase();
    if (lowerContent.includes('urgent') || lowerContent.includes('asap')) return 'urgent';
    if (lowerContent.includes('important') || lowerContent.includes('priority')) return 'high';
    if (lowerContent.includes('soon') || lowerContent.includes('timeline')) return 'medium';
    return 'low';
  }

  private determineCommunicationStyle(content: string): 'formal' | 'informal' | 'mixed' {
    const formalIndicators = content.includes('Dear') || content.includes('Sincerely');
    const informalIndicators = content.includes('Hey') || content.includes('Thanks!');
    
    if (formalIndicators && informalIndicators) return 'mixed';
    if (formalIndicators) return 'formal';
    if (informalIndicators) return 'informal';
    return 'mixed';
  }

  private extractTopics(content: string): string[] {
    const topics = [];
    const topicPatterns = [
      /meeting/gi, /project/gi, /budget/gi, /timeline/gi, /review/gi
    ];
    
    topicPatterns.forEach(pattern => {
      if (pattern.test(content)) {
        topics.push(pattern.source.replace(/\//g, '').replace(/gi$/, ''));
      }
    });
    
    return topics;
  }

  private extractActionItems(content: string): string[] {
    const actionPatterns = [
      /action\s*item:?\s*(.+)/gi,
      /todo:?\s*(.+)/gi,
      /need\s+to\s+(.+)/gi
    ];
    
    const actionItems: string[] = [];
    actionPatterns.forEach(pattern => {
      const matches = content.match(pattern);
      if (matches) {
        actionItems.push(...matches.slice(0, 3));
      }
    });
    
    return actionItems;
  }

  private extractDecisions(content: string): string[] {
    const decisionPatterns = [
      /decided\s+to\s+(.+)/gi,
      /decision:?\s*(.+)/gi,
      /agreed\s+to\s+(.+)/gi
    ];
    
    const decisions: string[] = [];
    decisionPatterns.forEach(pattern => {
      const matches = content.match(pattern);
      if (matches) {
        decisions.push(...matches.slice(0, 2));
      }
    });
    
    return decisions;
  }

  private analyzeResponsePattern(content: string): string {
    if (content.toLowerCase().includes('forwarded')) return 'forward';
    if (content.toLowerCase().includes('re:')) return 'reply';
    return 'original';
  }

  private determineThreadPosition(email: any): 'original' | 'reply' | 'forward' {
    const subject = email.subject?.toLowerCase() || '';
    if (subject.includes('fwd:') || subject.includes('fw:')) return 'forward';
    if (subject.includes('re:')) return 'reply';
    return 'original';
  }

  // Helper methods for fast query analysis
  private isSimpleQuery(query: string): boolean {
    const simplePatterns = [
      /^(find|show|get|list)\s+(emails?|messages?)\s+(from|to|with)\s+\w+/i,
      /^what\s+(emails?|conversations?).*with\s+\w+/i,
      /^emails?\s+from\s+\w+/i,
      /^conversations?\s+with\s+\w+/i,
      /^(latest|recent|new)\s+emails?/i,
      /^unread\s+emails?/i
    ];
    
    return simplePatterns.some(pattern => pattern.test(query));
  }
  
  private getSimpleIntent(query: string): string {
    if (query.includes('summar')) return 'summarize';
    if (query.includes('analyz') || query.includes('analysis')) return 'analyze';
    if (query.includes('compar')) return 'compare';
    if (query.includes('extract')) return 'extract';
    return 'find';
  }
  
  private createDefaultQueryContext(query: string, userId: string, options: any): EmailQueryContext {
    const enhancedLimits = {
      pineconeLimit: 12,        // Enhanced coverage for better results
      summaryEmails: 10,        // More emails for comprehensive summaries
      insightEmails: 8,         // More emails for deeper insights
      displayEmails: 12,        // More emails for better display
      maxTokens: 2000,          // Enhanced for detailed responses
      temperature: 0.7          // Balanced creativity and accuracy
    };
    
    return {
      query,
      userId,
      intentType: 'find',
      temporalScope: 'all',
      queryComplexity: 'medium',
      complexityScore: 5,
      requiresAnalysis: false,
      requiresAggregation: false,
      dynamicLimits: enhancedLimits,
      ...options
    };
  }

  /**
   * Calculate complexity score based on query characteristics
   */
  private calculateComplexityScore(query: string): number {
    let score = 1;
    const lowerQuery = query.toLowerCase();
    
    // Length-based scoring
    const wordCount = query.split(' ').length;
    if (wordCount > 10) score += 2;
    else if (wordCount > 5) score += 1;
    
    // Intent complexity keywords
    const analyticalKeywords = ['analyze', 'pattern', 'trend', 'compare', 'correlation', 'insight', 'behavior'];
    const complexKeywords = ['summarize', 'overview', 'report', 'aggregate', 'multiple', 'various'];
    const mediumKeywords = ['recent', 'last week', 'this month', 'between', 'during'];
    
    if (analyticalKeywords.some(keyword => lowerQuery.includes(keyword))) score += 4;
    else if (complexKeywords.some(keyword => lowerQuery.includes(keyword))) score += 2;
    else if (mediumKeywords.some(keyword => lowerQuery.includes(keyword))) score += 1;
    
    // Time range complexity
    if (lowerQuery.includes('month') || lowerQuery.includes('quarter') || lowerQuery.includes('year')) score += 1;
    
    // Multiple conditions
    if (lowerQuery.includes(' and ') || lowerQuery.includes(' or ')) score += 1;
    
    // Question complexity
    if (lowerQuery.includes('how many') || lowerQuery.includes('what type') || lowerQuery.includes('why')) score += 1;
    
    return Math.min(Math.max(score, 1), 10);
  }

  /**
   * Map complexity score to category
   */
  private mapScoreToComplexity(score: number): 'simple' | 'medium' | 'complex' | 'analytical' {
    if (score <= 3) return 'simple';
    if (score <= 6) return 'medium';
    if (score <= 8) return 'complex';
    return 'analytical';
  }

  /**
   * Calculate dynamic limits based on complexity
   */
  private calculateDynamicLimits(complexityScore: number, parsed: any): any {
    // Optimized limits for fast performance
    let limits;

    // Fast path for simple queries (80% of cases)
    if (complexityScore <= 4) {
      limits = {
        pineconeLimit: 4,     // Minimal for speed
        summaryEmails: 2,     // Quick summaries
        insightEmails: 1,     // Basic insights
        displayEmails: 3,     // Few display emails
        maxTokens: 600,       // Concise responses
        temperature: 0.7
      };
    } else if (complexityScore <= 7) {
      // Medium complexity - balanced
      limits = {
        pineconeLimit: 6,     // Moderate coverage
        summaryEmails: 3,     // Balanced summaries
        insightEmails: 2,     // Some insights
        displayEmails: 4,     // Moderate display
        maxTokens: 800,       // Standard responses
        temperature: 0.7
      };
    } else {
      // Complex queries - still optimized
      limits = {
        pineconeLimit: 8,     // Good coverage
        summaryEmails: 4,     // Detailed summaries
        insightEmails: 3,     // More insights
        displayEmails: 5,     // More display
        maxTokens: 1000,      // Detailed responses
        temperature: 0.6
      };
    }

    // Minimal adjustments for special cases
    if (parsed.requiresAggregation) {
      limits.pineconeLimit = Math.min(limits.pineconeLimit + 1, 8);
      limits.maxTokens = Math.min(limits.maxTokens + 100, 1200);
    }

    if (parsed.requiresAnalysis) {
      limits.insightEmails = Math.min(limits.insightEmails + 1, 3);
      limits.maxTokens = Math.min(limits.maxTokens + 100, 1200);
    }

    return limits;
  }

  /**
   * Map intent type to standardized action type
   */
  private mapIntentToType(intentType: string): 'email.find' | 'email.summarize' | 'email.analyze' | 'email.compare' | 'email.extract' {
    switch (intentType) {
      case 'find':
        return 'email.find';
      case 'summarize':
        return 'email.summarize';
      case 'analyze':
        return 'email.analyze';
      case 'compare':
        return 'email.compare';
      case 'extract':
        return 'email.extract';
      default:
        return 'email.find';
    }
  }

  /**
   * Generate human-readable intent description
   */
  private generateIntentDescription(queryContext: EmailQueryContext): string {
    const { intentType, queryComplexity, temporalScope, complexityScore } = queryContext;
    
    let description = '';
    
    switch (intentType) {
      case 'find':
        description = 'Finding specific emails matching your criteria';
        break;
      case 'summarize':
        description = 'Summarizing and analyzing email communications';
        break;
      case 'analyze':
        description = 'Performing detailed analysis of email patterns and content';
        break;
      case 'compare':
        description = 'Comparing and contrasting email data across different parameters';
        break;
      case 'extract':
        description = 'Extracting specific information and insights from emails';
        break;
      default:
        description = 'Processing email query';
    }

    // Add complexity and scope context
    if (temporalScope !== 'all') {
      description += ` from ${temporalScope}`;
    }
    
    if (queryComplexity === 'analytical') {
      description += ' with deep analytical processing';
    } else if (queryComplexity === 'complex') {
      description += ' with comprehensive analysis';
    } else if (queryComplexity === 'medium') {
      description += ' with moderate detail';
    } else {
      description += ' with focused results';
    }

    return description;
  }

  private getDateRangeForScope(scope: string): any {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    
    switch (scope) {
      case 'today':
        return {
          $gte: today.toISOString(),
          $lte: new Date(today.getTime() + 24 * 60 * 60 * 1000).toISOString()
        };
      case 'week':
        const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
        return {
          $gte: weekAgo.toISOString(),
          $lte: today.toISOString()
        };
      case 'month':
        const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
        return {
          $gte: monthAgo.toISOString(),
          $lte: today.toISOString()
        };
      default:
        return null;
    }
  }

  private async buildContextualQuery(queryContext: EmailQueryContext): Promise<string> {
    const contextElements = [queryContext.query];
    
    // Add temporal context
    if (queryContext.temporalScope !== 'all') {
      contextElements.push(`from ${queryContext.temporalScope}`);
    }
    
    // Add intent-based keywords to improve search
    switch (queryContext.intentType) {
      case 'find':
        contextElements.push('specific emails relevant to');
        break;
      case 'summarize':
        contextElements.push('communications about');
        break;
      case 'analyze':
        contextElements.push('detailed information regarding');
        break;
      case 'extract':
        contextElements.push('data and insights from');
        break;
    }
    
    // Add complexity-based terms
    if (queryContext.queryComplexity === 'analytical') {
      contextElements.push('analysis patterns trends');
    }
    
    return contextElements.join(' ');
  }

  private async generateQueryEmbedding(query: string): Promise<number[]> {
    try {
      // Cache embeddings for common queries
      const cacheKey = `embedding:${query.toLowerCase().trim()}`;
      const cached = await this.cacheService.get(cacheKey);
      
      if (cached) {
        this.logger.debug('[EMAIL-RAG] Using cached embedding');
        return JSON.parse(cached);
      }
      
      const embedding = await this.openaiService.generateEmbedding(query);
      
      // Cache for 24 hours
      await this.cacheService.set(cacheKey, JSON.stringify(embedding), 86400);
      
      return embedding;
    } catch (error) {
      this.logger.error('[EMAIL-RAG] Failed to generate query embedding:', error);
      throw error;
    }
  }

  private async generateEmailEmbedding(contextualEmail: any): Promise<number[]> {
    try {
      const embeddingText = `${contextualEmail.contextualPrefix} ${contextualEmail.content}`;
      return await this.openaiService.generateEmbedding(embeddingText);
    } catch (error) {
      this.logger.error('[EMAIL-RAG] Failed to generate email embedding:', error);
      throw error;
    }
  }

  private determineStrategy(queryContext: EmailQueryContext): string {
    const strategies = [];
    
    if (queryContext.temporalScope !== 'all') strategies.push('temporal');
    if (queryContext.queryComplexity === 'analytical') strategies.push('analytical');
    
    return strategies.length > 0 ? strategies.join('+') : 'semantic';
  }

  /**
   * Generate comprehensive analysis in a single LLM call
   */
  private async generateComprehensiveAnalysis(emails: any[], queryContext: EmailQueryContext): Promise<{
    summary: string;
    insights: string[];
    actionItems: string[];
    keyDecisions: string[];
  }> {
    if (!emails || emails.length === 0) {
      return {
        summary: 'No emails found matching your query.',
        insights: [],
        actionItems: [],
        keyDecisions: []
      };
    }

    try {
      const emailSummaries = await this.prepareEmailSummariesForPrompt(emails, queryContext.dynamicLimits.summaryEmails);
      const prompt = this.generateCombinedAnalysisPrompt(emailSummaries, queryContext, emails.length);
      
      const response = await this.openaiService.chat({
        messages: [
          {
            role: 'system',
            content: 'You are an expert email analyst. Generate comprehensive email analysis in the exact JSON format requested.'
          },
          { role: 'user', content: prompt }
        ],
        model: 'gpt-4o-mini',
        temperature: queryContext.dynamicLimits.temperature,
        max_tokens: queryContext.dynamicLimits.maxTokens,
        // response_format: { type: "json_object" } // Not supported in current SDK
      });

      const content = response.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('No response from AI');
      }

      const analysis = JSON.parse(content);
      
      return {
        summary: analysis.summary || this.generateFallbackSummary(emails, queryContext),
        insights: analysis.insights || [],
        actionItems: analysis.actionItems || [],
        keyDecisions: analysis.keyDecisions || []
      };
    } catch (error) {
      this.logger.error('[EMAIL-RAG] Comprehensive analysis failed:', error);
      // Fallback to basic analysis
      return {
        summary: this.generateFallbackSummary(emails, queryContext),
        insights: this.extractBasicInsights(emails),
        actionItems: this.extractBasicActionItems(emails),
        keyDecisions: []
      };
    }
  }

  private prepareEmailSummariesForPrompt(emails: any[], limit: number): string[] {
    return emails.slice(0, limit).map((email, index) => {
      const metadata = email.metadata || {};
      return `Email ${index + 1}:\nFrom: ${metadata.from || 'Unknown'}\nSubject: ${metadata.subject || 'No Subject'}\nDate: ${metadata.date || 'Unknown'}\nContent: ${(metadata.content || '').substring(0, 500)}...`;
    });
  }

  private generateCombinedAnalysisPrompt(emailSummaries: string[], queryContext: EmailQueryContext, emailCount: number): string {
    const basePrompt = `Analyze these ${emailCount} emails for the query: "${queryContext.query}"

Emails:
${emailSummaries.join('\n\n')}

Generate a comprehensive analysis in this exact JSON format:
{
  "summary": "A comprehensive summary addressing the user's query (2-3 paragraphs)",
  "insights": ["Key insight 1", "Key insight 2", "Key insight 3"],
  "actionItems": ["Action item 1", "Action item 2"],
  "keyDecisions": ["Decision 1", "Decision 2"]
}

Make the summary detailed and directly answer the user's query. Extract 3-5 insights, all action items mentioned, and any key decisions made.`;
    
    return basePrompt;
  }

  private extractBasicInsights(emails: any[]): string[] {
    const insights = [];
    if (emails.length > 5) insights.push(`High email volume: ${emails.length} communications found`);
    if (emails.length === 1) insights.push('Single email communication identified');
    // Add more basic insights based on email metadata
    return insights;
  }

  private extractBasicActionItems(emails: any[]): string[] {
    // Simple extraction based on keywords
    const actionItems = [];
    for (const email of emails.slice(0, 5)) {
      const content = email.metadata?.content || '';
      if (content.match(/\b(TODO|todo|Todo|action item|follow up|will do|need to)\b/)) {
        actionItems.push('Review email for potential action items');
        break;
      }
    }
    return actionItems;
  }

  private async extractInsights(emails: any[], queryContext: EmailQueryContext): Promise<string[]> {
    if (!emails || emails.length === 0) {
      return [];
    }

    // Enhanced email processing for insights with more content
    const emailsToAnalyze = emails.slice(0, queryContext.dynamicLimits.insightEmails);
    const enrichedEmailSummaries = emailsToAnalyze.map((email, index) => {
      const content = email.content || email.snippet || '';
      const subject = email.metadata?.subject || 'No Subject';
      const from = email.metadata?.from || 'Unknown';
      const date = email.metadata?.date ? new Date(email.metadata.date).toLocaleDateString() : 'Recent';
      const urgency = email.metadata?.urgencyLevel || 'normal';
      const sentiment = email.metadata?.sentimentScore || 0;
      
      // Enhanced content analysis - increased from 200 to 400 characters
      const enhancedContent = content.length > 400 ? content.substring(0, 400) + '...' : content;
      
      return `Email ${index + 1}: **${subject}**
From: ${from} | Date: ${date} | Urgency: ${urgency} | Sentiment: ${sentiment > 0 ? 'Positive' : sentiment < 0 ? 'Negative' : 'Neutral'}
Content: ${enhancedContent}`;
    }).join('\n\n');
    
    try {
      // Enhanced insight extraction with intent-specific prompts
      const insightPrompts = {
        find: this.generateFindInsightPrompt(enrichedEmailSummaries, queryContext),
        summarize: this.generateSummarizeInsightPrompt(enrichedEmailSummaries, queryContext),
        analyze: this.generateAnalyzeInsightPrompt(enrichedEmailSummaries, queryContext),
        compare: this.generateCompareInsightPrompt(enrichedEmailSummaries, queryContext),
        extract: this.generateExtractInsightPrompt(enrichedEmailSummaries, queryContext)
      };

      const selectedPrompt = insightPrompts[queryContext.intentType] || insightPrompts.find;

      const response = await this.openaiService.generateCompletion(selectedPrompt, {
        model: 'gpt-4o-mini',
        maxTokens: 1000, // Increased for more detailed insights
        temperature: 0.6 // Balanced for creativity and accuracy
      });

      try {
        const insights = JSON.parse(response);
        return Array.isArray(insights) ? insights.slice(0, 4) : []; // Increased limit to 4 insights
      } catch (parseError) {
        this.logger.warn('[EMAIL-RAG] Failed to parse insights JSON, generating fallback insights');
        return this.generateFallbackInsights(emailsToAnalyze, queryContext);
      }

    } catch (error) {
      this.logger.error('[EMAIL-RAG] Failed to extract insights:', error);
      return this.generateFallbackInsights(emailsToAnalyze, queryContext);
    }
  }

  private generateFindInsightPrompt(emailSummaries: string, queryContext: EmailQueryContext): string {
    return `Extract 2-4 key insights from these emails for the search query: "${queryContext.query}"

EMAILS FOUND:
${emailSummaries}

**Requirements:**
- Focus on **finding patterns** and **relationships** in the search results
- Each insight should be **1-2 sentences** with **bold** key terms
- Include **participant analysis**, **communication patterns**, and **content themes**
- Provide **actionable information** about what was found

Return JSON array of 2-4 insights focusing on search result analysis:`;
  }

  private generateSummarizeInsightPrompt(emailSummaries: string, queryContext: EmailQueryContext): string {
    return `Generate 3-4 key insights from these emails for summarization: "${queryContext.query}"

EMAILS TO SUMMARIZE:
${emailSummaries}

**Requirements:**
- Focus on **key themes**, **outcomes**, and **decisions** from the communications
- Each insight should be **1-2 sentences** with **bold** key terms
- Include **communication evolution**, **participant dynamics**, and **content analysis**
- Highlight **critical information** and **action items**

Return JSON array of 3-4 insights focusing on summary analysis:`;
  }

  private generateAnalyzeInsightPrompt(emailSummaries: string, queryContext: EmailQueryContext): string {
    return `Perform deep analysis and extract 3-4 strategic insights: "${queryContext.query}"

EMAILS FOR ANALYSIS:
${emailSummaries}

**Requirements:**
- Focus on **patterns**, **trends**, and **behavioral analysis**
- Each insight should be **1-2 sentences** with **bold** key terms
- Include **strategic implications**, **risk assessment**, and **opportunity identification**
- Provide **business intelligence** and **predictive insights**

Return JSON array of 3-4 insights focusing on analytical findings:`;
  }

  private generateCompareInsightPrompt(emailSummaries: string, queryContext: EmailQueryContext): string {
    return `Extract 3-4 comparative insights from these emails: "${queryContext.query}"

EMAILS FOR COMPARISON:
${emailSummaries}

**Requirements:**
- Focus on **differences**, **similarities**, and **changes over time**
- Each insight should be **1-2 sentences** with **bold** key terms
- Include **quantitative comparisons**, **qualitative differences**, and **trend analysis**
- Highlight **significant variations** and **patterns**

Return JSON array of 3-4 insights focusing on comparative analysis:`;
  }

  private generateExtractInsightPrompt(emailSummaries: string, queryContext: EmailQueryContext): string {
    return `Extract 2-4 insights about the information found in these emails: "${queryContext.query}"

EMAILS FOR EXTRACTION:
${emailSummaries}

**Requirements:**
- Focus on **data quality**, **completeness**, and **relevance** of extracted information
- Each insight should be **1-2 sentences** with **bold** key terms
- Include **data patterns**, **information gaps**, and **extraction success**
- Provide **context** about the extracted information

Return JSON array of 2-4 insights focusing on extraction analysis:`;
  }

  private generateFallbackInsights(emails: any[], queryContext: EmailQueryContext): string[] {
    const insights: string[] = [];
    
    if (emails.length > 0) {
      insights.push(`**Found ${emails.length} emails** matching your query about "${queryContext.query}"`);
      
      // Add participant insight
      const participants = new Set<string>();
      emails.forEach(email => {
        if (email.metadata?.from) participants.add(email.metadata.from);
      });
      
      if (participants.size > 0) {
        insights.push(`**Key participants** include: ${Array.from(participants).slice(0, 3).join(', ')}`);
      }
      
      // Add temporal insight
      const dates = emails.map(email => email.metadata?.date).filter(Boolean);
      if (dates.length > 0) {
        const latestDate = new Date(Math.max(...dates.map(d => new Date(d).getTime())));
        insights.push(`**Most recent communication** was on ${latestDate.toLocaleDateString()}`);
      }
      
      // Add content insight based on intent
      switch (queryContext.intentType) {
        case 'find':
          insights.push(`**Search results** span multiple conversations with relevant content about your query`);
          break;
        case 'summarize':
          insights.push(`**Communications** contain actionable information and decisions that can be summarized`);
          break;
        case 'analyze':
          insights.push(`**Email patterns** reveal important trends and relationships worth analyzing`);
          break;
        default:
          insights.push(`**Email content** provides valuable insights about "${queryContext.query}"`);
      }
    }
    
    return insights.slice(0, 4);
  }

  private async generateContextualSummary(emails: any[], queryContext: EmailQueryContext): Promise<string> {
    if (!emails || emails.length === 0) {
      return this.generateEmptyResultsResponse(queryContext);
    }

    // Enhanced email processing with more content
    const emailsForSummary = emails.slice(0, queryContext.dynamicLimits.summaryEmails);
    const enrichedEmails = this.enrichEmailsForSummary(emailsForSummary);
    
    // Generate intent-specific summary
    return await this.generateIntentBasedSummary(enrichedEmails, queryContext);
  }

  private generateEmptyResultsResponse(queryContext: EmailQueryContext): string {
    const templates = {
      find: `## 🔍 Email Search Results

### **No Results Found**
No emails match your search criteria for: **"${queryContext.query}"**

### **💡 Suggestions**
- Try broader search terms or synonyms
- Check for spelling variations
- Search for partial names or keywords
- Verify the time period if using date filters

### **Next Steps**
- Try searching for related topics or participants
- Consider re-running email embedding if recently received new emails`,

      summarize: `## 📊 Email Summary Results

### **No Content Available**
No emails found to summarize for: **"${queryContext.query}"**

### **Recommendations**
- Expand your search criteria
- Try different time periods
- Look for related topics or participants
- Ensure emails are properly embedded in the system`,

      analyze: `## 📈 Email Analysis Results

### **Insufficient Data**
No emails available for analysis matching: **"${queryContext.query}"**

### **Analysis Requirements**
- Need relevant email data to identify patterns
- Ensure search terms capture intended communications
- Consider broader criteria for meaningful analysis`,

      compare: `## ⚖️ Email Comparison Results

### **No Data for Comparison**
Insufficient emails found for comparison query: **"${queryContext.query}"**

### **Comparison Requirements**
- Need multiple data points for meaningful comparison
- Ensure search captures different time periods or participants
- Try broader search terms`,

      extract: `## 📋 Email Extraction Results

### **No Extractable Content**
No emails found containing extractable information for: **"${queryContext.query}"**

### **Extraction Tips**
- Search for emails containing specific data types
- Look for communications with structured information
- Consider alternative search terms`
    };

    return templates[queryContext.intentType] || templates.find;
  }

  private enrichEmailsForSummary(emails: any[]): any[] {
    return emails.map((email, index) => {
      const subject = email.metadata?.subject || 'No Subject';
      const from = email.metadata?.from || 'Unknown';
      const to = email.metadata?.to || 'Unknown';
      const date = email.metadata?.date ? new Date(email.metadata.date).toLocaleDateString() : 'Recent';
      const content = email.content || email.snippet || '';
      
      // Enhanced content processing - increased from 150 to 500 characters
      const snippet = content.substring(0, 500) + (content.length > 500 ? '...' : '');
      
      return {
        index: index + 1,
        subject,
        from,
        to,
        date,
        content,
        snippet,
        metadata: email.metadata,
        threadId: email.metadata?.threadId,
        labels: email.metadata?.labels || [],
        attachments: email.metadata?.hasAttachments || false,
        urgency: email.metadata?.urgencyLevel || 'normal',
        sentiment: email.metadata?.sentimentScore || 0
      };
    });
  }

  private async generateIntentBasedSummary(emails: any[], queryContext: EmailQueryContext): Promise<string> {
    const emailCount = emails.length;
    
    // Create comprehensive email summaries
    const emailSummaries = emails.map(email => {
      const attachmentInfo = email.attachments ? ' 📎' : '';
      const urgencyIcon = email.urgency === 'urgent' ? '🚨' : email.urgency === 'high' ? '⚠️' : '';
      
      return `**${email.subject}** ${urgencyIcon}${attachmentInfo}
📧 From: ${email.from} → ${email.to}
📅 Date: ${email.date}
📝 Content: ${email.snippet}`;
    });

    // Generate intent-specific prompts
    const prompts = {
      find: this.generateFindPrompt(emailSummaries, queryContext, emailCount),
      summarize: this.generateSummarizePrompt(emailSummaries, queryContext, emailCount),
      analyze: this.generateAnalyzePrompt(emailSummaries, queryContext, emailCount),
      compare: this.generateComparePrompt(emailSummaries, queryContext, emailCount),
      extract: this.generateExtractPrompt(emailSummaries, queryContext, emailCount)
    };

    const selectedPrompt = prompts[queryContext.intentType] || prompts.find;
    
    this.logger.debug('[EMAIL-RAG] Generating intent-based summary:', {
      intentType: queryContext.intentType,
      emailCount,
      complexity: queryContext.queryComplexity
    });
    
    // Use configured token limits without multiplication
    const enhancedTokens = queryContext.dynamicLimits.maxTokens;
    
    const response = await this.openaiService.chat({
      messages: [
        { 
          role: 'system', 
          content: `You are Alfred, a sophisticated email analysis assistant. Provide detailed, well-formatted responses with rich context and actionable insights. Use markdown formatting effectively and maintain a professional yet conversational tone.` 
        },
        { role: 'user', content: selectedPrompt }
      ],
      model: 'gpt-4o-mini',
      temperature: queryContext.dynamicLimits.temperature,
      max_tokens: enhancedTokens
    });

    const summary = response.choices?.[0]?.message?.content || this.generateFallbackSummary(emails, queryContext);
    
    this.logger.debug('[EMAIL-RAG] Generated enhanced summary:', {
      emailCount,
      summaryLength: summary.length,
      tokensUsed: enhancedTokens,
      intentType: queryContext.intentType
    });

    return summary;
  }

  private generateFindPrompt(emailSummaries: string[], queryContext: EmailQueryContext, emailCount: number): string {
    return `## 🔍 Email Search Query Analysis

**User Query:** "${queryContext.query}"
**Results Found:** ${emailCount} emails (showing top results)
**Analysis Scope:** ${queryContext.temporalScope} timeframe

### 📧 Email Communications Found:

${emailSummaries.join('\n\n')}

### Instructions:
Create a comprehensive response that includes:

1. **📊 Search Results Overview** - Brief summary of what was found
2. **🔍 Key Communications** - Highlight most relevant emails with context
3. **👥 Participants** - Key people involved in these communications
4. **📅 Timeline** - When these communications occurred
5. **💡 Insights** - What these emails reveal about the topic
6. **🎯 Next Steps** - Suggested actions or follow-up queries

Format with clear headers, bullet points, and **bold** emphasis for key information.
Focus on providing valuable context about the conversations and relationships.`;
  }

  private generateSummarizePrompt(emailSummaries: string[], queryContext: EmailQueryContext, emailCount: number): string {
    return `## 📊 Email Summarization Request

**User Query:** "${queryContext.query}"
**Emails to Summarize:** ${emailCount} communications
**Context:** ${queryContext.temporalScope} timeframe

### 📧 Email Communications:

${emailSummaries.join('\n\n')}

### Instructions:
Create a detailed summary that includes:

1. **📋 Executive Summary** - High-level overview of all communications
2. **🔑 Key Themes** - Main topics and discussions
3. **📊 Communication Patterns** - Frequency, participants, evolution
4. **🎯 Action Items** - Tasks, decisions, and commitments identified
5. **📈 Outcomes** - Results, conclusions, and resolutions
6. **🚨 Important Notes** - Urgent items, deadlines, or critical information

Provide a comprehensive analysis that captures the essence of these communications.
Use detailed formatting and include specific examples from the emails.`;
  }

  private generateAnalyzePrompt(emailSummaries: string[], queryContext: EmailQueryContext, emailCount: number): string {
    return `## 📈 Email Analysis Request

**User Query:** "${queryContext.query}"
**Analysis Scope:** ${emailCount} emails
**Complexity Level:** ${queryContext.queryComplexity}

### 📧 Email Data for Analysis:

${emailSummaries.join('\n\n')}

### Instructions:
Perform deep analysis and provide:

1. **🔍 Pattern Analysis** - Identify trends, behaviors, and patterns
2. **📊 Communication Dynamics** - Relationships, hierarchies, interaction styles
3. **📈 Temporal Trends** - How communications evolved over time
4. **🎯 Decision Analysis** - Key decisions made and their context
5. **💡 Strategic Insights** - Business implications and recommendations
6. **🚨 Risk Assessment** - Potential issues or concerns identified
7. **📋 Recommendations** - Actionable next steps based on analysis

Focus on providing analytical depth and strategic value.
Include specific evidence from the emails to support your analysis.`;
  }

  private generateComparePrompt(emailSummaries: string[], queryContext: EmailQueryContext, emailCount: number): string {
    return `## ⚖️ Email Comparison Analysis

**User Query:** "${queryContext.query}"
**Comparison Data:** ${emailCount} emails
**Analysis Type:** Comparative analysis

### 📧 Email Communications for Comparison:

${emailSummaries.join('\n\n')}

### Instructions:
Perform comparative analysis including:

1. **📊 Comparison Overview** - What aspects are being compared
2. **📈 Quantitative Differences** - Numbers, frequencies, volumes
3. **🔍 Qualitative Differences** - Tone, style, content variations
4. **📅 Temporal Comparisons** - Changes over time periods
5. **👥 Participant Comparisons** - Different people/groups involved
6. **💡 Key Insights** - What the comparison reveals
7. **📋 Conclusions** - Summary of findings and implications

Structure the response to clearly show differences, similarities, and trends.
Use specific examples and data points from the emails.`;
  }

  private generateExtractPrompt(emailSummaries: string[], queryContext: EmailQueryContext, emailCount: number): string {
    return `## 📋 Email Information Extraction

**User Query:** "${queryContext.query}"
**Source Emails:** ${emailCount} communications
**Extraction Target:** Specific information and data points

### 📧 Email Communications:

${emailSummaries.join('\n\n')}

### Instructions:
Extract and organize:

1. **📊 Extracted Data** - Specific information requested
2. **🔍 Data Sources** - Which emails contained the information
3. **📈 Structured Results** - Organized presentation of findings
4. **🎯 Key Findings** - Most important extracted information
5. **📅 Contextual Information** - When and how this information was communicated
6. **💡 Additional Insights** - Related information discovered
7. **✅ Completeness Assessment** - How comprehensive the extraction is

Present extracted information in a clear, organized format.
Include context and sources for each piece of extracted data.`;
  }

  private generateFallbackSummary(emails: any[], queryContext: EmailQueryContext): string {
    return this.createEnhancedFallbackSummary(emails, queryContext);
  }

  /** Create enhanced fallback summary with good formatting */
  private createEnhancedFallbackSummary(emails: any[], queryContext: EmailQueryContext): string {
    if (emails.length === 0) {
      return `## 📧 Email Search Results\n\n**No emails found** matching your query: "${queryContext.query}"\n\n### 💡 Suggestions\n- Try broadening your search terms\n- Check for different spellings\n- Search for partial names or keywords`;
    }

    const emailCount = emails.length;
    const recentEmails = emails.slice(0, 3);
    
    let summary = `## 📧 Email Analysis Results\n\n`;
    summary += `**Found ${emailCount} email${emailCount > 1 ? 's' : ''}** matching your query: "${queryContext.query}"\n\n`;
    
    summary += `### **Recent Communications**\n`;
    recentEmails.forEach((email, index) => {
      const subject = email.metadata?.subject || 'No Subject';
      const from = email.metadata?.from || 'Unknown';
      const date = email.metadata?.date ? new Date(email.metadata.date).toLocaleDateString() : 'Recent';
      
      summary += `- **${subject}**\n  From: ${from} • ${date}\n\n`;
    });
    
    if (emailCount > 3) {
      summary += `*...and ${emailCount - 3} more emails*\n\n`;
    }
    
    summary += `### 💡 Quick Insights\n`;
    summary += `- **Total conversations:** ${emailCount}\n`;
    summary += `- **Most recent:** ${recentEmails[0]?.metadata?.date ? new Date(recentEmails[0].metadata.date).toLocaleDateString() : 'Recently'}\n`;
    summary += `- **Key participants:** ${this.extractUniqueParticipants(emails).slice(0, 3).join(', ')}`;
    
    return summary;
  }

  /** Extract unique participants from emails */
  private extractUniqueParticipants(emails: any[]): string[] {
    const participants = new Set<string>();
    
    emails.forEach(email => {
      if (email.metadata?.from) {
        // Extract name from email (e.g., "John Doe <john@example.com>" -> "John Doe")
        const name = email.metadata.from.replace(/<[^>]*>/g, '').trim();
        if (name && !name.includes('@')) {
          participants.add(name);
        }
      }
    });
    
    return Array.from(participants);
  }

  private calculateConfidenceScore(emails: any[]): number {
    if (!emails || emails.length === 0) return 0;
    
    const scores = emails.map((email: any) => email.score || 0);
    const avgScore = scores.reduce((sum, score) => sum + score, 0) / scores.length;
    const resultCount = Math.min(emails.length, 10);
    
    const scoreConfidence = Math.min(avgScore, 1);
    const countConfidence = Math.min(resultCount / 5, 1);
    
    return Math.round((scoreConfidence * 0.7 + countConfidence * 0.3) * 100) / 100;
  }

  /**
   * Extract action items from array of email search results
   */
  private async extractActionItemsFromEmails(emails: any[]): Promise<string[]> {
    if (!emails || emails.length === 0) return [];
    
    const allActionItems: string[] = [];
    
    for (const email of emails.slice(0, 5)) { // Limit to first 5 emails
      const content = email.content || email.metadata?.content || '';
      if (content) {
        const actionItems = this.extractActionItems(content);
        allActionItems.push(...actionItems);
      }
    }
    
    // Remove duplicates and limit results
    const uniqueActionItems = [...new Set(allActionItems)];
    return uniqueActionItems.slice(0, 10);
  }

  /**
   * Extract decisions from array of email search results
   */
  private async extractDecisionsFromEmails(emails: any[]): Promise<string[]> {
    if (!emails || emails.length === 0) return [];
    
    const allDecisions: string[] = [];
    
    for (const email of emails.slice(0, 5)) { // Limit to first 5 emails
      const content = email.content || email.metadata?.content || '';
      if (content) {
        const decisions = this.extractDecisions(content);
        allDecisions.push(...decisions);
      }
    }
    
    // Remove duplicates and limit results
    const uniqueDecisions = [...new Set(allDecisions)];
    return uniqueDecisions.slice(0, 10);
  }

  /**
   * PUBLIC METHODS: User management
   */
  async deleteAllUserEmbeddings(userId: string): Promise<{ success: boolean; message: string }> {
    try {
      await this.pineconeService.deleteUserEmbeddings(userId);
      return {
        success: true,
        message: `All embeddings deleted for user ${userId}`
      };
    } catch (error) {
      this.logger.error('[EMAIL-RAG] Failed to delete user embeddings:', error);
      throw error;
    }
  }

  async getUserEmbeddingStatus(userId: string): Promise<any> {
    try {
      const stats = await this.pineconeService.getUserEmbeddingStats(userId);
      return {
        success: true,
        ...stats
      };
    } catch (error) {
      this.logger.error('[EMAIL-RAG] Failed to get user embedding status:', error);
      throw error;
    }
  }
} 