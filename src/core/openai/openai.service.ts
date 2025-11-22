import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';

@Injectable()
export class OpenAIService {
  private readonly logger = new Logger(OpenAIService.name);
  private openai: OpenAI;

  constructor() {
    if (!process.env.OPENAI_API_KEY_f) {
      throw new Error('OPENAI_API_KEY environment variable not set');
    }

    this.openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY_f,
    });
    
    this.logger.debug('[OPENAI] Service initialized');
  }

  async chat(options: {
    messages: Array<{role: string; content: string}>;
    model?: string;
    temperature?: number;
    max_tokens?: number;
  }): Promise<any> {
    try {
      const { model = 'gpt-4o-mini', temperature = 0.3, max_tokens = 100 } = options;
      
      this.logger.debug('[OPENAI] Sending chat request:', {
        messageCount: options.messages.length,
        model,
        temperature,
        max_tokens,
      });

      const response = await this.openai.chat.completions.create({
        model,
        messages: options.messages as any,
        temperature,
        max_tokens,
      });

      this.logger.debug('[OPENAI] Received chat response:', {
        choices: response.choices?.length || 0,
      });

      return response;
    } catch (error) {
      this.logger.error('[OPENAI] Error in chat:', error);
      throw error;
    }
  }

  async generateCompletion(
    prompt: string,
    options: {
      model?: string;
      temperature?: number;
      maxTokens?: number;
    } = {},
  ): Promise<string> {
    try {
      const { model = 'gpt-4o-mini', temperature = 0.3, maxTokens = 100 } = options;
      
      this.logger.debug('[OPENAI] Sending completion request:', {
        promptLength: prompt.length,
        model,
        temperature,
        maxTokens,
      });

      const response = await this.openai.chat.completions.create({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature,
        max_tokens: maxTokens,
      });

      const content = response.choices[0]?.message?.content || '';
      this.logger.debug('[OPENAI] Received response:', {
        contentLength: content.length,
      });

      return content;
    } catch (error) {
      this.logger.error('[OPENAI] Error in completion:', error);
      throw error;
    }
  }

  async generateEmbedding(text: string): Promise<number[]> {
    try {
      const response = await this.openai.embeddings.create({
        model: "text-embedding-3-large",
        input: text,
        dimensions: 1024 // Add this line to match your index
      });

      return response.data[0].embedding;
    } catch (error) {
      this.logger.error('[OPENAI] Error generating embedding:', error);
      throw error;
    }
  }
} 
