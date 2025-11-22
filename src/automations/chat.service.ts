import { Injectable } from '@nestjs/common';
import { AIService } from '../ai/ai.service';
import { HistoryService } from '../history/history.service';

@Injectable()
export class ChatService {
  constructor(
    private readonly aiService: AIService,
    private readonly historyService: HistoryService,
  ) {}

  async generateResponse(userInput: string, context?: string): Promise<string> {
    try {
      // DISABLED: No longer using history context for performance
      const response = await this.aiService.generateResponse(userInput, context || '');
      // DISABLED: No longer saving to history
      
      return JSON.stringify({
        type: 'chat.response',
        success: true,
        data: {
          response: response,
          context: context || ''
        },
        message: response
      });
    } catch (error) {
      return JSON.stringify({
        type: 'chat.response',
        success: false,
        message: `I apologize, master, but I encountered an issue generating a response: ${error.message}`
      });
    }
  }
} 