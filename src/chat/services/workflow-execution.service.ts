import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AutomationRegistry } from '../../automations/registry';
import { AIService } from '../../ai/ai.service';
import { ResponseParserService } from './response-parser.service';

export interface WorkflowStep {
  action: string;
  intent: string;
  parameters: any;
}

export interface WorkflowResult {
  response: string;
  stepFailed: boolean;
  links?: any[];
}

export interface WorkflowContext {
  stepId: string;
  action: string;
  result: string;
  fullResult?: string;
  links?: any[];
  timestamp: string;
  displayContent?: string;
}

@Injectable()
export class WorkflowExecutionService {
  private readonly logger = new Logger(WorkflowExecutionService.name);

  constructor(
    private readonly automationRegistry: AutomationRegistry,
    private readonly aiService: AIService,
    private readonly configService: ConfigService,
    private readonly responseParserService: ResponseParserService,
  ) {}

  /**
   * Execute a single workflow step
   */
  async executeStep(
    step: WorkflowStep,
    userId: string,
    message: string,
    userInfo: any
  ): Promise<WorkflowResult> {
    try {
      this.logger.debug('[WORKFLOW] Executing step:', { 
        action: step.action, 
        intent: step.intent 
      });
      
      let result: string;
      let stepFailed = false;
      
      switch (step.action) {
        case 'email.send':
          result = await this.executeEmailSend(step.parameters, userId);
          break;
          
        case 'docs.create':
          result = await this.executeDocCreate(step.parameters, userId);
          break;
          
        case 'email.summarize':
          result = await this.executeEmailSummarize(step.parameters, userId);
          break;
          
        default:
          result = await this.executeGenericAction(step, message, userId);
      }
      
      // Parse result to determine if step failed
      stepFailed = this.isStepFailure(result);
      
      // Extract links from result
      const links = this.extractLinksFromResult(result, step.action);
      
      // Parse the result to extract conversational message from JSON
      let parsedResponse = result;
      try {
        const parsed = this.responseParserService.parseResponse(result);
        parsedResponse = parsed.response || result;
        this.logger.debug('[WORKFLOW] Parsed response:', { 
          original: result.substring(0, 100),
          parsed: parsedResponse.substring(0, 100)
        });
      } catch (parseError) {
        this.logger.debug('[WORKFLOW] Failed to parse response, using raw result:', parseError.message);
        // Keep the raw result as fallback
      }
      
      return {
        response: parsedResponse,
        stepFailed,
        links
      };
      
    } catch (error) {
      this.logger.error('[WORKFLOW] Error executing step:', error);
      
      return {
        response: JSON.stringify({
          type: step.action || 'unknown',
          success: false,
          message: `Failed to execute ${step.action}: ${error.message}`
        }),
        stepFailed: true
      };
    }
  }

  /**
   * Check if action requires user confirmation
   */
  actionRequiresConfirmation(action: string): boolean {
    const confirmationActions = [
      'email.send', 'email.draft', 'email.reply', 'email.forward',
      'docs.create', 'docs.update',
      'sheets.create', 'sheets.update', 
      'slides.create', 'slides.update',
      'calendar.create', 'calendar.update', 'calendar.delete'
    ];
    
    return confirmationActions.includes(action);
  }

  /**
   * Extract links from step result
   */
  extractLinksFromResult(result: string, action: string): any[] {
    const links = [];
    try {
      if (!result) return links;
      
      let parsedResult;
      try {
        parsedResult = JSON.parse(result);
      } catch (e) {
        // Extract URLs using regex if JSON parsing fails
        const urlRegex = /https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([a-zA-Z0-9-_]+)/g;
        const matches = result.match(urlRegex);
        if (matches) {
          matches.forEach(url => {
            const type = url.includes('/document/') ? 'document' :
                        url.includes('/spreadsheets/') ? 'spreadsheet' :
                        url.includes('/presentation/') ? 'presentation' : 'other';
            
            links.push({
              url: url,
              title: `${action} Result`,
              type: type,
              description: `Open in Google ${type}`
            });
          });
        }
        return links;
      }
      
      // Extract from structured JSON data
      // Check multiple possible locations for URLs
      const possibleUrls = [
        parsedResult?.data?.url,
        parsedResult?.preview?.url,
        parsedResult?.document?.url,
        parsedResult?.output?.preview?.url,
        parsedResult?.output?.document?.url
      ];
      
      const possibleTitles = [
        parsedResult?.data?.title,
        parsedResult?.preview?.title,
        parsedResult?.document?.title,
        parsedResult?.output?.preview?.title,
        parsedResult?.output?.document?.title
      ];
      
      for (let i = 0; i < possibleUrls.length; i++) {
        const url = possibleUrls[i];
        if (url && typeof url === 'string' && url.includes('docs.google.com')) {
          const type = url.includes('/document/') ? 'document' :
                      url.includes('/spreadsheets/') ? 'spreadsheet' :
                      url.includes('/presentation/') ? 'presentation' : 'other';
          
          const title = possibleTitles[i] || `${action} Result`;
          
          links.push({
            url: url,
            title: title,
            type: type,
            description: `Open in Google ${type}`,
            action: action
          });
          
          this.logger.debug('[WORKFLOW] Extracted link from result:', {
            url,
            title,
            type,
            action
          });
          break; // Only extract first valid URL
        }
      }
    } catch (error) {
      this.logger.error('[WORKFLOW] Error extracting links:', error);
    }
    
    return links;
  }

