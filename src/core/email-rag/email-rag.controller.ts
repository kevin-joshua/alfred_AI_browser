import { Controller, Post, Delete, Get, Body, Param, Logger } from '@nestjs/common';
import { EmailRAGService } from './email-rag.service';
import { SupabaseService } from '../../supabase/supabase.service';

@Controller('email-rag')
export class EmailRAGController {
  private readonly logger = new Logger(EmailRAGController.name);

  constructor(
    private readonly emailRAGService: EmailRAGService,
    private readonly supabaseService: SupabaseService
  ) {}

  /**
   * Clean userId by removing any extra quotes
   */
  private cleanUserId(userId: string): string {
    if (!userId) return userId;
    
    // Remove any surrounding quotes and trim whitespace
    let cleaned = userId.toString().trim();
    
    // Remove leading and trailing quotes if present
    if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || 
        (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
      cleaned = cleaned.slice(1, -1);
    }
    
    // Handle double-quoted strings (escaped quotes)
    if (cleaned.startsWith('\\"') && cleaned.endsWith('\\"')) {
      cleaned = cleaned.slice(2, -2);
    }
    
    this.logger.debug('[EMAIL-RAG-CONTROLLER] Cleaned userId:', { 
      original: userId, 
      cleaned: cleaned 
    });
    
    return cleaned;
  }

  /**
   * Query emails using advanced RAG
   */
  @Post('query')
  async queryEmails(@Body() body: { query: string; userId: string; options?: any }): Promise<any> {
    try {
      const cleanedUserId = this.cleanUserId(body.userId);
      
      this.logger.debug('[EMAIL-RAG-CONTROLLER] Query request:', {
        query: body.query?.substring(0, 100),
        userId: cleanedUserId
      });

      const result = await this.emailRAGService.queryEmails(
        body.query,
        cleanedUserId,
        body.options || {}
      );

      return {
        success: true,
        data: result
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG-CONTROLLER] Query failed:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Embed all user emails (can take a while for large email volumes)
   */
  @Post('embed-all/:userId')
  async embedAllUserEmails(@Param('userId') userId: string) {
    try {
      const cleanedUserId = this.cleanUserId(userId);
      
      this.logger.log('[EMAIL-RAG-CONTROLLER] Starting email embedding for user:', { 
        original: userId,
        cleaned: cleanedUserId 
      });

      const result = await this.emailRAGService.embedAllUserEmails(cleanedUserId);

      this.logger.log('[EMAIL-RAG-CONTROLLER] Email embedding completed:', {
        userId: cleanedUserId,
        embedded: result.embedded,
        errors: result.errors
      });

      return {
        success: true,
        message: `Successfully embedded ${result.embedded} emails for user ${cleanedUserId}`,
        data: result
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG-CONTROLLER] Email embedding failed:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Check if user has valid authentication tokens
   */
  @Get('auth-status/:userId')
  async checkAuthStatus(@Param('userId') userId: string) {
    try {
      const cleanedUserId = this.cleanUserId(userId);
      
      this.logger.log('[EMAIL-RAG-CONTROLLER] Checking auth status for user:', { 
        original: userId,
        cleaned: cleanedUserId 
      });

      const result = await this.emailRAGService.getUserEmbeddingStatus(cleanedUserId);
      
      // Try to get user tokens to check authentication
      const userTokens = await this.supabaseService.getUserTokens(cleanedUserId);
      
      return {
        success: true,
        message: `Authentication status for user ${cleanedUserId}`,
        data: {
          hasTokens: !!userTokens,
          tokenInfo: userTokens ? {
            hasAccessToken: !!userTokens.access_token,
            hasRefreshToken: !!userTokens.refresh_token,
            expiryDate: userTokens.expiry_date
          } : null,
          embeddingStatus: result
        }
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG-CONTROLLER] Auth status check failed:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Delete all user embeddings from vector database
   */
  @Delete('embeddings/:userId')
  async deleteAllUserEmbeddings(@Param('userId') userId: string) {
    try {
      const cleanedUserId = this.cleanUserId(userId);
      
      this.logger.log('[EMAIL-RAG-CONTROLLER] Deleting all embeddings for user:', { 
        original: userId,
        cleaned: cleanedUserId 
      });

      const result = await this.emailRAGService.deleteAllUserEmbeddings(cleanedUserId);

      this.logger.log('[EMAIL-RAG-CONTROLLER] User embeddings deleted successfully');

      return {
        success: true,
        message: result.message,
        data: result
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG-CONTROLLER] Failed to delete user embeddings:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get user embedding statistics
   */
  @Get('status/:userId')
  async getUserEmbeddingStatus(@Param('userId') userId: string) {
    try {
      const cleanedUserId = this.cleanUserId(userId);
      
      this.logger.debug('[EMAIL-RAG-CONTROLLER] Getting embedding status for user:', { 
        original: userId,
        cleaned: cleanedUserId 
      });

      const result = await this.emailRAGService.getUserEmbeddingStatus(cleanedUserId);

      return {
        success: true,
        data: result
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG-CONTROLLER] Failed to get user embedding status:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Health check for the RAG system
   */
  @Get('health')
  async getHealthStatus() {
    try {
      return {
        success: true,
        status: 'healthy',
        timestamp: new Date().toISOString(),
        service: 'Email RAG System'
      };

    } catch (error) {
      this.logger.error('[EMAIL-RAG-CONTROLLER] Health check failed:', error);
      return {
        success: false,
        status: 'unhealthy',
        error: error.message,
        timestamp: new Date().toISOString()
      };
    }
  }
} 