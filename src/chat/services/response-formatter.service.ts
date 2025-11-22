import { Injectable, Logger } from '@nestjs/common';
import { AIService } from '../../ai/ai.service';
import { ChatResponseDto } from '../dto/chat.dto';

@Injectable()
export class ResponseFormatterService {
  private readonly logger = new Logger(ResponseFormatterService.name);

  constructor(
    private readonly aiService: AIService,
  ) {}

  /**
   * Generate a conversational chat response without action detection
   */
  async generateChatResponse(message: string, userInfo: any, conversationHistory?: any[]): Promise<ChatResponseDto> {
    try {
      const masterTitle = userInfo?.lastName ? `Master ${userInfo.lastName}` : 'Sir';
      
      // Simplified chat prompt without conversation history
      const chatPrompt = `You are Alfred, a sophisticated AI butler assistant. The user just said: "${message}"

**RESPONSE REQUIREMENTS:**
- Respond professionally and helpfully as Alfred would
- Use **bold text** for important information, names, or key points
- Use bullet points (-) when listing multiple items or suggestions
- Use proper paragraph breaks for readability
- Keep it conversational but polished
- Include actionable suggestions when relevant
- Use markdown formatting to enhance readability

**FORMATTING EXAMPLES:**
- "**Certainly, ${masterTitle}!** I can help you with that."
- "Here are some **key options** to consider:\n\n- Option A - Description\n- Option B - Description"
- "**Important note:** This requires your attention by tomorrow."

**TONE GUIDELINES:**
- Professional but warm
- Helpful and proactive
- Concise but informative
- Use ${masterTitle} appropriately

Generate a well-formatted response:`;

      const aiResponse = await this.aiService.generateText(chatPrompt);
      let finalResponse = aiResponse || `Certainly, ${masterTitle}! I'm here to assist you. How may I help you today?`;
      
      // Enhanced response cleaning and formatting
      finalResponse = finalResponse.trim();
      
      // Ensure proper paragraph spacing
      finalResponse = finalResponse.replace(/\n\n\n+/g, '\n\n');
      
      // Ensure bullet points are properly formatted
      finalResponse = finalResponse.replace(/^\s*[\-\*\+]\s*/gm, '- ');
      
      // Return structured response with type and intent
      return {
        type: 'chat.general',
        intent: 'General conversation and assistance',
        action: 'chat_response',
        success: true,
        response: finalResponse
      };
    } catch (error) {
      this.logger.error('[FORMATTER] Error generating chat response:', error);
      const masterTitle = userInfo?.lastName ? `Master ${userInfo.lastName}` : 'Sir';
      return {
        type: 'chat.general',
        intent: 'General conversation and assistance',
        action: 'chat_response',
        success: false,
        response: `**My apologies, ${masterTitle}.** I encountered a brief issue, but I'm ready to assist you now. How may I help?`
      };
    }
  }

  /**
   * Format orchestrator result into a structured chat response
   */
  formatOrchestratorResult(result: any, userInfo: any): ChatResponseDto {
    const masterTitle = userInfo ? `Master ${userInfo.lastName}` : 'Sir';
    
    // Handle different result types
    if (result.emails) {
      return {
        response: `I've found ${result.count} emails for you, ${masterTitle}.`,
        type: 'email.search',
        intent: `Found ${result.count} emails matching search criteria`,
        action: 'emails_found',
        success: true,
        emails: result.emails
      };
    }
    
    if (result.summary) {
      return {
        response: `Here's the summary you requested, ${masterTitle}:\n\n${result.summary}`,
        type: 'content.summary',
        intent: 'Providing content summary as requested',
        action: 'summary_generated',
        success: true
      };
    }
    
    if (result.draft) {
      return {
        response: `I've prepared a draft email for you, ${masterTitle}.`,
        type: 'email.draft',
        intent: 'Created email draft for review',
        action: 'email_drafted',
        success: true,
        email: result.preview
      };
    }
    
    if (result.events) {
      return {
        response: `I've found ${result.count} calendar events, ${masterTitle}.`,
        type: 'calendar.search',
        intent: `Found ${result.count} calendar events matching criteria`,
        action: 'events_found',
        success: true,
        calendar: result.events
      };
    }
    
    if (result.document) {
      return {
        response: `I've created the document "${result.preview.title}" for you, ${masterTitle}.`,
        type: 'docs.create',
        intent: `Created document: ${result.preview.title}`,
        action: 'document_created',
        success: true,
        document: result.preview
      };
    }
    
    // For multi-agent results
    if (typeof result === 'object' && Object.keys(result).length > 0) {
      const steps = Object.keys(result).map(key => `✓ ${key}: ${JSON.stringify(result[key])}`).join('\n');
      return {
        response: `I've completed the following tasks for you, ${masterTitle}:\n\n${steps}`,
        type: 'workflow.complete',
        intent: `Completed multi-step workflow with ${Object.keys(result).length} tasks`,
        action: 'workflow_completed',
        success: true,
        data: result
      };
    }
    
    // Default response
    return {
      response: `Task completed successfully, ${masterTitle}.`,
      type: 'task.complete',
      intent: 'Task execution completed successfully',
      action: 'task_completed',
      success: true,
      data: result
    };
  }

