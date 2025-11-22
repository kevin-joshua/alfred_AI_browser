import { Injectable, Logger } from '@nestjs/common';
import { WorkflowPlannerService } from './workflow-planner.service';
import { WorkflowEngine } from '../workflows/engine/workflow.engine';
import { AgentRegistry } from '../agents/registry/agent.registry';
import { IntentService } from '../intent/intent.service';
import { AgentCapability, AgentTask } from '../agents/types/agent.types';
import { AIService } from '../ai/ai.service';
import { AutomationRegistry } from '../automations/registry';
import { IntentDetectorService } from '../ai/intent-detector';
import { CacheService } from '../core/cache/cache.service';
import { PerformanceOptimizerService } from './performance-optimizer.service';
import { v4 as uuidv4 } from 'uuid';

export interface OrchestratorRequest {
  userId: string;
  conversationId: string;
  message: string;
  useMultiAgent?: boolean;
  confirmationHandler?: (confirmation: any) => Promise<boolean>;
}

export interface OrchestratorResponse {
  success: boolean;
  mode: 'single-agent' | 'multi-agent';
  result?: any;
  error?: string;
  confirmationPending?: any;
  workflowId?: string;
  executionTime?: number;
  workflowState?: any;
}

export interface WorkflowStep {
  id: string;
  type: 'content_generation' | 'approval' | 'execution';
  action: string;
  intent: string;
  parameters: any;
  content?: any;
  status: 'pending' | 'completed' | 'failed' | 'waiting_approval';
  dependencies?: string[];
  context?: any;
}

export interface WorkflowState {
  id: string;
  userId: string;
  steps: WorkflowStep[];
  currentStep: number;
  context: any;
  status: 'running' | 'waiting_approval' | 'completed' | 'failed';
  results: any[];
}

