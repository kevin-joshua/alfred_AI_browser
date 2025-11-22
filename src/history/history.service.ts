import { Injectable } from '@nestjs/common';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
}

@Injectable()
export class HistoryService {
  private history: ChatMessage[] = [];
  private readonly maxHistoryLength = 10;

  async addToHistory(userInput: string, response: string): Promise<void> {
    const userMessage: ChatMessage = {
      role: 'user',
      content: userInput,
      timestamp: new Date(),
    };

    const assistantMessage: ChatMessage = {
      role: 'assistant',
      content: response,
      timestamp: new Date(),
    };

    this.history.push(userMessage, assistantMessage);

    // Keep only the most recent messages
    if (this.history.length > this.maxHistoryLength * 2) {
      this.history = this.history.slice(-this.maxHistoryLength * 2);
    }
  }

  async getRecentHistory(): Promise<string> {
    return this.history
      .map((msg) => `${msg.role}: ${msg.content}`)
      .join('\n');
  }

  async clearHistory(): Promise<void> {
    this.history = [];
  }
} 