import { Injectable, Logger } from '@nestjs/common';
import { getSupabase } from '../../supabase/supabase.client';
import { OpenAIService } from '../openai/openai.service';

export interface Message {
  role: 'user' | 'assistant';
  content: string;
}

@Injectable()
export class ContextService {
  private readonly logger = new Logger(ContextService.name);
  private readonly supabase = getSupabase();

  constructor(private readonly openaiService: OpenAIService) {}

  async getRecentMessages(userId: string, limit = 10): Promise<Message[]> {
    try {
      this.logger.debug(`[CONTEXT] Fetching recent messages for user ${userId} with limit ${limit}`);
      
      const { data, error } = await this.supabase
        .from('messages')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        this.logger.error('[CONTEXT] Error fetching recent messages:', error);
        return [];
      }

      return data?.map(msg => ({
        role: msg.role as 'user' | 'assistant',
        content: msg.content
      })) || [];
    } catch (error) {
      this.logger.error('[CONTEXT] Error fetching recent messages:', error);
      return [];
    }
  }

  async saveMessage(userId: string, role: 'user' | 'assistant', content: string): Promise<void> {
    this.logger.debug(`[CONTEXT] Saving message for user ${userId}:`, {
      role,
      contentLength: content.length
    });

    try {
      const { error } = await this.supabase
        .from('messages')
        .insert({
          user_id: userId,
          role,
          content,
          created_at: new Date().toISOString()
        });

      if (error) {
        this.logger.error('[CONTEXT] Supabase error saving message:', {
          error,
          userId,
          role
        });
        throw error;
      }

      this.logger.debug(`[CONTEXT] Successfully saved ${role} message for user ${userId}`);
    } catch (error) {
      this.logger.error('[CONTEXT] Error saving message:', {
        error,
        userId,
        role
      });
      throw error;
    }
  }

  async getConversationContext(userId: string, currentMessage: string): Promise<string> {
    try {
      this.logger.debug(`[CONTEXT] Building conversation context for user ${userId}`);
      
      const recentMessages = await this.getRecentMessages(userId, 5);
      
      if (recentMessages.length === 0) {
        return `User: ${currentMessage}`;
      }

      // Build context from recent messages
      const context = recentMessages
        .reverse() // Show chronological order
        .map(msg => `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`)
        .join('\n');

      return `${context}\nUser: ${currentMessage}`;
    } catch (error) {
      this.logger.error('[CONTEXT] Error building conversation context:', error);
      return `User: ${currentMessage}`;
    }
  }
} 