@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);
  private workflows: Map<string, WorkflowState> = new Map();

  constructor(
    private readonly workflowPlanner: WorkflowPlannerService,
    private readonly workflowEngine: WorkflowEngine,
    private readonly agentRegistry: AgentRegistry,
    private readonly intentService: IntentService,
    private readonly aiService: AIService,
    private readonly automationRegistry: AutomationRegistry,
    private readonly intentDetector: IntentDetectorService,
    private readonly cacheService: CacheService,
    private readonly performanceOptimizer: PerformanceOptimizerService,
  ) {}

  async processRequest(request: OrchestratorRequest): Promise<OrchestratorResponse> {
    this.logger.debug('[ORCHESTRATOR] Processing request:', {
      message: request.message,
      userId: request.userId,
      useMultiAgent: request.useMultiAgent
    });

    const taskId = uuidv4();
    const startTime = Date.now();

    try {
      // Check if this is a continuation of existing workflow
      const existingWorkflow = await this.findExistingWorkflow(request.userId, request.conversationId);
      
      if (existingWorkflow) {
        return await this.continueWorkflow(existingWorkflow, request);
      }

      // Create new workflow
      const workflow = await this.createWorkflow(request);
      
      if (workflow.steps.length > 1) {
        // Multi-agent flow
        return await this.executeMultiAgentWorkflow(workflow, request);
      } else {
        // Single-agent flow
        return await this.executeSingleAgentWorkflow(workflow, request);
      }
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Processing failed:', error);
      
      return {
        success: false,
        mode: 'single-agent',
        error: error.message,
        executionTime: Date.now() - startTime
      };
    }
  }

  async updateStepContent(workflowId: string, stepId: string, updatedContent: any, userId: string): Promise<OrchestratorResponse> {
    this.logger.debug('[ORCHESTRATOR] Updating step content:', {
      workflowId,
      stepId,
      contentType: updatedContent.type
    });

    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new Error('Workflow not found');
    }

    const step = workflow.steps.find(s => s.id === stepId);
    if (!step) {
      throw new Error('Step not found');
    }

    // Update the step content
    step.content = {
      ...step.content,
      ...updatedContent
    };

    // Return updated preview
    return {
      success: true,
      mode: workflow.steps.length > 1 ? 'multi-agent' : 'single-agent',
      result: { updated: true, preview: this.createPreview(step, step.content) },
      workflowId: workflowId
    };
  }

  async confirmAndContinue(workflowId: string, stepId: string, approved: boolean, userId: string): Promise<OrchestratorResponse> {
    this.logger.debug('[ORCHESTRATOR] Confirming workflow step:', {
      workflowId,
      stepId,
      approved
    });

    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new Error('Workflow not found');
    }

    const step = workflow.steps.find(s => s.id === stepId);
    if (!step) {
      throw new Error('Step not found');
    }

    if (!approved) {
      // User rejected - mark workflow as failed
      workflow.status = 'failed';
      step.status = 'failed';
      return {
        success: false,
        mode: workflow.steps.length > 1 ? 'multi-agent' : 'single-agent',
        error: 'User rejected the action',
        workflowId: workflowId
      };
    }

    // User approved - execute the step
    step.status = 'completed';
    
    try {
      this.logger.debug('[ORCHESTRATOR] Executing step:', {
        stepId: step.id,
        action: step.action,
        hasContent: !!step.content,
        contentType: step.content?.type
      });
      
      const result = await this.executeStep(step, workflow);
      
      this.logger.debug('[ORCHESTRATOR] Step execution result:', {
        stepId: step.id,
        result: result,
        resultType: typeof result
      });
      
      workflow.results.push(result);
      
      // Move to next step
      workflow.currentStep++;
      
      if (workflow.currentStep >= workflow.steps.length) {
        // Workflow completed
        workflow.status = 'completed';
        
        this.logger.debug('[ORCHESTRATOR] Workflow completed:', {
          workflowId: workflowId,
          totalSteps: workflow.steps.length,
          results: workflow.results.length
        });
        
        return {
          success: true,
          mode: workflow.steps.length > 1 ? 'multi-agent' : 'single-agent',
          result: this.formatWorkflowResults(workflow),
          workflowId: workflowId
        };
      }
      
      // Continue with next step
      return await this.processNextStep(workflow);
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Step execution failed:', error);
      workflow.status = 'failed';
      step.status = 'failed';
      
      return {
        success: false,
        mode: workflow.steps.length > 1 ? 'multi-agent' : 'single-agent',
        error: error.message,
        workflowId: workflowId
      };
    }
  }

  private async createWorkflow(request: OrchestratorRequest): Promise<WorkflowState> {
    const workflowId = uuidv4();
    
    // Break down the request into steps
    const steps = await this.breakDownIntoSteps(request.message, request.userId);
    
    const workflow: WorkflowState = {
      id: workflowId,
      userId: request.userId,
      steps,
      currentStep: 0,
      context: {},
      status: 'running',
      results: []
    };
    
    this.workflows.set(workflowId, workflow);
    
    this.logger.debug('[ORCHESTRATOR] Created workflow:', {
      workflowId,
      stepCount: steps.length,
      steps: steps.map(s => ({ id: s.id, action: s.action, intent: s.intent }))
    });
    
    return workflow;
  }

  private async breakDownIntoSteps(message: string, userId: string): Promise<WorkflowStep[]> {
    try {
      const workflowAnalysis = await this.intentDetector.analyzeWorkflow(message);
      
      if (workflowAnalysis && workflowAnalysis.workflow && workflowAnalysis.workflow.length > 0) {
        return workflowAnalysis.workflow.map((step: any) => ({
          id: step.id || uuidv4(),
          type: 'content_generation',
          action: step.action || 'general.process',
          intent: step.intent || 'process_request',
          parameters: step.parameters || { originalMessage: message },
          status: 'pending',
          dependencies: step.dependencies || [],
          context: {}
        }));
              }
        
        // Fallback: create single step for general processing
      return [{
        id: uuidv4(),
        type: 'content_generation',
        action: 'general.process',
        intent: 'process_request',
        parameters: { originalMessage: message },
        status: 'pending',
        dependencies: [],
        context: {}
      }];
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Failed to break down workflow:', error);
      throw error;
    }
  }



  private async executeSingleAgentWorkflow(workflow: WorkflowState, request: OrchestratorRequest): Promise<OrchestratorResponse> {
    const step = workflow.steps[0];
    
    try {
      // Generate content first
      const content = await this.generateStepContent(step, workflow);
      step.content = content;
      step.status = 'waiting_approval';
      
      // Return preview for approval
      return {
        success: true,
        mode: 'single-agent',
        confirmationPending: {
          stepId: step.id,
          workflowId: workflow.id,
          action: step.action,
          intent: step.intent,
          content: content,
          preview: this.createPreview(step, content)
        },
        workflowId: workflow.id,
        workflowState: workflow
      };
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Single-agent workflow failed:', error);
      return {
        success: false,
        mode: 'single-agent',
        error: error.message,
        workflowId: workflow.id
      };
    }
  }

  private async executeMultiAgentWorkflow(workflow: WorkflowState, request: OrchestratorRequest): Promise<OrchestratorResponse> {
    return await this.processNextStep(workflow);
  }

  private async processNextStep(workflow: WorkflowState): Promise<OrchestratorResponse> {
    const currentStep = workflow.steps[workflow.currentStep];
    
    if (!currentStep) {
      // All steps completed
      workflow.status = 'completed';
      return {
        success: true,
        mode: 'multi-agent',
        result: this.formatWorkflowResults(workflow),
        workflowId: workflow.id
      };
    }

    try {
      // Check dependencies
      if (currentStep.dependencies) {
        for (const depId of currentStep.dependencies) {
          const depStep = workflow.steps.find(s => s.id === depId);
          if (!depStep || depStep.status !== 'completed') {
            throw new Error(`Step ${currentStep.id} depends on ${depId} which is not completed`);
          }
        }
      }

      // Generate content for current step
      const context = this.buildContextForStep(currentStep, workflow);
      
      this.logger.debug('[ORCHESTRATOR] Processing step with context:', {
        stepId: currentStep.id,
        action: currentStep.action,
        contextKeys: Object.keys(context),
        hasDocsContext: !!context.docs_content,
        hasEmailContext: !!context.email_content,
        hasSheetsContext: !!context.sheets_content
      });
      
      const content = await this.generateStepContent(currentStep, workflow);
      
      this.logger.debug('[ORCHESTRATOR] Generated content for step:', {
        stepId: currentStep.id,
        contentType: content.type,
        hasContent: !!content.content,
        contentLength: content.content ? content.content.length : 0,
        title: content.title
      });
      
      currentStep.content = content;
      currentStep.status = 'waiting_approval';
      
      // Return preview for approval
      return {
        success: true,
        mode: 'multi-agent',
        confirmationPending: {
          stepId: currentStep.id,
          workflowId: workflow.id,
          action: currentStep.action,
          intent: currentStep.intent,
          content: content,
          preview: this.createPreview(currentStep, content),
          stepNumber: workflow.currentStep + 1,
          totalSteps: workflow.steps.length
        },
        workflowId: workflow.id,
        workflowState: workflow
      };
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Step processing failed:', error);
      workflow.status = 'failed';
      currentStep.status = 'failed';
      
      return {
        success: false,
        mode: 'multi-agent',
        error: error.message,
        workflowId: workflow.id
      };
    }
  }

  private async generateStepContent(step: WorkflowStep, workflow: WorkflowState): Promise<any> {
    const { action, intent, parameters } = step;
    
    // Build context from previous steps
    const context = this.buildContextForStep(step, workflow);
    
    switch (action) {
      case 'docs.create':
        return await this.generateDocumentContent(parameters, context);
      
      case 'email.send':
        return await this.generateEmailContent(parameters, context);
      
      case 'sheets.create':
        return await this.generateSheetContent(parameters, context);
      
      case 'slides.create':
        return await this.generateSlidesContent(parameters, context);
      
      default:
        return await this.generateGenericContent(parameters, context);
    }
  }

  private buildContextForStep(step: WorkflowStep, workflow: WorkflowState): any {
    const context = { ...workflow.context };
    
    // Add results from dependency steps
    if (step.dependencies) {
      for (const depId of step.dependencies) {
        const depStep = workflow.steps.find(s => s.id === depId);
        if (depStep && depStep.status === 'completed') {
          const depResult = workflow.results.find(r => r.stepId === depId);
          if (depResult && depStep.content) {
            // Map action types to context keys that content generation expects
            const actionType = depStep.action.split('.')[0]; // e.g., 'docs' from 'docs.create'
            
            // CRITICAL FIX: Extract meaningful content from RAG responses
            const extractedContent = this.extractMeaningfulContent(depResult.result, depStep.action);
            
            // Use extracted content for email-related actions to avoid JSON leaking into documents
            if (actionType === 'email' && extractedContent) {
              context[`${actionType}_content`] = extractedContent;
              context[`${actionType}_extracted_content`] = extractedContent;
              context[`actualContent`] = extractedContent; // For email service compatibility
            } else {
              // For non-email actions, use the step content as before
              context[`${actionType}_content`] = depStep.content;
              if (extractedContent) {
                context[`${actionType}_extracted_content`] = extractedContent;
                context[`actualContent`] = extractedContent;
              }
            }
            
            context[`${actionType}_result`] = depResult.result;
            
            if (extractedContent) {
              this.logger.debug('[ORCHESTRATOR] Extracted meaningful content for context:', {
                actionType,
                stepId: depId,
                contentLength: extractedContent.length,
                contentPreview: extractedContent.substring(0, 100) + '...',
                usedAsMainContent: actionType === 'email'
              });
            }
            
            // Also store the raw content for better context passing
            if (depStep.content.content) {
              context[`previous_${actionType}_content`] = depStep.content.content;
            }
            if (depStep.content.title) {
              context[`previous_${actionType}_title`] = depStep.content.title;
            }
          }
        }
      }
    }
    
    return context;
  }

  /**
   * Extract meaningful content from step results, especially RAG responses
   */
  private extractMeaningfulContent(result: any, actionType: string): string | null {
    if (!result) return null;
    
    try {
      // If result is a string, try to parse it as JSON
      let parsedResult = result;
      if (typeof result === 'string') {
        try {
          parsedResult = JSON.parse(result);
        } catch (e) {
          // If it's not JSON, return the string as-is for certain action types
          if (actionType.includes('email') || actionType.includes('summarize')) {
            return result;
          }
          return null;
        }
      }
      
      // Extract content based on action type and response structure
      if (actionType.includes('email')) {
        // Handle email-related actions (summarize, query, etc.)
        
        // Check for summary first (most meaningful content)
        if (parsedResult.summary) {
          return parsedResult.summary;
        }
        if (parsedResult.data && parsedResult.data.summary) {
          return parsedResult.data.summary;
        }
        
        // Check for RAG response structure
        if (parsedResult.ragResponse && parsedResult.ragResponse.results) {
          if (parsedResult.ragResponse.results.summary) {
            return parsedResult.ragResponse.results.summary;
          }
        }
        
        // Legacy structures
        if (parsedResult.data && parsedResult.data.results && parsedResult.data.results.summary) {
          return parsedResult.data.results.summary;
        }
        if (parsedResult.results && parsedResult.results.summary) {
          return parsedResult.results.summary;
        }
        
        // Fallback to message
        if (parsedResult.message) {
          return parsedResult.message;
        }
      } else if (actionType.includes('docs')) {
        // Handle document-related actions
        if (parsedResult.content) {
          return parsedResult.content;
        }
        if (parsedResult.data && parsedResult.data.content) {
          return parsedResult.data.content;
        }
      } else if (actionType.includes('calendar')) {
        // Handle calendar-related actions
        if (parsedResult.message) {
          return parsedResult.message;
        }
        if (parsedResult.data && parsedResult.data.summary) {
          return parsedResult.data.summary;
        }
      }
      
      // Generic extraction for other action types
      if (parsedResult.message) {
        return parsedResult.message;
      }
      if (parsedResult.content) {
        return parsedResult.content;
      }
      if (parsedResult.summary) {
        return parsedResult.summary;
      }
      
      // If no meaningful content found, return null
      return null;
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Error extracting meaningful content:', error);
      return null;
    }
  }

  private async generateDocumentContent(parameters: any, context: any): Promise<any> {
    const prompt = `Generate content for a Google Document with these parameters:
Title: ${parameters.title || 'Untitled Document'}
Topic: ${parameters.topic || 'General'}

${context.docs_content ? `Previous document content to reference:\n${context.docs_content}` : ''}
${context.email_content ? `Email content to reference:\n${context.email_content}` : ''}

Generate comprehensive document content with proper structure, headings, and detailed information.`;

    try {
      const docResult = await this.aiService.generateDocumentContent(prompt);
      
      // Ensure we have valid content
      const title = parameters.title || docResult.title || 'Untitled Document';
      const content = docResult.content || `# ${title}

This document will be generated based on the topic: ${parameters.topic || 'General'}

## Overview
Content will be created covering relevant information and details about ${parameters.topic || 'the specified topic'}.

## Key Points
- Detailed analysis and information
- Structured content with proper formatting
- Professional document layout

## Conclusion
This document provides comprehensive coverage of the requested topic.`;

      return {
        type: 'document',
        title: title,
        content: content,
        parameters: parameters,
        contentLength: content.length,
        hasGeneratedContent: true
      };
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Failed to generate document content:', error);
      
      // Enhanced fallback with more detailed content
      const title = parameters.title || 'Untitled Document';
      const fallbackContent = `# ${title}

## Overview
This document covers: ${parameters.topic || 'General information'}

## Main Content
Based on the topic "${parameters.topic || 'General'}", this document will provide:

### Key Information
- Detailed analysis of the subject matter
- Relevant background information
- Important considerations and insights

### Additional Details
- Comprehensive coverage of the topic
- Well-structured information presentation
- Professional formatting and layout

## Summary
This document serves as a comprehensive resource for ${parameters.topic || 'the specified topic'}.

---
*Generated by Alfred AI Assistant*`;

      return {
        type: 'document',
        title: title,
        content: fallbackContent,
        parameters: parameters,
        contentLength: fallbackContent.length,
        hasGeneratedContent: false,
        error: error.message
      };
    }
  }

  private async generateEmailContent(parameters: any, context: any): Promise<any> {
    let prompt = `Generate email content with these parameters:
To: ${parameters.to || 'recipient'}
Subject: ${parameters.subject || 'Generated subject'}

`;

    // Add context information if available
    if (context.docs_content) {
      prompt += `Reference this document that was just created:
Title: ${context.docs_content.title || 'Document'}
Content: ${context.docs_content.content || 'Document content'}

`;
    }

    if (context.previous_docs_content) {
      prompt += `Document content to reference:
${context.previous_docs_content.substring(0, 500)}...

`;
    }

    if (context.sheets_content) {
      prompt += `Reference this spreadsheet that was just created:
Title: ${context.sheets_content.title || 'Spreadsheet'}
Structure: ${JSON.stringify(context.sheets_content.structure || {})}

`;
    }

    if (context.slides_content) {
      prompt += `Reference this presentation that was just created:
Title: ${context.slides_content.title || 'Presentation'}
Slides: ${JSON.stringify(context.slides_content.slides || [])}

`;
    }

    prompt += `Generate professional email content that references the above context appropriately. The email should mention the document/resource that was created and provide relevant details about it.`;

    const content = await this.aiService.generateEmailDraft(prompt);
    
    const parsed = this.parseEmailContent(content);

    return {
      type: 'email',
      to: parameters.to || parsed.to,
      subject: parameters.subject || parsed.subject,
      body: parsed.body,
      parameters: parameters,
      contextUsed: {
        hasDocumentContext: !!context.docs_content,
        hasSheetContext: !!context.sheets_content,
        hasSlidesContext: !!context.slides_content
      }
    };
  }

  private async generateSheetContent(parameters: any, context: any): Promise<any> {
    const prompt = `Generate spreadsheet structure for:
Title: ${parameters.title || 'Untitled Spreadsheet'}
Purpose: ${parameters.purpose || parameters.type || 'General'}

${context.docs_content ? `Reference this document content:\n${context.docs_content}` : ''}

Generate appropriate headers, sample data, and structure.`;

    try {
      const sheetResult = await this.aiService.generateSpreadsheetContent(prompt);
      
      return {
        type: 'spreadsheet',
        title: parameters.title || sheetResult.title || 'Untitled Spreadsheet',
        structure: sheetResult,
        parameters: parameters
      };
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Failed to generate spreadsheet content:', error);
      
      return {
        type: 'spreadsheet',
        title: parameters.title || 'Untitled Spreadsheet',
        structure: {
          title: parameters.title || 'Untitled Spreadsheet',
          headers: ['Column A', 'Column B', 'Column C'],
          data: [['Sample Data 1', 'Sample Data 2', 'Sample Data 3']]
        },
        parameters: parameters
      };
    }
  }

  private async generateSlidesContent(parameters: any, context: any): Promise<any> {
    const prompt = `Generate presentation content for:
Title: ${parameters.title || 'Untitled Presentation'}
Topic: ${parameters.topic || 'General'}

${context.docs_content ? `Reference this document content:\n${context.docs_content}` : ''}

Generate slide titles, content, and structure.`;

    try {
      const slideResult = await this.aiService.generatePresentationContent(prompt);
      
      return {
        type: 'presentation',
        title: parameters.title || slideResult.title || 'Untitled Presentation',
        slides: slideResult.slides || [],
        parameters: parameters
      };
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Failed to generate presentation content:', error);
      
      return {
        type: 'presentation',
        title: parameters.title || 'Untitled Presentation',
        slides: [
          {
            title: 'Title Slide',
            content: parameters.title || 'Untitled Presentation'
          },
          {
            title: 'Overview',
            content: `This presentation covers: ${parameters.topic || 'General topics'}`
          }
        ],
        parameters: parameters
      };
    }
  }

  private async generateGenericContent(parameters: any, context: any): Promise<any> {
    const content = await this.aiService.generateResponse(parameters.originalMessage || 'Process this request');

    return {
      type: 'generic',
      content: content,
      parameters: parameters
    };
  }

  private async executeStep(step: WorkflowStep, workflow: WorkflowState): Promise<any> {
    const { action, content } = step;
    
    switch (action) {
      case 'docs.create':
        return await this.executeDocumentCreation(content, workflow.userId);
      
      case 'email.send':
        return await this.executeEmailSend(content, workflow.userId);
      
      case 'sheets.create':
        return await this.executeSheetCreation(content, workflow.userId);
      
      case 'slides.create':
        return await this.executeSlidesCreation(content, workflow.userId);
      
      default:
        return { output: content.content || 'Action completed' };
    }
  }

  private async executeDocumentCreation(content: any, userId: string): Promise<any> {
    try {
      const docsService = this.automationRegistry.getDocsService();
      const title = content.title || 'New Document';
      const documentContent = content.parameters?.topic || content.content || 'Document content';
      
      const result = await docsService.createDocument(title, documentContent, userId);
      
      return {
        stepId: content.stepId,
        result: result || 'Document created successfully',
        type: 'document_creation'
      };
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Document creation failed:', error);
      return {
        stepId: content.stepId,
        result: `Failed to create document: ${error.message}`,
        type: 'document_creation',
        error: true
      };
    }
  }

  private async executeEmailSend(content: any, userId: string): Promise<any> {
    try {
      const emailService = this.automationRegistry.getEmailService();
      const emailParams = { 
        to: content.to,
        subject: content.subject,
        content: content.body
      };
      
      const result = await emailService.sendDirectEmail(emailParams, userId);
      
      return {
        stepId: content.stepId,
        result: result || 'Email sent successfully',
        type: 'email_send'
      };
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Email send failed:', error);
      return {
        stepId: content.stepId,
        result: `Failed to send email: ${error.message}`,
        type: 'email_send',
        error: true
      };
    }
  }

  private async executeSheetCreation(content: any, userId: string): Promise<any> {
    try {
      const sheetsService = this.automationRegistry.getSheetsService();
      const prompt = `Create a spreadsheet titled "${content.title}" with structure: ${JSON.stringify(content.structure)}`;
      const parameters = { userId };
      
      const result = await sheetsService.createSpreadsheet(prompt, parameters);
      
      return {
        stepId: content.stepId,
        result: result || 'Spreadsheet created successfully',
        type: 'sheet_creation'
      };
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Spreadsheet creation failed:', error);
      return {
        stepId: content.stepId,
        result: `Failed to create spreadsheet: ${error.message}`,
        type: 'sheet_creation',
        error: true
      };
    }
  }

  private async executeSlidesCreation(content: any, userId: string): Promise<any> {
    try {
      const slidesService = this.automationRegistry.getSlidesService();
      const prompt = `Create a presentation titled "${content.title}" with slides: ${JSON.stringify(content.slides)}`;
      const parameters = { userId };
      
      const result = await slidesService.createPresentation(prompt, parameters);
      
      return {
        stepId: content.stepId,
        result: result || 'Presentation created successfully',
        type: 'slides_creation'
      };
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Presentation creation failed:', error);
      return {
        stepId: content.stepId,
        result: `Failed to create presentation: ${error.message}`,
        type: 'slides_creation',
        error: true
      };
    }
  }

  private createPreview(step: WorkflowStep, content: any): any {
    const actionName = this.getActionDisplayName(step.action);
    const editableContent = this.extractEditableContent(content);
    
    let previewSummary = '';
    let previewDetails = {};
    
    switch (content.type) {
      case 'document':
        previewSummary = `Create document "${content.title}" with ${content.contentLength || 'generated'} characters of content`;
        previewDetails = {
          title: content.title,
          contentPreview: content.content ? content.content.substring(0, 200) + '...' : 'Content will be generated',
          hasContent: !!content.content
        };
        break;
        
      case 'email':
        previewSummary = `Send email to ${content.to} with subject "${content.subject}"`;
        previewDetails = {
          to: content.to,
          subject: content.subject,
          bodyPreview: content.body ? content.body.substring(0, 150) + '...' : 'Email body will be generated',
          contextUsed: content.contextUsed || {}
        };
        break;
        
      case 'spreadsheet':
        previewSummary = `Create spreadsheet "${content.title}" with structured data`;
        previewDetails = {
          title: content.title,
          structure: content.structure || {},
          hasHeaders: !!(content.structure && content.structure.headers),
          hasData: !!(content.structure && content.structure.data)
        };
        break;
        
      case 'presentation':
        previewSummary = `Create presentation "${content.title}" with ${content.slides ? content.slides.length : 0} slides`;
        previewDetails = {
          title: content.title,
          slideCount: content.slides ? content.slides.length : 0,
          slides: content.slides || []
        };
        break;
        
      default:
        previewSummary = `Execute ${actionName}`;
        previewDetails = { content: content };
    }
    
    return {
      type: content.type || step.action,
      action: actionName,
      summary: previewSummary,
      details: previewDetails,
      confirmMessage: `Proceed with ${actionName.toLowerCase()}?`,
      editableContent: editableContent,
      rawContent: content
    };
  }

  private extractEditableContent(content: any): any {
    switch (content.type) {
      case 'document':
        return {
          title: content.title,
          content: content.content,
          type: 'document'
        };
      case 'email':
        return {
          to: content.to,
          subject: content.subject,
          body: content.body,
          type: 'email'
        };
      case 'spreadsheet':
        return {
          title: content.title,
          structure: content.structure,
          type: 'spreadsheet'
        };
      case 'presentation':
        return {
          title: content.title,
          slides: content.slides,
          type: 'presentation'
        };
      default:
        return content;
    }
  }

  private getActionDisplayName(action: string): string {
    switch (action) {
      case 'docs.create': return 'Create Document';
      case 'email.send': return 'Send Email';
      case 'sheets.create': return 'Create Spreadsheet';
      case 'slides.create': return 'Create Presentation';
      default: return 'Execute Action';
    }
  }

  private formatWorkflowResults(workflow: WorkflowState): any {
    const results = workflow.results;
    const stepCount = workflow.steps.length;
    
    if (stepCount === 1) {
      const result = results[0];
      const step = workflow.steps[0];
      
      return {
        output: result?.result || 'Action completed successfully',
        action: this.getActionDisplayName(step.action),
        details: result || {},
        summary: `${this.getActionDisplayName(step.action)} completed successfully`
      };
    }
    
    // Multi-step workflow formatting with enhanced link extraction
    const completedSteps = [];
    const failedSteps = [];
    const extractedLinks = [];
    
    workflow.steps.forEach((step, index) => {
      const result = results.find(r => r.stepId === step.id);
      const stepInfo = {
        step: index + 1,
        action: this.getActionDisplayName(step.action),
        status: result ? 'completed' : 'failed',
        details: result?.result || 'No result',
        data: result?.data || {}
      };
      
      if (result) {
        completedSteps.push(stepInfo);
        
        // Extract links from step result
        const stepLinks = this.extractLinksFromStepResult(step, result);
        extractedLinks.push(...stepLinks);
      } else {
        failedSteps.push(stepInfo);
      }
    });
    
    let responseText = `All ${stepCount} actions completed successfully!\n\n`;
    
    if (completedSteps.length > 0) {
      responseText += `✅ **Completed Actions:**\n`;
      completedSteps.forEach(step => {
        responseText += `${step.step}. ${step.action}\n`;
      });
    }
    
    if (failedSteps.length > 0) {
      responseText += `\n❌ **Failed Actions:**\n`;
      failedSteps.forEach(step => {
        responseText += `${step.step}. ${step.action}: ${step.details}\n`;
      });
    }
    
    // Create structured response for frontend parsing
    const structuredResponse = {
      type: 'workflow.completed',
      success: true,
      message: responseText.trim(),
      data: {
        completedActions: completedSteps.length,
        totalActions: stepCount,
        results: completedSteps.map(step => ({
          action: step.action,
          details: step.details,
          data: step.data
        })),
        links: extractedLinks
      }
    };
    
    return JSON.stringify(structuredResponse);
  }

  private extractLinksFromStepResult(step: any, result: any): any[] {
    const links = [];
    
    try {
      // Parse the result if it's a JSON string
      let parsedResult = result.result;
      if (typeof result.result === 'string') {
        try {
          parsedResult = JSON.parse(result.result);
        } catch (e) {
          // If parsing fails, try to extract from string using regex
          const urlRegex = /https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([a-zA-Z0-9-_]+)\/edit/g;
          const matches = result.result.match(urlRegex);
          if (matches) {
            matches.forEach(url => {
              const type = url.includes('/document/') ? 'document' :
                          url.includes('/spreadsheets/') ? 'spreadsheet' :
                          url.includes('/presentation/') ? 'presentation' : 'other';
              
              links.push({
                url: url,
                title: `${this.getActionDisplayName(step.action)} Result`,
                type: type,
                description: `Open in Google ${type === 'document' ? 'Docs' : type === 'spreadsheet' ? 'Sheets' : 'Slides'}`
              });
            });
          }
          return links;
        }
      }
      
      // Extract from structured data
      if (parsedResult?.data?.url) {
        const url = parsedResult.data.url;
        const type = url.includes('/document/') ? 'document' :
                    url.includes('/spreadsheets/') ? 'spreadsheet' :
                    url.includes('/presentation/') ? 'presentation' : 'other';
        
        links.push({
          url: url,
          title: parsedResult.data.title || `${this.getActionDisplayName(step.action)} Result`,
          type: type,
          description: `Open in Google ${type === 'document' ? 'Docs' : type === 'spreadsheet' ? 'Sheets' : 'Slides'}`
        });
      }
      
      // Check for URL in various common locations
      const locations = [
        parsedResult?.url,
        parsedResult?.data?.documentUrl,
        parsedResult?.data?.spreadsheetUrl,
        parsedResult?.data?.presentationUrl,
        result.data?.url,
        result.url
      ];
      
      for (const url of locations) {
        if (url && typeof url === 'string' && url.includes('docs.google.com')) {
          const type = url.includes('/document/') ? 'document' :
                      url.includes('/spreadsheets/') ? 'spreadsheet' :
                      url.includes('/presentation/') ? 'presentation' : 'other';
          
          links.push({
            url: url,
            title: parsedResult?.data?.title || parsedResult?.title || `${this.getActionDisplayName(step.action)} Result`,
            type: type,
            description: `Open in Google ${type === 'document' ? 'Docs' : type === 'spreadsheet' ? 'Sheets' : 'Slides'}`
          });
          break; // Only add one link per step
        }
      }
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Error extracting links from step result:', error);
    }
    
    return links;
  }

  private parseEmailContent(content: string): { to: string; subject: string; body: string } {
    try {
      // First try to parse as JSON
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          to: parsed.to || 'recipient',
          subject: parsed.subject || 'Generated subject',
          body: parsed.body || content
        };
      }

      // Fallback: try to extract from structured text
      const lines = content.split('\n');
      let to = 'recipient';
      let subject = 'Generated subject';
      let body = content;

      for (const line of lines) {
        if (line.toLowerCase().includes('to:')) {
          const emailMatch = line.match(/([^\s]+@[^\s]+)/);
          if (emailMatch) {
            to = emailMatch[1];
          }
        } else if (line.toLowerCase().includes('subject:')) {
          subject = line.replace(/subject:\s*/i, '').trim();
        }
      }

      // Extract body by removing to/subject lines
      const bodyLines = lines.filter(line => 
        !line.toLowerCase().includes('to:') && 
        !line.toLowerCase().includes('subject:') &&
        line.trim().length > 0
      );
      
      if (bodyLines.length > 0) {
        body = bodyLines.join('\n').trim();
      }

      return { to, subject, body };
      
    } catch (error) {
      this.logger.error('[ORCHESTRATOR] Failed to parse email content:', error);
      
      // Final fallback - return content as is
      return {
        to: 'recipient',
        subject: 'Generated subject',
        body: content || 'Email content will be generated based on your request.'
      };
    }
  }

  private async findExistingWorkflow(userId: string, conversationId: string): Promise<WorkflowState | null> {
    // In a real implementation, this would query a database
    // For now, return null to always create new workflows
    return null;
  }

  private async continueWorkflow(workflow: WorkflowState, request: OrchestratorRequest): Promise<OrchestratorResponse> {
    // Implementation for continuing existing workflows
    return await this.processNextStep(workflow);
  }

  async getWorkflowStatus(workflowId: string): Promise<any> {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new Error('Workflow not found');
    }

    return {
      id: workflow.id,
      userId: workflow.userId,
      status: workflow.status,
      currentStep: workflow.currentStep,
      totalSteps: workflow.steps.length,
      steps: workflow.steps.map(step => ({
        id: step.id,
        action: step.action,
        status: step.status,
        type: step.type
      })),
      results: workflow.results
    };
  }

  async resumeWorkflow(workflowId: string): Promise<void> {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new Error('Workflow not found');
    }

    if (workflow.status === 'waiting_approval') {
      workflow.status = 'running';
      // Continue with the next step
      await this.processNextStep(workflow);
    }
  }

  async cancelWorkflow(workflowId: string): Promise<void> {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new Error('Workflow not found');
    }

    workflow.status = 'failed';
    // Clean up the workflow
    this.workflows.delete(workflowId);
  }
}