  /**
   * Create intelligent step completion messages
   */
  createStepCompletionMessage(
    stepResult: string, 
    currentIndex: number, 
    workflowLength: number, 
    currentStep: any
  ): string | null {
    try {
      // Enhanced: Don't create step completion messages for link-based responses
      const isLinkBasedAction = this.isLinkBasedAction(currentStep.action, stepResult);
      
      if (isLinkBasedAction) {
        this.logger.debug('[FORMATTER] Skipping step completion message for link-based action:', {
          action: currentStep.action,
          hasLink: stepResult.includes('http')
        });
        return null;
      }
      
      // Enhanced: Only create step completion messages for actions that need user confirmation
      const needsStepCompletion = this.needsStepCompletionMessage(currentStep.action);
      
      if (!needsStepCompletion) {
        this.logger.debug('[FORMATTER] Skipping step completion message for action that doesn\'t need it:', {
          action: currentStep.action
        });
        return null;
      }
      
      const nextStepNumber = currentIndex + 2;
      const stepType = this.getStepActionType(currentStep.action);
      
      if (nextStepNumber <= workflowLength) {
        return `${stepType} completed successfully! Now for step ${nextStepNumber} of ${workflowLength}:`;
      } else {
        return `${stepType} completed successfully! Moving to final step:`;
      }
    } catch (error) {
      this.logger.error('[FORMATTER] Error creating step completion message:', error);
      return null;
    }
  }

  /**
   * Format multi-step confirmation message
   */
  formatMultiStepMessage(confirmationData: any): string {
    const stepInfo = confirmationData.stepNumber && confirmationData.totalSteps 
      ? `Step ${confirmationData.stepNumber} of ${confirmationData.totalSteps}: `
      : '';
    
    return `${stepInfo}I've prepared the next action for you. Please review and confirm:`;
  }

  /**
   * Create workflow completion response
   */
  createWorkflowCompletionResponse(
    workflowLength: number,
    cumulativeContext: any[],
    links: any[]
  ): any {
    return {
      type: 'workflow.completed',
      success: true,
      message: `All ${workflowLength} actions completed successfully!`,
      data: {
        completedActions: workflowLength,
        totalActions: workflowLength,
        results: cumulativeContext.map(ctx => ({
          action: ctx.action,
          stepId: ctx.stepId,
          timestamp: ctx.timestamp
        })),
        links: links,
        summary: `Completed: ${cumulativeContext.map(ctx => ctx.action).join(', ')}`
      }
    };
  }

  /**
   * Add links to step result for immediate display
   */
  addLinksToStepResult(result: any, links: any[], stepAction: string): any {
    if (links.length === 0) return result;

    try {
      const parsedResult = JSON.parse(result.response);
      parsedResult.data = parsedResult.data || {};
      parsedResult.data.links = links;
      result.response = JSON.stringify(parsedResult);
    } catch (e) {
      // If not JSON, create a structured response
      result.response = JSON.stringify({
        type: stepAction,
        success: true,
        message: result.response,
        data: { links }
      });
    }

    return result;
  }

  // Helper methods

  private isLinkBasedAction(action: string, stepResult: string): boolean {
    const linkBasedActions = ['docs.create', 'docs.update', 'sheets.create', 'sheets.update', 'slides.create', 'slides.update'];
    const hasLink = stepResult.includes('docs.google.com') || stepResult.includes('sheets.google.com') || stepResult.includes('slides.google.com');
    
    return linkBasedActions.includes(action) || hasLink;
  }
  
  private needsStepCompletionMessage(action: string): boolean {
    const actionsNeedingCompletion = [
      'email.send', 
      'email.draft', 
      'email.reply', 
      'email.forward',
      'email.query',
      'email.search',
      'email.summarize',
      'calendar.create',
      'calendar.update',
      'calendar.delete'
    ];
    
    return actionsNeedingCompletion.includes(action);
  }

  private getStepActionType(action: string): string {
    const actionTypeMap: { [key: string]: string } = {
      'email.send': 'Email',
      'email.draft': 'Email draft',
      'email.reply': 'Email reply',
      'email.forward': 'Email forward',
      'email.query': 'Email search',
      'email.search': 'Email search',
      'email.summarize': 'Email summary',
      'docs.create': 'Document',
      'docs.update': 'Document update',
      'sheets.create': 'Spreadsheet',
      'sheets.update': 'Spreadsheet update',
      'slides.create': 'Presentation',
      'slides.update': 'Presentation update',
      'calendar.create': 'Calendar event',
      'calendar.update': 'Calendar update',
      'calendar.delete': 'Calendar deletion'
    };
    
    return actionTypeMap[action] || 'Step';
  }
} 