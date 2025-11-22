import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { IntentService } from '../../intent/intent.service';
import { SupabaseService } from '../../supabase/supabase.service';
import { ResponseParserService } from '../services/response-parser.service';
import { WorkflowExecutionService } from './workflow-execution.service';
import { PreviewGenerationService } from './preview-generation.service';
import { ResponseFormatterService } from './response-formatter.service';
import { ChatRequestDto, ChatResponseDto } from '../dto/chat.dto';
import { AutomationRegistry } from '../../automations/registry';
import * as fs from 'fs';
import * as path from 'path';
import { ContextService } from '../../core/context/context.service';
import { IntentDetectorService } from '../../ai/intent-detector';
import { OrchestratorService } from '../../coordination/orchestrator.service';
import { AIService } from '../../ai/ai.service';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly alfredPrompt: string;

  constructor(
    private readonly intentService: IntentService,
    private readonly supabaseService: SupabaseService,
    private readonly responseParser: ResponseParserService,
    private readonly workflowExecutionService: WorkflowExecutionService,
    private readonly previewGenerationService: PreviewGenerationService,
    private readonly responseFormatterService: ResponseFormatterService,
    private readonly automationRegistry: AutomationRegistry,
    private readonly contextService: ContextService,
    private readonly intentDetector: IntentDetectorService,
    private readonly orchestratorService: OrchestratorService,
    private readonly aiService: AIService,
  ) {
    this.alfredPrompt = this.loadPrompt('chat.txt');
  }

  private loadPrompt(filename: string): string {
    try {
      
      const promptPath = path.join(__dirname, '../../ai/prompts', filename);
      return fs.readFileSync(promptPath, 'utf-8');
    } catch (error) {
      this.logger.error(`[CHAT] Failed to load prompt ${filename}:`, error);
      return `You are Alfred, a sophisticated AI butler. Please assist the user with their request.

Context: {{CONTEXT}}
User: {{INPUT}}
Alfred:`;
    }
  }

  async handleChat(chatRequest: ChatRequestDto): Promise<ChatResponseDto> {
    this.logger.debug('[CHAT] Processing chat request:', { email: chatRequest.email, userId: chatRequest.userId });

    try {
      let userId: string;

      if (chatRequest.userId) {
        // If userId is provided, verify it exists
        const user = await this.supabaseService.getUserById(chatRequest.userId);
        if (!user) {
          throw new BadRequestException('User not found');
        }
        userId = chatRequest.userId;
      } else {
        // If email is provided, get or create user
        const { id } = await this.supabaseService.createOrUpdateUserByEmail(
          chatRequest.email,
          chatRequest.email.split('@')[0],
          { access_token: 'placeholder' }
        );
        userId = id;
      }

      // Use the intent service to process the user input and get response
      this.logger.debug('[CHAT] Processing user input through intent service');
      const intentResult = await this.intentService.processUserInput(chatRequest.message, userId);

      // Parse the response first
      const parsedResponse = this.responseParser.parseResponse(intentResult.result.output);

      // Save the interaction to database with the parsed response message
      await this.saveInteraction(userId, chatRequest.message, parsedResponse.response);
      
      this.logger.debug('[CHAT] Successfully processed chat request');
      return parsedResponse;
    } catch (error) {
      this.logger.error('[CHAT] Error processing chat:', error);
      
      // Fallback response for errors
      const fallbackResponse = "I apologize, but I encountered an issue while processing your request. Please try again, and if the problem persists, please contact support.";
      
      try {
        // Try to save the interaction even if there was an error
        if (chatRequest.userId || chatRequest.email) {
          const userId = chatRequest.userId || chatRequest.email;
          await this.saveInteraction(userId, chatRequest.message, fallbackResponse);
        }
      } catch (saveError) {
        this.logger.error('[CHAT] Failed to save error interaction:', saveError);
      }
      
      return this.responseParser.parseResponse(fallbackResponse);
    }
  }

  async executeConfirmedAction(confirmationDto: {
    userId: string;
    workflowId?: string;
    confirmationData: any;
    approved: boolean;
  }): Promise<ChatResponseDto> {
    this.logger.debug('[CHAT] Executing confirmed action:', {
      userId: confirmationDto.userId,
      approved: confirmationDto.approved,
      hasWorkflow: !!confirmationDto.confirmationData.workflow,
      isLightweight: !!confirmationDto.confirmationData.isLightweight,
      hasAccumulatedLinks: !!confirmationDto.confirmationData.accumulatedLinks
    });

    try {
      if (!confirmationDto.approved) {
        return { response: "Action cancelled as requested." };
      }

      const { step, workflow, currentIndex, message, userId, isLightweight, workflowLength, accumulatedLinks } = confirmationDto.confirmationData;
      const userInfo = await this.getUserInfo(userId);

      // For lightweight confirmations, we need to restore the full step parameters
      let executionStep = step;
      if (isLightweight) {
        // For email actions, restore parameters from preview data if available
        if (step.action === 'email.send') {
          // The preview data contains the full email content
          // This should be handled by the frontend passing the edited content
          this.logger.debug('[CHAT] Executing lightweight email step');
        }
        
        // Restore essential execution parameters
        executionStep = {
          ...step,
          parameters: {
            ...step.parameters,
            userId: userId,
            userRequest: message,
            // Include accumulated links as context
            ...(accumulatedLinks && accumulatedLinks.length > 0 && {
              availableLinks: accumulatedLinks,
              createdResourcesContext: accumulatedLinks.map(link => 
                `${link.title}: ${link.url}`
              ).join('\n')
            })
          }
        };
      }

      // Execute the current step
      const stepResult = await this.executeStep(executionStep, userId, message, userInfo);
      
      // Check if step failed
      if (stepResult.stepFailed) {
        return {
          response: `Action failed: ${stepResult.response}\n\nPlease resolve this issue before proceeding.`
        };
      }
      
      // If this is part of a multi-action workflow, continue
      if (workflow && (workflowLength > 1 || workflow.length > 1)) {
        const nextIndex = (currentIndex || 0) + 1;
        
        // Extract links from current step result
        const currentStepLinks = this.extractLinksFromStepResult(stepResult.response, step.action);
        
        this.logger.debug('[CHAT] Processing multi-action workflow step:', {
          currentIndex,
          nextIndex,
          stepAction: step.action,
          currentStepLinksCount: currentStepLinks.length,
          currentStepUrls: currentStepLinks.map(link => link.url),
          workflowLength: workflow.length,
          stepResult: stepResult.response.substring(0, 200) + '...'
        });
        
        // Create lightweight context for next steps with accumulated links
        const lightweightContext = [{
          stepId: `step_${nextIndex}`,
          action: step.action,
          result: this.truncateResult(stepResult.response),
          fullResult: stepResult.response,
          links: currentStepLinks,
          timestamp: new Date().toISOString()
        }];
        
        // Use continueWorkflowWithResult for remaining steps
        return await this.continueWorkflowWithResult(
          workflow, 
          nextIndex, 
          userId, 
          message, 
          userInfo, 
          stepResult.response, 
          stepResult.stepFailed,
          lightweightContext,
          true // Default to requiring confirmation for executeConfirmedAction
        );
      }

      // Single action - extract links and return result
      const links = this.extractLinksFromStepResult(stepResult.response, step.action);
      if (links.length > 0) {
        try {
          const parsedResult = JSON.parse(stepResult.response);
          parsedResult.data = parsedResult.data || {};
          parsedResult.data.links = links;
          stepResult.response = JSON.stringify(parsedResult);
        } catch (e) {
          // If not JSON, create a structured response
          stepResult.response = JSON.stringify({
            type: step.action,
            success: true,
            message: stepResult.response,
            data: { links }
          });
        }
      }
      
      return stepResult;
      
    } catch (error) {
      this.logger.error('[CHAT] Error executing confirmed action:', error);
      
      const errorMessage = `I apologize, but I encountered an issue executing the confirmed action: ${error.message}`;
      await this.saveInteraction(confirmationDto.userId, 'confirmation_failed', errorMessage);
      
      return {
        response: errorMessage
      };
    }
  }

  private formatMultiStepMessage(confirmationData: any): string {
    const stepInfo = confirmationData.stepNumber && confirmationData.totalSteps 
      ? `Step ${confirmationData.stepNumber} of ${confirmationData.totalSteps}: `
      : '';
    
    return `${stepInfo}I've prepared the next action for you. Please review and confirm:`;
  }

  private async getUserInfo(userId: string): Promise<any> {
    // PERFORMANCE OPTIMIZATION: Cache user info to avoid redundant DB calls
    if (this.userInfoCache.has(userId)) {
      const cached = this.userInfoCache.get(userId);
      if (cached && (Date.now() - cached.timestamp) < 300000) { // 5 minutes cache
        this.logger.debug('[CHAT] Using cached user info:', { userId });
        return cached.data;
      }
    }

    try {
      this.logger.debug('[CHAT] Fetching user info:', { userId });
      const userInfo = await this.supabaseService.getUserById(userId);
      
      // Cache the result
      this.userInfoCache.set(userId, {
        data: userInfo,
        timestamp: Date.now()
      });
      
      return userInfo;
    } catch (error) {
      this.logger.error('[CHAT] Failed to get user info:', error);
      return null;
    }
  }

  // Add user info cache as class property
  private userInfoCache = new Map<string, { data: any; timestamp: number }>();

  async processMessage(chatDto: ChatRequestDto): Promise<ChatResponseDto> {
    this.logger.debug('[CHAT] Processing message:', {
      userId: chatDto.userId,
      email: chatDto.email,
      messageLength: chatDto.message.length,
      requiresConfirmation: chatDto.requiresConfirmation
    });

    try {
      const userId = chatDto.userId;
      const userInfo = await this.getUserInfo(userId);
      
      // REMOVED: No longer fetching conversation context or doing contextual queries
      // Process the message directly without contextual enhancement
      
      // SINGLE OPTIMIZED AI CALL - handles intent detection + workflow creation
      const workflowAnalysis = await this.intentDetector.analyzeWorkflow(chatDto.message);
      
      this.logger.debug('[CHAT] Single AI workflow analysis:', {
        actionCount: workflowAnalysis.actionCount,
        workflowSteps: workflowAnalysis.workflow.length,
        actions: workflowAnalysis.workflow.map(step => step.action)
      });

      // Handle based on action count and workflow validity
      if (workflowAnalysis.actionCount === 0 || !workflowAnalysis.workflow || workflowAnalysis.workflow.length === 0) {
        // General chat response - either no actions detected or empty workflow
        return await this.generateChatResponse(chatDto.message, userInfo, []);
      }

      if (workflowAnalysis.actionCount === 1 && workflowAnalysis.workflow.length === 1) {
        // Single action workflow - ensure we have a valid workflow step
        const firstStep = workflowAnalysis.workflow[0];
        if (!firstStep || !firstStep.action) {
          this.logger.warn('[CHAT] Invalid workflow step detected, falling back to chat', { firstStep });
          return await this.generateChatResponse(chatDto.message, userInfo, []);
        }
        
        return await this.handleSingleAction(firstStep, userId, chatDto.message, userInfo, chatDto.requiresConfirmation);
      }

      // Multi-action workflow - process sequentially
      if (workflowAnalysis.workflow.length > 1) {
        return await this.handleMultiActionWorkflow(workflowAnalysis.workflow, userId, chatDto.message, userInfo, chatDto.requiresConfirmation);
      }

      // Fallback to chat response for any other cases
      this.logger.warn('[CHAT] Unexpected workflow state, falling back to chat', { 
        actionCount: workflowAnalysis.actionCount, 
        workflowLength: workflowAnalysis.workflow.length 
      });
      return await this.generateChatResponse(chatDto.message, userInfo, []);

    } catch (error) {
      this.logger.error('[CHAT] Error processing message:', error);
      const errorMessage = "I apologize, but I encountered an issue processing your request. Please try again.";
      if (chatDto.userId) {
        await this.saveInteraction(chatDto.userId, chatDto.message, errorMessage);
      }
      return { response: errorMessage };
    }
  }

  private async handleSingleAction(step: any, userId: string, message: string, userInfo: any, requiresConfirmation: boolean = true): Promise<ChatResponseDto> {
    this.logger.debug('[CHAT] Handling single action:', {
      action: step.action,
      intent: step.intent,
      requiresConfirmation: this.actionRequiresConfirmation(step.action)
    });

    // Check if confirmation is required (only for create/send actions and if user wants confirmations)
    const needsConfirmation = requiresConfirmation && this.actionRequiresConfirmation(step.action);
    
    if (needsConfirmation) {
      // Create preview for confirmation
      const preview = await this.createPreviewForStep(step, message, userId);
      
      // CRITICAL: Preserve actualContent from preview for document creation
      let preservedParameters = step.parameters || {};
      if (step.action === 'docs.create' && preview?.fullDocumentData?.actualContent) {
        preservedParameters.actualContent = preview.fullDocumentData.actualContent;
        this.logger.debug('[CHAT] Preserving preview content in confirmation data:', {
          hasActualContent: !!preservedParameters.actualContent,
          contentLength: preservedParameters.actualContent?.length
        });
      }
      
      // OPTIMIZATION: Create lightweight confirmation data without heavy objects
      const lightweightConfirmationData = {
        step: {
          action: step.action,
          intent: step.intent,
          parameters: {
            // Include essential parameters plus actualContent for docs
            ...Object.fromEntries(
              Object.entries(preservedParameters).filter(([key, value]) => 
                !['conversationHistory', 'contextualContent', 'cachedTokens'].includes(key) &&
                (typeof value !== 'string' || value.length < 10000) // Allow larger actualContent
              )
            ),
            userId: step.parameters?.userId,
            to: step.parameters?.to,
            subject: step.parameters?.subject,
            title: step.parameters?.title,
            topic: step.parameters?.topic
          }
        },
        message: message.length > 200 ? message.substring(0, 200) + '...' : message,
        userId: userId,
        isLightweight: true // Flag to indicate this is optimized
      };
      
      return {
        response: "I've prepared the following action for you. Please review and confirm:",
        confirmationRequired: true,
        confirmationData: lightweightConfirmationData,
        preview: preview
      };
    }

    // Execute directly for non-confirmation actions (read/query operations)
    const result = await this.executeStep(step, userId, message, userInfo);
    
    // Extract and include links for immediate display
    const links = this.extractLinksFromStepResult(result.response, step.action);
    if (links.length > 0) {
      // Parse the result to add links
      try {
        const parsedResult = JSON.parse(result.response);
        parsedResult.data = parsedResult.data || {};
        parsedResult.data.links = links;
        result.response = JSON.stringify(parsedResult);
      } catch (e) {
        // If not JSON, create a structured response
        result.response = JSON.stringify({
          type: step.action,
          success: true,
          message: result.response,
          data: { links }
        });
      }
    }
    
    return result;
  }

  private async handleMultiActionWorkflow(workflow: any[], userId: string, message: string, userInfo: any, requiresConfirmation: boolean = true): Promise<ChatResponseDto> {
    this.logger.debug('[CHAT] Handling multi-action workflow with performance optimizations:', {
      stepCount: workflow.length,
      actions: workflow.map(step => step.action),
      confirmationsRequired: workflow.filter(step => this.actionRequiresConfirmation(step.action)).length
    });

    // Check if first step requires confirmation (and if user wants confirmations)
    const firstStep = workflow[0];
    const firstStepNeedsConfirmation = requiresConfirmation && this.actionRequiresConfirmation(firstStep.action);
    
    if (firstStepNeedsConfirmation) {
      // Generate preview without heavy cached tokens
      const preview = await this.createPreviewForStep(firstStep, message, userId);
      
      // OPTIMIZATION: Lightweight confirmation data
      const lightweightConfirmationData = {
        step: {
          action: firstStep.action,
          intent: firstStep.intent,
          parameters: this.createLightweightParameters(firstStep.parameters)
        },
        workflow: workflow.map(step => ({
          action: step.action,
          intent: step.intent,
          parameters: this.createLightweightParameters(step.parameters)
        })),
        currentIndex: 0,
        message: message.length > 200 ? message.substring(0, 200) + '...' : message,
        userId: userId,
        isLightweight: true,
        workflowLength: workflow.length
      };
      
      return {
        response: `I've identified ${workflow.length} actions to complete. Let's start with the first one:`,
        confirmationRequired: true,
        confirmationData: lightweightConfirmationData,
        preview: preview
      };
    } else {
      // FIXED: Execute first step and preserve its response for the user
      this.logger.debug('[CHAT] Executing first step without confirmation and preserving response');
      
      const firstResult = await this.executeStep(firstStep, userId, message, userInfo);
      
      // Check if first step failed
      if (firstResult.stepFailed) {
        return {
          response: `I encountered an issue with the first step: ${firstResult.response}\n\nPlease resolve this issue before I can continue with the remaining steps.`
        };
      }

      // CRITICAL FIX: Parse and extract the first step's response content for user display
      let firstStepDisplayContent = '';
      try {
        const parsedFirstResult = JSON.parse(firstResult.response);
        
        // Extract the actual content/message from the first step result
        if (parsedFirstResult.data && parsedFirstResult.data.results) {
          // Email query results
          const results = parsedFirstResult.data.results;
          if (results.summary) {
            firstStepDisplayContent = results.summary;
          } else if (results.directMatches && results.directMatches.length > 0) {
            firstStepDisplayContent = `Found ${results.directMatches.length} emails matching your search.`;
          }
        } else if (parsedFirstResult.message) {
          firstStepDisplayContent = parsedFirstResult.message;
        } else if (typeof parsedFirstResult === 'string') {
          firstStepDisplayContent = parsedFirstResult;
        }
      } catch (e) {
        // If not JSON, use the raw response
        firstStepDisplayContent = firstResult.response;
      }

      // FIXED: If no remaining steps need confirmation, complete workflow immediately
      const remainingSteps = workflow.slice(1);
      const remainingConfirmationSteps = requiresConfirmation ? 
        remainingSteps.filter(step => this.actionRequiresConfirmation(step.action)) : 
        [];
      
      if (remainingConfirmationSteps.length === 0) {
        // Execute all remaining steps and complete workflow
        this.logger.debug('[CHAT] No remaining confirmations needed, executing all remaining steps');
        
        let allResults = [firstResult.response];
        let allLinks: any[] = this.extractLinksFromStepResult(firstResult.response, firstStep.action);
        
        for (let i = 1; i < workflow.length; i++) {
          const stepResult = await this.executeStep(workflow[i], userId, message, userInfo);
          allResults.push(stepResult.response);
          
          // Extract links from each step
          const stepLinks = this.extractLinksFromStepResult(stepResult.response, workflow[i].action);
          allLinks = allLinks.concat(stepLinks);
        }
        
        // Create comprehensive completion response with first step content
        const completionResponse = {
          type: 'workflow.completed',
          success: true,
          message: `All ${workflow.length} actions completed successfully!`,
          firstStepResult: firstStepDisplayContent, // CRITICAL: Include first step result for user
          data: {
            completedActions: workflow.length,
            totalActions: workflow.length,
            results: allResults,
            links: allLinks,
            summary: `Completed: ${workflow.map(step => step.action).join(', ')}`
          }
        };
        
        return {
          response: JSON.stringify(completionResponse)
        };
      }
      
      // Continue with next step in workflow but preserve first step result
      const lightweightContext = [{
        stepId: 'step_1',
        action: firstStep.action,
        result: this.truncateResult(firstResult.response),
        displayContent: firstStepDisplayContent, // CRITICAL: Store display content
        fullResult: firstResult.response,
        timestamp: new Date().toISOString()
      }];
      
      return await this.continueWorkflowWithResult(workflow, 1, userId, message, userInfo, firstResult.response, firstResult.stepFailed, lightweightContext, requiresConfirmation);
    }
  }

  // Helper method to create lightweight parameters
  private createLightweightParameters(params: any): any {
    // Delegate to WorkflowExecutionService
    return this.workflowExecutionService.createLightweightParameters(params);
  }

  // Helper method to truncate large results for context
  private truncateResult(result: string): string {
    // Delegate to WorkflowExecutionService
    return this.workflowExecutionService.truncateResult(result);
  }

  private actionRequiresConfirmation(action: string): boolean {
    // Delegate to WorkflowExecutionService
    return this.workflowExecutionService.actionRequiresConfirmation(action);
  }

  private async continueWorkflowWithResult(workflow: any[], currentIndex: number, userId: string, message: string, userInfo: any, previousResult: string, previousStepFailed: boolean = false, cumulativeContext: any[] = [], requiresConfirmation: boolean = true): Promise<ChatResponseDto> {
    // If previous step failed, stop the workflow
    if (previousStepFailed) {
        return {
        response: `Workflow stopped: ${previousResult}\n\nI cannot continue with the remaining steps until this issue is resolved.`
      };
    }

    if (currentIndex >= workflow.length) {
      // Workflow complete - extract links and create clean response
      const links = this.extractLinksFromWorkflowResults(cumulativeContext);
      
      const cleanResponse = {
        type: 'workflow.completed',
        success: true,
        message: `All ${workflow.length} actions completed successfully!`,
        data: {
          completedActions: workflow.length,
          totalActions: workflow.length,
          results: cumulativeContext.map(ctx => ({
            action: ctx.action,
            stepId: ctx.stepId,
            timestamp: ctx.timestamp
          })),
          links: links
        }
      };
      
      return {
        response: JSON.stringify(cleanResponse),
        isWorkflowComplete: true,
        workflowLinks: links,
        messageType: 'persistent'
      };
    }

    const currentStep = workflow[currentIndex];
    // ENHANCED: Consider both user preference AND action type for confirmation requirement
    const needsConfirmation = requiresConfirmation && this.actionRequiresConfirmation(currentStep.action);
    
    // Log auto mode decision
    this.logger.debug('[CHAT] Auto mode decision:', {
      currentIndex,
      action: currentStep.action,
      requiresConfirmation,
      actionRequiresConfirmation: this.actionRequiresConfirmation(currentStep.action),
      needsConfirmation,
      autoModeEnabled: !requiresConfirmation
    });
    
    // Extract links from previous step result immediately
    const previousStepAction = workflow[currentIndex - 1]?.action || 'unknown';
    const previousStepLinks = this.extractLinksFromStepResult(previousResult, previousStepAction);
    
    // Add current step result to cumulative context for future steps
    const updatedCumulativeContext = [
      ...cumulativeContext,
      {
        stepId: `step_${currentIndex}`,
        action: previousStepAction,
        result: this.truncateResult(previousResult),
        fullResult: previousResult, // Keep full result for link extraction
        links: previousStepLinks, // Store extracted links separately
        timestamp: new Date().toISOString()
      }
    ];

    // Extract accumulated links from all previous steps for context
    const accumulatedLinks = this.extractLinksFromWorkflowResults(updatedCumulativeContext);
    
    this.logger.debug('[CHAT] Cumulative context and links:', {
      currentIndex,
      contextSteps: updatedCumulativeContext.length,
      previousStepLinksCount: previousStepLinks.length,
      accumulatedLinksCount: accumulatedLinks.length,
      accumulatedUrls: accumulatedLinks.map(link => link.url),
      allStepIds: updatedCumulativeContext.map(ctx => ctx.stepId)
    });
    
    // ENHANCED: Use AI to craft intelligent parameters based on cumulative context (but with lightweight data)
    const enhancedParameters = await this.craftIntelligentParametersLightweight(currentStep, {
      stepNumber: currentIndex + 1,
      totalSteps: workflow.length,
      action: currentStep.action,
      intent: currentStep.intent,
      parameters: currentStep.parameters,
      previousSteps: updatedCumulativeContext,
      latestResult: this.truncateResult(previousResult),
      userRequest: message.length > 200 ? message.substring(0, 200) + '...' : message,
      accumulatedLinks: accumulatedLinks // Pass accumulated links as context
    }, userInfo);
    
    // Update step with AI-crafted parameters
    currentStep.parameters = enhancedParameters;

    if (needsConfirmation) {
      // ONLY generate preview when confirmation is actually needed
      this.logger.debug('[CHAT] Generating preview for confirmation step:', {
        action: currentStep.action,
        stepNumber: currentIndex + 1
      });
      
      const preview = await this.createPreviewForStep(currentStep, message, userId);
      
      // OPTIMIZATION: Lightweight confirmation data for multi-step
      const lightweightConfirmationData = {
        step: {
          action: currentStep.action,
          intent: currentStep.intent,
          parameters: this.createLightweightParameters(currentStep.parameters)
        },
        workflow: workflow.map(step => ({
          action: step.action,
          intent: step.intent,
          parameters: this.createLightweightParameters(step.parameters)
        })),
        currentIndex: currentIndex,
        message: message.length > 200 ? message.substring(0, 200) + '...' : message,
        userId: userId,
        isLightweight: true,
        workflowLength: workflow.length,
        accumulatedLinks: accumulatedLinks, // Include accumulated links in confirmation
        firstStepDisplayContent: cumulativeContext.length > 0 ? cumulativeContext[0].displayContent : undefined // CRITICAL: Pass first step content
      };
      
      // NEW: Create smart step completion message that will disappear after user action
      const stepCompletionMessage = this.createStepCompletionMessage(previousResult, currentIndex, workflow.length, currentStep);
      
      // ENHANCED: Include first step content if available
      let enhancedStepMessage = stepCompletionMessage;
      if (currentIndex === 1 && cumulativeContext.length > 0 && cumulativeContext[0].displayContent) {
        // This is the second step, and we have first step display content
        const firstStepContent = cumulativeContext[0].displayContent;
        enhancedStepMessage = `**First Step Results:**\n${firstStepContent}\n\n---\n\n${stepCompletionMessage}`;
        
        this.logger.debug('[CHAT] Including first step content in confirmation:', {
          firstStepContent: firstStepContent.substring(0, 100),
          currentStep: currentIndex,
          currentAction: currentStep.action
        });
      }
      
      return {
        response: enhancedStepMessage,
        confirmationRequired: true,
        confirmationData: lightweightConfirmationData,
        preview: preview,
        messageType: 'step_completion', // NEW: Special message type for step completions
        isStepCompletion: true, // NEW: Flag to identify step completion messages
        stepIndex: currentIndex + 1, // Fix: currentIndex is 0-based, display should be 1-based
        totalSteps: workflow.length
      };
    } else {
      // AUTO MODE: Execute directly without preview generation
      this.logger.debug('[CHAT] Auto mode: Executing step without preview:', {
        action: currentStep.action,
        stepNumber: currentIndex + 1,
        autoModeEnabled: !requiresConfirmation
      });
      
      // Execute step immediately and continue to next
      const stepResult = await this.executeStep(currentStep, userId, message, userInfo);
      
      // Extract links from current step for immediate inclusion
      const currentStepLinks = this.extractLinksFromStepResult(stepResult.response, currentStep.action);
      
      // Enhanced context for next step with display content
      const enhancedContext = [{
        stepId: `step_${currentIndex + 1}`,
        action: currentStep.action,
        result: this.truncateResult(stepResult.response),
        displayContent: this.extractDisplayContent(stepResult.response, currentStep.action),
        fullResult: stepResult.response,
        links: currentStepLinks,
        timestamp: new Date().toISOString()
      }];
      
      return await this.continueWorkflowWithResult(
        workflow, 
        currentIndex + 1, 
        userId, 
        message, 
        userInfo, 
        stepResult.response, 
        stepResult.stepFailed, 
        [...updatedCumulativeContext, ...enhancedContext], 
        requiresConfirmation // Pass through auto mode setting
      );
    }
  }

  // NEW: Create intelligent step completion messages
  private createStepCompletionMessage(
    stepResult: string, 
    currentIndex: number, 
    workflowLength: number, 
    currentStep: any
  ): string {
    try {
      // ENHANCED: Don't create step completion messages for link-based responses (docs, sheets, slides)
      const isLinkBasedAction = this.isLinkBasedAction(currentStep.action, stepResult);
      
      if (isLinkBasedAction) {
        this.logger.debug('[CHAT] Skipping step completion message for link-based action:', {
          action: currentStep.action,
          hasLink: stepResult.includes('http')
        });
        return null; // No step completion message for link-based responses
      }
      
      // ENHANCED: Only create step completion messages for actions that need user confirmation or follow-up
      const needsStepCompletion = this.needsStepCompletionMessage(currentStep.action);
      
      if (!needsStepCompletion) {
        this.logger.debug('[CHAT] Skipping step completion message for action that doesn\'t need it:', {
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
      this.logger.error('[CHAT] Error creating step completion message:', error);
      return null;
    }
  }

  /** Check if this is a link-based action that doesn't need step completion messages */
  private isLinkBasedAction(action: string, stepResult: string): boolean {
    const linkBasedActions = ['docs.create', 'docs.update', 'sheets.create', 'sheets.update', 'slides.create', 'slides.update'];
    const hasLink = stepResult.includes('docs.google.com') || stepResult.includes('sheets.google.com') || stepResult.includes('slides.google.com');
    
    return linkBasedActions.includes(action) || hasLink;
  }
  
  /** Check if this action needs a step completion message */
  private needsStepCompletionMessage(action: string): boolean {
    // Only these actions need step completion messages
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

  /** Get human-readable action type for step completion messages */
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

  /** Batch save workflow interactions for performance */
  private async batchSaveWorkflowInteractions(
    userId: string, 
    userMessage: string, 
    finalResponse: string, 
    cumulativeContext: any[]
  ): Promise<void> {
    try {
      // Save the initial user message
      await this.supabaseService.saveMessage(userId, 'user', userMessage);
      
      // Save intermediate step results if significant
      for (const context of cumulativeContext) {
        if (context.result && context.result.length > 100) {
          await this.supabaseService.saveMessage(
            userId, 
            'assistant', 
            `Step ${context.stepId}: ${context.action} completed`
          );
        }
      }
      
      // Save the final response
      await this.supabaseService.saveMessage(userId, 'assistant', finalResponse);
      
      this.logger.debug('[CHAT] Batch saved workflow interactions:', {
        userId,
        stepsCount: cumulativeContext.length
      });
    } catch (error) {
      this.logger.error('[CHAT] Failed to batch save workflow interactions:', error);
      // Don't throw - this is non-critical
    }
  }

  // Lightweight version of parameter crafting to avoid large payloads
  private async craftIntelligentParametersLightweight(step: any, context: any, userInfo: any): Promise<any> {
    try {
      this.logger.debug('[CHAT] Crafting lightweight parameters for step:', {
        action: step.action,
        intent: step.intent,
        stepNumber: context.stepNumber,
        hasAccumulatedLinks: context.accumulatedLinks?.length > 0
      });

      // Build enhanced parameters with lightweight data only
      const enhancedParameters = {
        ...this.createLightweightParameters(step.parameters),
        userId: userInfo?.id,
        userRequest: context.userRequest,
        stepContext: {
          stepNumber: context.stepNumber,
          totalSteps: context.totalSteps,
          action: step.action,
          intent: step.intent
        }
      };

      // Only add actual content for dependent steps, and truncate it
      if (step.parameters?.useContextFrom && context.latestResult) {
        enhancedParameters.actualContent = this.truncateResult(context.latestResult);
      }

      // Add accumulated links as context for steps that might reference them
      if (context.accumulatedLinks && context.accumulatedLinks.length > 0) {
        enhancedParameters.availableLinks = context.accumulatedLinks;
        
        // For email.send actions, include links summary in context
        if (step.action === 'email.send') {
          const linksSummary = context.accumulatedLinks.map(link => 
            `${link.title}: ${link.url}`
          ).join('\n');
          enhancedParameters.createdResourcesContext = linksSummary;
        }
      }

      return enhancedParameters;

    } catch (error) {
      this.logger.error('[CHAT] Error crafting lightweight parameters:', error);
      return this.createLightweightParameters(step.parameters);
    }
  }

  private async createPreviewForStep(step: any, message: string, userId: string): Promise<any> {
    // Delegate to PreviewGenerationService
    return await this.previewGenerationService.createPreviewForStep(step, message, userId);
  }

  private async executeStep(step: any, userId: string, message: string, userInfo: any): Promise<ChatResponseDto> {
    // Delegate to WorkflowExecutionService
    const result = await this.workflowExecutionService.executeStep(step, userId, message, userInfo);
    
    // Save successful interactions
    if (!result.stepFailed) {
      await this.saveInteraction(userId, step.action, result.response);
    }
    
    return {
      response: result.response,
      stepFailed: result.stepFailed
    };
  }

  private isStepFailure(result: string): boolean {
    // Check if result indicates an authentication or system failure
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





  private async createEmailPreview(message: string, parameters: any, userId: string): Promise<any> {
    try {
      this.logger.debug('[CHAT] Creating email preview with parameters:', {
        to: parameters.to,
        subject: parameters.subject,
        hasActualContent: !!parameters.actualContent,
        userRequest: parameters.userRequest,
        useContextFrom: parameters.useContextFrom
      });

      // CRITICAL: Match the exact same logic as sendDirectEmail
      let emailPrompt: string;
      let contentToUse: string = '';
      
      // Determine what content to use based on step dependency
      if (parameters.useContextFrom && parameters.actualContent) {
        // This step uses content from a specific previous step
        contentToUse = parameters.actualContent;
        this.logger.debug('[CHAT] Using actual content from previous step:', { 
          contextFrom: parameters.useContextFrom,
          contentLength: contentToUse.length 
        });
      } else if (parameters.content) {
        // Direct content provided
        contentToUse = parameters.content;
      }

      // Build the prompt based on user's actual request
      if (parameters.userRequest) {
        emailPrompt = `${parameters.userRequest}
        
Recipient: ${parameters.to}
Subject: ${parameters.subject}
${contentToUse ? `Content to include: ${contentToUse}` : ''}

Create a professional email that directly fulfills the user's request.`;
      } else {
        emailPrompt = `Draft an email to ${parameters.to} with subject "${parameters.subject || 'Email from Alfred'}"
        
${contentToUse ? `Content to include: ${contentToUse}` : `Content: ${parameters.content || 'Professional email content'}`}`;
      }

      this.logger.debug('[CHAT] Email prompt created:', { promptLength: emailPrompt.length });

      // Generate email content using AI - same method as sendDirectEmail
      const emailContent = await this.automationRegistry.getEmailService().draftEmail(emailPrompt, parameters);
      
      // Parse the JSON response - same parsing as sendDirectEmail
      let parsedEmail;
      try {
        parsedEmail = JSON.parse(emailContent);
        this.logger.debug('[CHAT] Successfully parsed email preview:', {
          to: parsedEmail.data?.to || parsedEmail.to,
          subject: parsedEmail.data?.subject || parsedEmail.subject,
          bodyLength: parsedEmail.data?.body?.length || parsedEmail.body?.length
        });
        
        // Extract from the new format if needed
        if (parsedEmail.data) {
          parsedEmail = parsedEmail.data;
        }
      } catch (parseError) {
        this.logger.warn('[CHAT] Failed to parse email JSON, generating fresh content:', parseError);
        
        // Generate actual email content instead of using placeholder
        try {
          const freshEmailPrompt = `Generate a professional email:
To: ${parameters.to}
Subject: ${parameters.subject || 'Project Updates'}
User Request: ${parameters.userRequest || emailPrompt}
${contentToUse ? `Content to include: ${contentToUse}` : ''}

Create a professional email with actual content about the topic mentioned in the user's request. No placeholder text.

Return JSON format:
{
  "to": "${parameters.to}",
  "subject": "${parameters.subject || 'Professional Email'}",
  "body": "Actual email content with greeting, relevant content about the topic, and proper closing. NO placeholder text."
}`;

          const freshContent = await this.aiService.generateText(freshEmailPrompt);
          const freshMatch = freshContent.match(/\{[\s\S]*\}/);
          if (freshMatch) {
            parsedEmail = JSON.parse(freshMatch[0]);
          } else {
            // Ultimate fallback with actual content
            const topic = parameters.subject?.toLowerCase().includes('project') ? 'project updates' : 'your request';
            parsedEmail = {
              to: parameters.to || 'recipient@example.com',
              subject: parameters.subject || 'Professional Email',
              body: `Dear Recipient,\n\nI hope this email finds you well.\n\nI wanted to reach out to you regarding ${topic}. Here are some key points:\n\n• Current status and progress updates\n• Next steps and upcoming milestones\n• Any important information you should be aware of\n\nPlease let me know if you have any questions or need additional information.\n\nBest regards`
            };
          }
        } catch (retryError) {
          this.logger.error('[CHAT] Failed to generate fresh email content:', retryError);
          // Final fallback with actual content
          const topic = parameters.subject?.toLowerCase().includes('project') ? 'project updates' : 'your request';
          parsedEmail = {
            to: parameters.to || 'recipient@example.com',
            subject: parameters.subject || 'Professional Email',
            body: `Dear Recipient,\n\nI hope this email finds you well.\n\nI wanted to reach out to you regarding ${topic}. Here are some key points:\n\n• Current status and progress updates\n• Next steps and upcoming milestones\n• Any important information you should be aware of\n\nPlease let me know if you have any questions or need additional information.\n\nBest regards`
          };
        }
      }
      
      // Ensure we have the correct recipient (prioritize step parameters)
      const finalTo = parameters.to || parsedEmail.to || 'Not specified';
      const finalSubject = parameters.subject || parsedEmail.subject || 'Not specified';
      const finalBody = parsedEmail.body || contentToUse || 'Email content will be generated';
      
      // Extract CC and BCC from parsed email or parameters
      const finalCc = parameters.cc || parsedEmail.cc || null;
      const finalBcc = parameters.bcc || parsedEmail.bcc || null;
      
      this.logger.debug('[CHAT] Final email preview details:', {
        to: finalTo,
        cc: finalCc || 'none',
        bcc: finalBcc || 'none',
        subject: finalSubject,
        bodyLength: finalBody.length,
        usingActualContent: !!contentToUse
      });
      
      // Return structured JSON for frontend consumption
      const emailPreviewData: any = {
        to: finalTo,
        subject: finalSubject,
        body: finalBody
      };
      
      // Only include CC/BCC in preview if they exist
      if (finalCc) {
        emailPreviewData.cc = finalCc;
      }
      if (finalBcc) {
        emailPreviewData.bcc = finalBcc;
      }
      
      // Show preview with context indication
      const contextNote = contentToUse ? " (Using content from previous step)" : "";
      
      // Return structured JSON format for frontend consumption
      return {
        type: 'email',
        action: 'Send Email',
        details: emailPreviewData,
        previewData: emailPreviewData, // Include full data for editing
        fullEmailData: emailPreviewData, // Complete email object for execution
        confirmMessage: `Send email to ${finalTo}${contextNote}?`,
        summary: `Email to ${finalTo} with subject "${finalSubject}"`
      };

    } catch (error) {
      this.logger.error('[CHAT] Failed to create email preview:', error);
      return {
        type: 'email',
        action: 'Send Email',
        details: {
          to: parameters.to || 'Not specified',
          subject: parameters.subject || 'Email from Alfred',
          body: 'Email content will be generated'
        },
        confirmMessage: `Send email to ${parameters.to || 'recipient'}?`,
        error: error.message
      };
    }
  }

  private truncateForPreview(text: string, maxLength: number = 200): string {
    if (!text || text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '... [truncated for preview]';
  }

  private async createDocPreview(message: string, parameters: any): Promise<any> {
    try {
      this.logger.debug('[CHAT] Creating document preview with REAL content generation:', {
        title: parameters.title,
        topic: parameters.topic,
        hasActualContent: !!parameters.actualContent
      });

      const title = parameters.title || parameters.topic || 'Professional Document';
      const topic = parameters.topic || parameters.content || message || 'your request';
      
      // GENERATE REAL PREVIEW CONTENT that will be reused for actual document creation
      let previewContent = '';
      
      if (parameters.actualContent && parameters.actualContent.trim().length > 50) {
        // Use existing content from previous step
        previewContent = parameters.actualContent;
        this.logger.debug('[CHAT] Using actualContent for preview');
      } else {
        // Generate real content for preview (will be reused in document creation)
        this.logger.debug('[CHAT] Generating real preview content with AI');
        
        const previewPrompt = `Create a comprehensive document about: ${title}

Topic: ${topic}

Generate a well-structured document with:
- Clear markdown headings (# ## ###)
- Professional business content 
- Multiple detailed sections
- Actionable information
- 4-5 substantial sections with real content

Write the complete document content now:`;

        previewContent = await this.aiService.generateText(previewPrompt);
        
        // Ensure proper title formatting
        if (!previewContent.startsWith('#')) {
          previewContent = `# ${title}\n\n${previewContent}`;
        }
      }

      // Return preview with REAL content
      const documentPreviewData = {
        title: title,
        content: previewContent, // REAL content that users can review
        contentLength: previewContent.length,
        hasGeneratedContent: true, // This is real generated content
        contentType: 'document',
        actualContent: previewContent, // Pass this to document creation to avoid duplicate AI call
        sections: this.countDocumentSections(previewContent)
      };

      this.logger.debug('[CHAT] Real preview created with AI content:', {
        contentLength: previewContent.length,
        sections: documentPreviewData.sections
      });

      return {
        type: 'document',
        action: 'Create Google Document',
        details: documentPreviewData,
        previewData: documentPreviewData,
        fullDocumentData: documentPreviewData,
        confirmMessage: `Create document "${title}"?`,
        summary: `Create document "${title}" with ${documentPreviewData.sections} sections`
      };

    } catch (error) {
      this.logger.error('[CHAT] Failed to create document preview:', error);
      return {
        type: 'document',
        action: 'Create Google Document',
        details: {
          title: parameters.title || 'Professional Document',
          content: 'Document content will be generated based on your request.',
          contentLength: 0,
          hasGeneratedContent: false,
          contentType: 'document'
        },
        confirmMessage: `Create document "${parameters.title || 'Professional Document'}"?`,
        error: error.message
      };
    }
  }

  // Helper method to count sections
  private countDocumentSections(content: string): number {
    const headingMatches = content.match(/^#{1,6}\s+/gm);
    return headingMatches ? headingMatches.length : 1;
  }

  // SIMPLIFIED: Generate chat response without conversation history
  private async generateChatResponse(message: string, userInfo: any, _conversationHistory?: any[]): Promise<ChatResponseDto> {
    // Delegate to ResponseFormatterService
    return await this.responseFormatterService.generateChatResponse(message, userInfo, _conversationHistory);
  }

  // Helper method to extract links from a single step result
  private extractLinksFromStepResult(result: string, action: string): any[] {
    // Delegate to WorkflowExecutionService
    return this.workflowExecutionService.extractLinksFromResult(result, action);
  }

  // Helper method to extract links from workflow results
  private extractLinksFromWorkflowResults(cumulativeContext: any[]): any[] {
    // Delegate to WorkflowExecutionService
    return this.workflowExecutionService.extractLinksFromWorkflowResults(cumulativeContext);
  }

  private async createSheetPreview(message: string, parameters: any): Promise<any> {
    return {
      type: 'spreadsheet',
      action: 'Create Google Spreadsheet',
      details: {
        title: parameters.title || 'New Spreadsheet',
        type: parameters.type || 'general',
        description: 'Spreadsheet will be created with appropriate headers and structure'
      },
      confirmMessage: `Create spreadsheet "${parameters.title || 'New Spreadsheet'}"?`
    };
  }

  private async createSlidesPreview(message: string, parameters: any): Promise<any> {
    return {
      type: 'presentation',
      action: 'Create Google Slides',
      details: {
        title: parameters.title || 'New Presentation',
        topic: parameters.topic || 'general',
        slideCount: parameters.slideCount || 'Multiple slides'
      },
      confirmMessage: `Create presentation "${parameters.title || 'New Presentation'}"?`
    };
  }

  /** Create structured calendar preview for frontend consumption */
  private async createCalendarPreview(message: string, parameters: any): Promise<any> {
    try {
      this.logger.debug('[CHAT] Creating calendar preview with structured data:', {
        title: parameters.title,
        date: parameters.date,
        time: parameters.time,
        duration: parameters.duration,
        attendees: parameters.attendees
      });
      const now = new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
      // Generate calendar event using AI service
      const calendarPrompt = `Create calendar event: ${message}  The current date and time is: ${now} (IST)

Use this exact timestamp to resolve all relative time references in the user prompt.
For example:
- "today" = the date component of the current timestamp
- "tomorrow" = current date + 1
- "next Monday" = next Monday *after* this date
- If the user gives time like "7:30 PM today", combine it with the resolved date.
`;
      const calendarContent = await this.aiService.generateCalendarEvent(calendarPrompt);
      
      // Parse calendar response
      let parsedEvent;
      try {
        parsedEvent = this.parseCalendarResponse(calendarContent);
      } catch (parseError) {
        this.logger.warn('[CHAT] Failed to parse calendar response, using fallback');
        parsedEvent = this.createCalendarFallback(parameters);
      }

      // Create structured calendar data
      const calendarPreviewData = {
        title: parsedEvent.title || parameters.title || 'New Event',
        start: parsedEvent.start || this.generateDefaultStart(parameters),
        end: parsedEvent.end || this.generateDefaultEnd(parameters),
        description: parsedEvent.description || `Event: ${parsedEvent.title || parameters.title}`,
        location: parsedEvent.location || parameters.location || 'Virtual Meeting',
        attendees: parsedEvent.attendees || parameters.attendees || [],
        reminders: parsedEvent.reminders || '15 minutes before',
        eventType: 'calendar'
      };

      return {
        type: 'calendar',
        action: 'Create Calendar Event',
        details: calendarPreviewData,
        previewData: calendarPreviewData,
        fullCalendarData: calendarPreviewData,
        confirmMessage: `Create calendar event "${calendarPreviewData.title}"?`,
        summary: `Create event "${calendarPreviewData.title}" on ${this.formatDateForPreview(calendarPreviewData.start)}`
      };

    } catch (error) {
      this.logger.error('[CHAT] Failed to create calendar preview:', error);
    return {
      type: 'calendar',
      action: 'Create Calendar Event',
      details: {
        title: parameters.title || 'New Event',
          start: 'TBD',
          end: 'TBD',
          description: 'Calendar event will be created based on your request',
          location: 'TBD',
          attendees: [],
          eventType: 'calendar'
        },
        confirmMessage: `Create calendar event "${parameters.title || 'New Event'}"?`,
        error: error.message
      };
    }
  }

  /** Parse calendar response from AI service */
  private parseCalendarResponse(content: string): any {
    const lines = content.split('\n');
    const event: any = {};
    
    for (const line of lines) {
      if (line.includes('Title:')) {
        event.title = line.split('Title:')[1]?.trim();
      } else if (line.includes('Start:')) {
        event.start = line.split('Start:')[1]?.trim();
      } else if (line.includes('End:')) {
        event.end = line.split('End:')[1]?.trim();
      } else if (line.includes('Description:')) {
        event.description = line.split('Description:')[1]?.trim();
      } else if (line.includes('Location:')) {
        event.location = line.split('Location:')[1]?.trim();
      } else if (line.includes('Attendees:')) {
        const attendeeStr = line.split('Attendees:')[1]?.trim();
        event.attendees = attendeeStr ? attendeeStr.split(',').map(a => a.trim()) : [];
      }
    }
    
    return event;
  }

  /** Create calendar fallback data */
  private createCalendarFallback(parameters: any): any {
    return {
      title: parameters.title || 'New Event',
      start: parameters.date || 'TBD',
      end: parameters.endDate || 'TBD',
      description: parameters.description || 'Calendar event',
      location: parameters.location || 'Virtual Meeting',
      attendees: parameters.attendees || []
    };
  }

  /** Generate default start time for calendar events */
  private generateDefaultStart(parameters: any): string {
    if (parameters.date) return parameters.date;
    
    // Default to next business day at 10 AM
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    return tomorrow.toISOString();
  }

  /** Generate default end time for calendar events */
  private generateDefaultEnd(parameters: any): string {
    if (parameters.endDate) return parameters.endDate;
    
    // Default to 1 hour after start
    const start = new Date(this.generateDefaultStart(parameters));
    start.setHours(start.getHours() + 1);
    return start.toISOString();
  }

  /** Format date for preview display */
  private formatDateForPreview(dateStr: string): string {
    try {
      const date = new Date(dateStr);
      return date.toLocaleDateString() + ' at ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return dateStr;
    }
  }

  private createActionPreview(confirmationData: any): any {
    // Format confirmation data into a nice preview
    return {
      type: confirmationData.type || 'action',
      action: confirmationData.action || 'Execute Action',
      details: confirmationData.preview || confirmationData,
      confirmMessage: confirmationData.message || 'Proceed with this action?'
    };
  }

  private formatOrchestratorResult(result: any, userInfo: any): ChatResponseDto {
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

  async confirmAction(chatDto: ChatRequestDto): Promise<ChatResponseDto> {
    this.logger.debug('[CHAT] Processing confirmation:', {
      userId: chatDto.userId,
      email: chatDto.email,
      messageLength: chatDto.message.length
    });

    try {
      const userId = chatDto.userId;
      const userInfo = await this.getUserInfo(userId);
      const userContext = await this.contextService.getConversationContext(userId, chatDto.message);
      
      // Enhanced context with user info
      const enhancedContext = userInfo 
        ? `${userContext}\n\nUser Information: Name: ${userInfo.name}, Address as: Master ${userInfo.lastName}`
        : userContext;
      
      // Detect what action to confirm
      const intent = await this.intentDetector.detectIntent(chatDto.message);
      this.logger.debug('[CHAT] Detected confirmation intent:', { 
        intent: intent.type, 
        rawIntent: intent.rawIntent 
      });
      
      // Add user info to parameters
      const enhancedParameters = {
        userId,
        ...intent.parameters,
        userInfo
      };
      
      let response: string;
      
      // Map intent to actual execution method
      const intentType = intent.rawIntent || intent.type;
      
      switch (intentType) {
        case 'email.send':
        case 'email.draft':
        case 'EMAIL':
          // For email confirmations, use sendDirectEmail to actually send
          const emailParams = {
            to: intent.parameters?.to || 'recipient@example.com',
            subject: intent.parameters?.subject || 'Email from Alfred',
            content: intent.parameters?.content || chatDto.message
          };
          response = await this.automationRegistry.getEmailService().sendDirectEmail(
            emailParams,
            userId
          );
          break;
          
        case 'calendar.create':
        case 'calendar.schedule':
        case 'CALENDAR':
          // For calendar confirmations, create the actual event
          response = await this.automationRegistry.getCalendarService().createEvent(
            chatDto.message,
            enhancedParameters,
            enhancedContext
          );
          break;
        
        case 'docs.create':
          const docTitle = intent.parameters?.title || 'Document from Alfred';
          const docContent = intent.parameters?.content || chatDto.message;
          response = await this.automationRegistry.getDocsService().createDocument(
            docTitle,
            docContent,
            userId
          );
          break;
        
        case 'sheets.create':
          response = await this.automationRegistry.getSheetsService().createSpreadsheet(
            chatDto.message,
            enhancedParameters,
            enhancedContext
          );
          break;
        
        case 'slides.create':
          response = await this.automationRegistry.getSlidesService().createPresentation(
            chatDto.message,
            enhancedParameters,
            enhancedContext
          );
          break;
          
        default:
          const masterTitle = userInfo ? `Master ${userInfo.lastName}` : "Master";
          response = `I'm not sure what you'd like me to confirm, ${masterTitle}. Could you please clarify what action you want me to take?`;
          break;
      }
      
      // For confirmations, we usually just return the response as-is (no need to parse for structured data)
      return { response };
    } catch (error) {
      this.logger.error('[CHAT] Error processing confirmation:', error);
      return {
        response: "I apologize, but I encountered an issue processing your confirmation. Please try again."
      };
    }
  }

  async getWorkflowStatus(workflowId: string): Promise<any> {
    return this.orchestratorService.getWorkflowStatus(workflowId);
  }

  async confirmWorkflow(workflowId: string, confirmed: boolean, userId: string): Promise<ChatResponseDto> {
    if (confirmed) {
      await this.orchestratorService.resumeWorkflow(workflowId);
      return {
        response: 'Workflow resumed and continuing execution.'
      };
    } else {
      await this.orchestratorService.cancelWorkflow(workflowId);
      return {
        response: 'Workflow cancelled.'
      };
    }
  }

  async updateStepContent(workflowId: string, stepId: string, updatedContent: any, userId: string): Promise<ChatResponseDto> {
    this.logger.debug('[CHAT] Updating step content:', {
      workflowId,
      stepId,
      userId,
      contentType: updatedContent?.type
    });

    try {
      const result = await this.orchestratorService.updateStepContent(workflowId, stepId, updatedContent, userId);
      
      if (result.success) {
        return {
          response: "Content updated successfully. Please review the changes:",
          updated: true,
          preview: result.result?.preview,
          workflowId: workflowId
        };
      } else {
        throw new Error(result.error || 'Failed to update content');
      }
    } catch (error) {
      this.logger.error('[CHAT] Error updating step content:', error);
      return {
        response: `Failed to update content: ${error.message}`
      };
    }
  }

  private async saveInteraction(userId: string, userMessage: string, alfredResponse: string): Promise<void> {
    try {
      await this.supabaseService.saveMessage(userId, 'user', userMessage);
      await this.supabaseService.saveMessage(userId, 'assistant', alfredResponse);
      this.logger.debug('[CHAT] Saved interaction to database');
    } catch (error) {
      this.logger.error('[CHAT] Failed to save interaction:', error);
      // Don't throw error here as the main functionality should continue
    }
  }

  // PERFORMANCE OPTIMIZED FUNCTIONS

  private async createPreviewForStepOptimized(step: any, message: string, userId: string, cachedTokens?: any): Promise<any> {
    // Use cached tokens if available, otherwise fall back to original method
    if (cachedTokens) {
      this.logger.debug('[CHAT] Using cached tokens for preview generation');
    }
    return await this.createPreviewForStep(step, message, userId);
  }

  private async executeStepOptimized(step: any, userId: string, message: string, userInfo: any, cachedTokens?: any): Promise<ChatResponseDto> {
    const startTime = Date.now();
    
    try {
      this.logger.debug('[CHAT] Executing step with optimizations:', { action: step.action, intent: step.intent });
      
      let result: string;
      let stepFailed = false;
      
      // Pass cached tokens to avoid redundant DB calls
      const optimizedParameters = {
        ...step.parameters,
        cachedTokens: cachedTokens
      };
      
      switch (step.action) {
        case 'email.send':
          try {
            result = await this.automationRegistry.getEmailService().sendDirectEmail(optimizedParameters, userId);
          } catch (error) {
            stepFailed = true;
            result = JSON.stringify({
              type: 'email.send',
              success: false,
              message: `Failed to send email, master: ${error.message}`
            });
          }
          break;
          
        case 'docs.create':
          try {
            const { title, content, actualContent, intelligentTitle, contextSummary, cumulativeSteps, stepContext } = optimizedParameters;
            result = await this.automationRegistry.getDocsService().createDocument(
              title || intelligentTitle || 'Document from Alfred',
              content || 'Document content',
              userId,
              actualContent,
              intelligentTitle,
              contextSummary,
              cumulativeSteps,
              stepContext
            );
          } catch (error) {
            stepFailed = true;
            result = JSON.stringify({
              type: 'docs.create',
              success: false,
              message: `Failed to create document, master: ${error.message}`
            });
          }
          break;
          
        case 'email.summarize':
          try {
            const enhancedParams = {
              ...optimizedParameters,
              userId: userId
            };
            result = await this.automationRegistry.getEmailService().summarizeEmails(step.parameters.query || step.parameters.prompt, enhancedParams);
          } catch (error) {
            stepFailed = true;
            result = JSON.stringify({
              type: 'email.summarize',
              success: false,
              message: `Failed to summarize emails, master: ${error.message}`
            });
          }
          break;
          
        default:
          // For other actions, use the existing automation registry with cached tokens
          try {
            const { action, parameters } = step;
            const handler = this.automationRegistry.getHandler(action.toUpperCase() as any);
            if (!handler) {
              throw new Error(`No handler found for action: ${action}`);
            }

            const enhancedParameters = {
              ...parameters,
              userId: userId,
              cachedTokens: cachedTokens
            };

            result = await handler.service[handler.method](message, enhancedParameters);
            
          } catch (error) {
            stepFailed = true;
            result = JSON.stringify({
              type: step.action || 'unknown',
              success: false,
              message: `Failed to execute ${step.action}, master: ${error.message}`
            });
          }
      }
      
      // Parse the new response format to determine if step failed
      try {
        const parsedResult = JSON.parse(result);
        stepFailed = !parsedResult.success;
        
        this.logger.debug('[CHAT] Parsed optimized step result:', {
          type: parsedResult.type,
          success: parsedResult.success,
          messageLength: parsedResult.message?.length,
          hasData: !!parsedResult.data
        });
      } catch (parseError) {
        // If it's not JSON, check for failure indicators (legacy support)
        stepFailed = this.isStepFailure(result);
        this.logger.debug('[CHAT] Legacy format result in optimized flow, stepFailed:', stepFailed);
      }
      
      const executionTime = Date.now() - startTime;
      this.logger.debug('[CHAT] Step executed:', { 
        action: step.action, 
        executionTime, 
        stepFailed,
        resultLength: result?.length || 0
      });
      
      return {
        response: result,
        stepFailed: stepFailed
      };
      
    } catch (error) {
      const executionTime = Date.now() - startTime;
      this.logger.error('[CHAT] Error executing optimized step:', { error, executionTime });
      
      return {
        response: JSON.stringify({
          type: step.action || 'unknown',
          success: false,
          message: `I encountered an issue executing this step, master: ${error.message}`
        }),
        stepFailed: true
      };
    }
  }

  private async continueWorkflowWithResultOptimized(workflow: any[], currentIndex: number, userId: string, message: string, userInfo: any, previousResult: string, previousStepFailed: boolean = false, cumulativeContext: any[] = [], cachedTokens?: any): Promise<ChatResponseDto> {
    // If previous step failed, stop the workflow
    if (previousStepFailed) {
        return {
        response: `Workflow stopped: ${previousResult}\n\nI cannot continue with the remaining steps until this issue is resolved.`
      };
    }

    if (currentIndex >= workflow.length) {
      // Workflow complete - extract links and create clean response
      const links = this.extractLinksFromWorkflowResults(cumulativeContext);
      
      const cleanResponse = {
        type: 'workflow.completed',
        success: true,
        message: `All ${workflow.length} actions completed successfully!`,
        data: {
          completedActions: workflow.length,
          totalActions: workflow.length,
          results: cumulativeContext.map(ctx => ({
            action: ctx.action,
            stepId: ctx.stepId,
            timestamp: ctx.timestamp
          })),
          links: links
        }
      };
      
      // Batch save all interactions with clean final result
      await this.batchSaveWorkflowInteractions(userId, message, cleanResponse.message, cumulativeContext);
      
      return {
        response: JSON.stringify(cleanResponse)
      };
    }

    const currentStep = workflow[currentIndex];
    const needsConfirmation = this.actionRequiresConfirmation(currentStep.action);
    
    // BUILD CUMULATIVE CONTEXT from all previous steps
    const stepContext = {
      stepNumber: currentIndex + 1,
      totalSteps: workflow.length,
      action: currentStep.action,
      intent: currentStep.intent,
      parameters: currentStep.parameters,
      previousSteps: cumulativeContext,
      latestResult: previousResult,
      userRequest: message
    };

    // Add current step result to cumulative context for future steps
    const updatedCumulativeContext = [
      ...cumulativeContext,
      {
        stepId: `step_${currentIndex}`,
        action: workflow[currentIndex - 1]?.action || 'unknown',
        result: previousResult,
        timestamp: new Date().toISOString()
      }
    ];

    // PERFORMANCE: Use cached parameters crafting
    const enhancedParameters = await this.craftIntelligentParametersOptimized(currentStep, stepContext, userInfo, cachedTokens);
    
    // Update step with AI-crafted parameters
    currentStep.parameters = enhancedParameters;

    if (needsConfirmation) {
      const preview = await this.createPreviewForStepOptimized(currentStep, message, userId, cachedTokens);
      
      return {
        response: `Step ${currentIndex} completed successfully! Now for step ${currentIndex + 1} of ${workflow.length}:`,
        confirmationRequired: true,
        confirmationData: {
          step: currentStep,
          workflow: workflow,
          currentIndex: currentIndex,
          message: message,
          userId: userId,
          cumulativeContext: updatedCumulativeContext,
          cachedTokens: cachedTokens
        },
        preview: preview
      };
    } else {
      // Execute directly and continue with cached tokens
      const stepResult = await this.executeStepOptimized(currentStep, userId, message, userInfo, cachedTokens);
      return await this.continueWorkflowWithResultOptimized(workflow, currentIndex + 1, userId, message, userInfo, stepResult.response, stepResult.stepFailed, updatedCumulativeContext, cachedTokens);
    }
  }

  private async craftIntelligentParametersOptimized(step: any, context: any, userInfo: any, cachedTokens?: any): Promise<any> {
    try {
      this.logger.debug('[CHAT] Crafting optimized parameters for step:', {
        action: step.action,
        intent: step.intent,
        useContextFrom: step.parameters?.useContextFrom,
        hasLatestResult: !!context.latestResult,
        hasCachedTokens: !!cachedTokens
      });

      // Build enhanced parameters with lightweight data only
      const enhancedParameters = {
        ...this.createLightweightParameters(step.parameters),
        userId: userInfo?.id,
        userRequest: context.userRequest,
        stepContext: {
          stepNumber: context.stepNumber,
          totalSteps: context.totalSteps,
          action: step.action,
          intent: step.intent
        },
        cachedTokens: cachedTokens
      };

      // Only add actual content for dependent steps, and truncate it
      if (step.parameters?.useContextFrom && context.latestResult) {
        enhancedParameters.actualContent = this.truncateResult(context.latestResult);
      }

      return enhancedParameters;

    } catch (error) {
      this.logger.error('[CHAT] Error crafting optimized parameters:', error);
      return this.createLightweightParameters(step.parameters);
    }
  }

  /**
   * Extract display content from step result for user presentation
   */
  private extractDisplayContent(stepResult: string, action: string): string {
    try {
      const parsedResult = JSON.parse(stepResult);
      
      // Extract meaningful content based on action type
      switch (action) {
        case 'email.query':
        case 'email.search':
          if (parsedResult.data?.results?.summary) {
            return parsedResult.data.results.summary;
          } else if (parsedResult.data?.results?.directMatches?.length > 0) {
            return `Found ${parsedResult.data.results.directMatches.length} emails matching your search.`;
          }
          return parsedResult.message || 'Email search completed';
          
        case 'email.send':
          return parsedResult.message || 'Email sent successfully';
          
        case 'docs.create':
          if (parsedResult.data?.url) {
            return `Document created: ${parsedResult.data.title || 'New Document'}`;
          }
          return parsedResult.message || 'Document created successfully';
          
        case 'calendar.create':
          return parsedResult.message || 'Calendar event created successfully';
          
        default:
          return parsedResult.message || stepResult.substring(0, 200);
      }
    } catch (e) {
      // If not JSON, return truncated result
      return stepResult.substring(0, 200);
    }
  }
}