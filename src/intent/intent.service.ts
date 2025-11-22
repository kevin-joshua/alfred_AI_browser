import { Injectable, Logger } from '@nestjs/common';
import { IntentDetectorService } from '../ai/intent-detector';
import { AutomationRegistry } from '../automations/registry';
import { ContextService } from '../core/context/context.service';
import { Intent, IntentType } from '../interfaces/intent.interface';

@Injectable()
export class IntentService {
  private readonly logger = new Logger(IntentService.name);

  constructor(
    private readonly intentDetector: IntentDetectorService,
    private readonly automationRegistry: AutomationRegistry,
    private readonly contextService: ContextService,
  ) {}

  async processUserInput(userInput: string, userId?: string, conversationId?: string): Promise<{ result: any; success: boolean; error?: string }> {
    this.logger.debug('[INTENT] Processing user input:', { userInput, userId });

    try {
      // Detect intent
      const intent = await this.intentDetector.detectIntent(userInput);
      this.logger.debug('[INTENT] Detected intent:', { 
        type: intent.type, 
        confidence: intent.confidence,
        rawIntent: intent.rawIntent 
      });

      // Validate intent
      if (!(await this.intentDetector.validateIntent(intent))) {
        this.logger.warn('[INTENT] Intent validation failed:', intent);
        const fallbackResponse = await this.generateFallbackResponse(userInput, userId);
        return { result: { output: fallbackResponse }, success: true };
      }

      // Get context if userId is provided
      let context = '';
      if (userId) {
        try {
          context = await this.contextService.getConversationContext(userId, userInput);
        } catch (contextError) {
          this.logger.warn('[INTENT] Failed to get context, continuing without it:', contextError);
          context = `User input: ${userInput}`;
        }
      } else {
        context = `User input: ${userInput}`;
      }

      try {
        // Add userId to parameters for automation services
        const parameters = { ...intent.parameters, userId };
        
        // Use the automation registry to get the appropriate handler
        const intentType = this.mapRawIntentToType(intent.rawIntent || intent.type);
        this.logger.debug('[INTENT] Mapped intent type:', { originalType: intent.type, rawIntent: intent.rawIntent, mappedType: intentType });
        
        const handler = this.automationRegistry.getHandler(intentType);
        this.logger.debug('[INTENT] Executing automation service:', { 
          service: handler.service.constructor.name, 
          method: handler.method
        });
        
        const response = await handler.service[handler.method](userInput, parameters, context);
        return { result: { output: response }, success: true };

      } catch (serviceError) {
        this.logger.error('[INTENT] Service execution failed:', { 
          error: serviceError,
          intent: intent.type,
          rawIntent: intent.rawIntent 
        });
        
        // Try fallback response generation
        this.logger.debug('[INTENT] Attempting fallback response generation');
        const fallbackResponse = await this.generateFallbackResponse(userInput, userId);
        return { result: { output: fallbackResponse }, success: false, error: serviceError.message };
      }

    } catch (error) {
      this.logger.error('[INTENT] Error processing user input:', error);
      const fallbackResponse = await this.generateFallbackResponse(userInput, userId);
      return { result: { output: fallbackResponse }, success: false, error: error.message };
    }
  }

  private mapRawIntentToType(rawIntentOrType: string): IntentType {
    // Map the specific intent strings to the IntentType enum values
    switch (rawIntentOrType) {
      // Email intents
      case 'email.send':
        return 'EMAIL.SEND';
      case 'email.draft':
        return 'EMAIL.DRAFT';
      case 'email.reply':
        return 'EMAIL.REPLY';
      case 'email.forward':
        return 'EMAIL.FORWARD';
      case 'email.summarize':
        return 'EMAIL.SUMMARIZE';
      case 'email.query':
      case 'email.search':
      case 'email.find':
        return 'EMAIL.QUERY';
      
      // Calendar intents
      case 'calendar.create':
      case 'calendar.schedule':
        return 'CALENDAR.CREATE';
      case 'calendar.update':
        return 'CALENDAR.UPDATE';
      case 'calendar.delete':
        return 'CALENDAR.DELETE';
      case 'calendar.list':
      case 'calendar.find':
        return 'CALENDAR.LIST';
      case 'calendar.find_time':
        return 'CALENDAR.FIND_TIME';
      case 'calendar.meet':
      case 'calendar.meet.create':
      case 'meet.create':
      case 'google.meet':
        return 'CALENDAR.MEET.CREATE';
      case 'calendar.meet.schedule':
      case 'meet.schedule':
      case 'schedule.meeting':
        return 'CALENDAR.MEET.SCHEDULE';
      case 'calendar.meet.details':
      case 'meet.details':
      case 'meeting.details':
        return 'CALENDAR.MEET.DETAILS';
      
      // Docs intents
      case 'docs.create':
        return 'DOCS.CREATE';
      case 'docs.update':
        return 'DOCS.UPDATE';
      case 'docs.read':
        return 'DOCS.READ';
      
      // Sheets intents
      case 'sheets.create':
        return 'SHEETS.CREATE';
      case 'sheets.update':
        return 'SHEETS.UPDATE';
      case 'sheets.read':
        return 'SHEETS.READ';
      
      // Slides intents
      case 'slides.create':
        return 'SLIDES.CREATE';
      case 'slides.update':
        return 'SLIDES.UPDATE';
      case 'slides.read':
        return 'SLIDES.READ';
      
      // General intents - handle legacy mappings
      case 'EMAIL':
        return 'EMAIL.SEND'; // Default email action
      case 'CALENDAR':
        return 'CALENDAR.CREATE'; // Default calendar action
      case 'DOCS':
        return 'DOCS.CREATE'; // Default docs action
      case 'SHEETS':
        return 'SHEETS.CREATE'; // Default sheets action
      case 'SLIDES':
        return 'SLIDES.CREATE'; // Default slides action
      
      case 'CHAT':
      case 'chat':
      case 'unknown':
      default:
        return 'CHAT';
    }
  }

  async validateIntent(intent: Intent): Promise<boolean> {
    try {
      const result = await this.intentDetector.validateIntent(intent);
      this.logger.debug('[INTENT] Intent validation result:', { valid: result, intent: intent.type });
      return result;
    } catch (error) {
      this.logger.error('[INTENT] Error validating intent:', error);
      return false;
    }
  }

  private async generateFallbackResponse(userInput: string, userId?: string): Promise<string> {
    try {
      let context = '';
      if (userId) {
        try {
          context = await this.contextService.getConversationContext(userId, userInput);
        } catch (contextError) {
          this.logger.warn('[INTENT] Failed to get context for fallback, continuing without it:', contextError);
          context = `User input: ${userInput}`;
        }
      } else {
        context = `User input: ${userInput}`;
      }
      return await this.automationRegistry.getChatService().generateResponse(userInput, context);
    } catch (fallbackError) {
      this.logger.error('[INTENT] Fallback response generation failed:', fallbackError);
      return 'I apologize, but I encountered an issue while processing your request. Please try again, and if the problem persists, please contact support.';
    }
  }
} 