  /**
   * Extract links from multiple workflow results
   */
  extractLinksFromWorkflowResults(contexts: WorkflowContext[]): any[] {
    const links = [];
    const seenUrls = new Set<string>();
    
    try {
      for (const context of contexts) {
        if (context.links && context.links.length > 0) {
          for (const link of context.links) {
            if (!seenUrls.has(link.url)) {
              links.push(link);
              seenUrls.add(link.url);
            }
          }
        }
      }
    } catch (error) {
      this.logger.error('[WORKFLOW] Error extracting workflow links:', error);
    }
    
    return links;
  }

  /**
   * Create lightweight parameters for optimization
   */
  createLightweightParameters(params: any): any {
    if (!params) return {};
    
    return Object.fromEntries(
      Object.entries(params).filter(([key, value]) => 
        !['conversationHistory', 'contextualContent', 'cachedTokens', 'cumulativeSteps'].includes(key) &&
        (typeof value !== 'string' || value.length < 500)
      )
    );
  }

  /**
   * Truncate large results for context
   */
  truncateResult(result: string): string {
    if (typeof result !== 'string') return JSON.stringify(result).substring(0, 300);
    if (result.length <= 500) return result;
    
    try {
      const parsed = JSON.parse(result);
      if (parsed.message && parsed.message.length > 200) {
        parsed.message = parsed.message.substring(0, 200) + '...';
      }
      return JSON.stringify(parsed);
    } catch (e) {
      return result.substring(0, 500) + '...';
    }
  }

  private async executeEmailSend(parameters: any, userId: string): Promise<string> {
    try {
      return await this.automationRegistry.getEmailService().sendDirectEmail(parameters, userId);
    } catch (error) {
      return JSON.stringify({
        type: 'email.send',
        success: false,
        message: `Failed to send email: ${error.message}`
      });
    }
  }

  private async executeDocCreate(parameters: any, userId: string): Promise<string> {
    try {
      const { title, content, actualContent, intelligentTitle, contextSummary, cumulativeSteps, stepContext } = parameters;
      
      const previewContent = parameters.actualContent || parameters.previewContent;
      
      return await this.automationRegistry.getDocsService().createDocument(
        title || intelligentTitle || 'Document from Alfred',
        content || 'Document content',
        userId,
        previewContent,
        intelligentTitle,
        contextSummary,
        cumulativeSteps,
        stepContext
      );
    } catch (error) {
      return JSON.stringify({
        type: 'docs.create',
        success: false,
        message: `Failed to create document: ${error.message}`
      });
    }
  }

  private async executeEmailSummarize(parameters: any, userId: string): Promise<string> {
    try {
      const enhancedParams = {
        ...parameters,
        userId: userId
      };
      return await this.automationRegistry.getEmailService().summarizeEmails(
        parameters.query || parameters.prompt, 
        enhancedParams
      );
    } catch (error) {
      return JSON.stringify({
        type: 'email.summarize',
        success: false,
        message: `Failed to summarize emails: ${error.message}`
      });
    }
  }

  private async executeGenericAction(step: WorkflowStep, message: string, userId: string): Promise<string> {
    try {
      const { action, parameters } = step;
      const handler = this.automationRegistry.getHandler(action.toUpperCase() as any);
      if (!handler) {
        throw new Error(`No handler found for action: ${action}`);
      }

      const enhancedParameters = {
        ...parameters,
        userId: userId
      };

      return await handler.service[handler.method](message, enhancedParameters);
    } catch (error) {
      return JSON.stringify({
        type: step.action || 'unknown',
        success: false,
        message: `Failed to execute ${step.action}: ${error.message}`
      });
    }
  }

  private isStepFailure(result: string): boolean {
    try {
      const parsedResult = JSON.parse(result);
      return !parsedResult.success;
    } catch (parseError) {
      // Legacy format - check for failure indicators
      const failureIndicators = [
        'authentication has expired',
        'Please visit',
        '/auth/login',
        'Google credentials yet',
        'No Google tokens found',
        'invalid_grant',
        'invalid_token',
        'Authentication failed',
        'I apologize, Master',
        'I encountered an issue'
      ];
      
      return failureIndicators.some(indicator => 
        result.toLowerCase().includes(indicator.toLowerCase())
      );
    }
  }
} 