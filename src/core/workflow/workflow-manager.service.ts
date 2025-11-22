import { Injectable, Logger } from '@nestjs/common';
import { OrchestratorService } from '../../coordination/orchestrator.service';
import { IntentService } from '../../intent/intent.service';
import { AutomationRegistry } from '../../automations/registry';
import { AgentService } from '../../agents/agent.service';
import { WorkflowStorageService } from './workflow-storage.service';
import { ResponseFormatterService } from './response-formatter.service';
import { AIService } from '../../ai/ai.service';
import { EnhancedContextService } from '../context/enhanced-context.service';

export interface WorkflowRequest {
  userId: string;
  message: string;
  confirmationData?: any;
  workflowId?: string;
  stepId?: string;
}

export interface WorkflowResponse {
  success: boolean;
  type?: 'email' | 'document' | 'spreadsheet' | 'presentation' | 'calendar' | 'chat';
  response?: string;
  result?: {
    output: string;
    action?: string;
    data?: any;
  };
  confirmationRequired?: boolean;
  confirmationData?: any;
  preview?: any;
  workflowId?: string;
  mode?: 'single-agent' | 'multi-agent';
  error?: string;
}

@Injectable()
export class WorkflowManagerService {
  private readonly logger = new Logger(WorkflowManagerService.name);

  constructor(
    private orchestratorService: OrchestratorService,
    private intentService: IntentService,
    private automationRegistry: AutomationRegistry,
    private agentService: AgentService,
    private workflowStorage: WorkflowStorageService,
    private responseFormatter: ResponseFormatterService,
    private aiService: AIService,
    private enhancedContextService: EnhancedContextService,
  ) {}

  async processRequest(request: WorkflowRequest): Promise<WorkflowResponse> {
    try {
      this.logger.log(`Processing request for user: ${request.userId}`);

      // Check if this is a confirmation response
      if (request.workflowId && request.stepId) {
        return await this.handleConfirmation(request);
      }

      // Analyze the request to determine complexity
      const analysis = await this.analyzeRequest(request.message);
      
      if (analysis.isMultiStep) {
        return await this.handleMultiAgentFlow(request, analysis);
      } else {
        return await this.handleSingleAgentFlow(request, analysis);
      }
    } catch (error) {
      this.logger.error('Error processing request:', error);
      return {
        success: false,
        error: error.message || 'Failed to process request',
      };
    }
  }

  private async analyzeRequest(message: string): Promise<any> {
    // Use AI to analyze request complexity and determine if multi-agent is needed
    const prompt = `Analyze this request and determine:
1. Is this a multi-step request that requires multiple actions?
2. What are the main actions/intents?
3. Does any action require confirmation?
4. What is the logical sequence of actions?

Request: "${message}"

Return a JSON object with:
{
  "isMultiStep": boolean,
  "actions": ["action1", "action2", ...],
  "requiresConfirmation": boolean,
  "actionDetails": [
    {
      "action": "string",
      "type": "email|document|calendar|etc",
      "requiresConfirmation": boolean,
      "description": "string"
    }
  ]
}`;

    const analysis = await this.aiService.generateResponse(prompt);
    return JSON.parse(analysis);
  }

  private async handleSingleAgentFlow(
    request: WorkflowRequest,
    analysis: any,
  ): Promise<WorkflowResponse> {
    this.logger.log('Handling single agent flow');

    const action = analysis.actions[0];
    const actionDetail = analysis.actionDetails[0];

    // Check if confirmation is required
    if (actionDetail.requiresConfirmation) {
      // Generate preview content
      const preview = await this.generatePreview(request.message, actionDetail);
      
      // Store workflow for later confirmation
      const workflowId = await this.workflowStorage.createWorkflow({
        userId: request.userId,
        message: request.message,
        mode: 'single-agent',
        steps: [{
          action: actionDetail.action,
          type: actionDetail.type,
          description: actionDetail.description,
          requiresConfirmation: actionDetail.requiresConfirmation,
          content: preview.content,
          status: 'pending',
        }],
      });

      return {
        success: true,
        type: this.normalizeType(actionDetail.type),
        response: preview.message,
        confirmationRequired: true,
        confirmationData: {
          workflowId,
          stepId: '0',
          action: actionDetail.action,
          preview: preview.preview,
        },
        preview: preview.preview,
        mode: 'single-agent',
      };
    }

    // Direct execution without confirmation
    const result = await this.executeAction(request.userId, request.message, actionDetail);
    
    return {
      success: true,
      type: this.normalizeType(actionDetail.type),
      response: result.message,
      result: {
        output: result.output,
        action: actionDetail.action,
        data: result.data,
      },
      mode: 'single-agent',
    };
  }

  private async handleMultiAgentFlow(
    request: WorkflowRequest,
    analysis: any,
  ): Promise<WorkflowResponse> {
    this.logger.log('Handling multi-agent flow');

    // For now, simplify this by using the public method from orchestratorService
    // We'll need to make the method public in the orchestrator service
    const workflowSteps = analysis.actionDetails.map((step: any, index: number) => ({
      id: index.toString(),
      action: step.action,
      type: step.type,
      description: step.description,
      requiresConfirmation: step.requiresConfirmation,
      status: 'pending' as const,
      dependencies: step.dependencies || [],
      content: step.content,
    }));

    // Create workflow
    const workflowId = await this.workflowStorage.createWorkflow({
      userId: request.userId,
      message: request.message,
      mode: 'multi-agent',
      steps: workflowSteps,
    });

    // Find first step that requires confirmation
    const firstConfirmationStep = workflowSteps.findIndex(s => s.requiresConfirmation);
    
    if (firstConfirmationStep === -1) {
      // No confirmations needed, execute all steps
      return await this.executeWorkflow(workflowId);
    }

    // Execute all steps before first confirmation
    if (firstConfirmationStep > 0) {
      await this.executeWorkflowSteps(workflowId, 0, firstConfirmationStep - 1);
    }

    // Get the step that needs confirmation
    const stepToConfirm = workflowSteps[firstConfirmationStep];
    const preview = await this.generatePreview(request.message, stepToConfirm);

    // Update step status
    await this.workflowStorage.updateStepStatus(workflowId, firstConfirmationStep, 'pending');

    return {
      success: true,
      type: this.normalizeType(stepToConfirm.type),
      response: preview.message,
      confirmationRequired: true,
      confirmationData: {
        workflowId,
        stepId: firstConfirmationStep.toString(),
        action: stepToConfirm.action,
        preview: preview.preview,
      },
      preview: preview.preview,
      mode: 'multi-agent',
    };
  }

  private normalizeType(type: string): 'email' | 'document' | 'spreadsheet' | 'presentation' | 'calendar' | 'chat' {
    const typeMap: Record<string, 'email' | 'document' | 'spreadsheet' | 'presentation' | 'calendar' | 'chat'> = {
      'email': 'email',
      'document': 'document',
      'docs': 'document',
      'spreadsheet': 'spreadsheet',
      'sheets': 'spreadsheet',
      'presentation': 'presentation',
      'slides': 'presentation',
      'calendar': 'calendar',
      'chat': 'chat',
      'content_generation': 'chat',
      'approval': 'chat',
      'execution': 'chat',
    };
    
    return typeMap[type] || 'chat';
  }

  private async handleConfirmation(request: WorkflowRequest): Promise<WorkflowResponse> {
    const workflow = await this.workflowStorage.getWorkflow(request.workflowId);
    
    if (!workflow) {
      return {
        success: false,
        error: 'Workflow not found',
      };
    }

    const stepIndex = parseInt(request.stepId);
    const step = workflow.steps[stepIndex];

    if (request.confirmationData?.approved === false) {
      // User rejected, cancel workflow
      await this.workflowStorage.updateWorkflowStatus(request.workflowId, 'cancelled');
      return {
        success: true,
        response: 'Action cancelled',
      };
    }

    // Execute the confirmed step
    const result = await this.executeWorkflowStep(request.workflowId, stepIndex);

    // Check if there are more steps
    const nextConfirmationStep = workflow.steps.findIndex(
      (s, i) => i > stepIndex && s.requiresConfirmation && s.status === 'pending'
    );

    if (nextConfirmationStep !== -1) {
      // Execute steps between current and next confirmation
      if (nextConfirmationStep > stepIndex + 1) {
        await this.executeWorkflowSteps(
          request.workflowId,
          stepIndex + 1,
          nextConfirmationStep - 1
        );
      }

      // Prepare next confirmation
      const nextStep = workflow.steps[nextConfirmationStep];
      const preview = await this.generatePreview(workflow.message, nextStep);

      return {
        success: true,
        type: this.normalizeType(nextStep.type),
        response: `Step ${nextConfirmationStep + 1} of ${workflow.steps.length}: ${preview.message}`,
        confirmationRequired: true,
        confirmationData: {
          workflowId: request.workflowId,
          stepId: nextConfirmationStep.toString(),
          action: nextStep.action,
          preview: preview.preview,
          stepNumber: nextConfirmationStep + 1,
          totalSteps: workflow.steps.length,
        },
        preview: preview.preview,
        workflowId: request.workflowId,
        mode: workflow.mode,
      };
    }

    // Execute remaining steps
    if (stepIndex < workflow.steps.length - 1) {
      await this.executeWorkflowSteps(
        request.workflowId,
        stepIndex + 1,
        workflow.steps.length - 1
      );
    }

    // Workflow complete
    const summary = await this.generateWorkflowSummary(request.workflowId);
    
    return {
      success: true,
      response: summary.message,
      result: {
        output: summary.output,
        data: summary.data,
      },
      mode: workflow.mode,
    };
  }

  private async generatePreview(message: string, actionDetail: any): Promise<any> {
    // Use appropriate agent to generate preview content
    const agent = this.agentService.getAgent(actionDetail.type);
    return await agent.generatePreview(message, actionDetail);
  }

  private async executeAction(userId: string, message: string, actionDetail: any): Promise<any> {
    // Use appropriate agent to execute action
    const agent = this.agentService.getAgent(actionDetail.type);
    return await agent.execute(userId, message, actionDetail);
  }

  private async executeWorkflowStep(workflowId: string, stepIndex: number): Promise<any> {
    const workflow = await this.workflowStorage.getWorkflow(workflowId);
    const step = workflow.steps[stepIndex];
    
    // Get context from previous steps
    const context = await this.buildStepContext(workflow, stepIndex);
    
    // Execute using appropriate agent
    const agent = this.agentService.getAgent(step.type);
    const result = await agent.execute(workflow.userId, step.description, {
      ...step,
      context,
    });

    // Update step status and result
    await this.workflowStorage.updateStepStatus(workflowId, stepIndex, 'completed', result);
    
    return result;
  }

  private async executeWorkflowSteps(
    workflowId: string,
    startIndex: number,
    endIndex: number
  ): Promise<void> {
    for (let i = startIndex; i <= endIndex; i++) {
      await this.executeWorkflowStep(workflowId, i);
    }
  }

  private async executeWorkflow(workflowId: string): Promise<WorkflowResponse> {
    const workflow = await this.workflowStorage.getWorkflow(workflowId);
    
    // Execute all steps
    await this.executeWorkflowSteps(workflowId, 0, workflow.steps.length - 1);
    
    // Generate summary
    const summary = await this.generateWorkflowSummary(workflowId);
    
    return {
      success: true,
      response: summary.message,
      result: {
        output: summary.output,
        data: summary.data,
      },
      mode: workflow.mode,
    };
  }

  private async buildStepContext(workflow: any, currentStepIndex: number): Promise<any> {
    try {
      const currentStep = workflow.steps[currentStepIndex];
      const stepId = `${workflow.id}_step_${currentStepIndex}`;
      
      this.logger.debug('[WORKFLOW-MANAGER] Building enhanced step context:', {
        workflowId: workflow.id,
        currentStepIndex,
        stepId: currentStep?.id || stepId,
        action: currentStep?.action
      });

      // Get enhanced context using the new service
      const stepContext = await this.enhancedContextService.getStepContext(
        currentStep?.id || stepId,
        workflow.id,
        workflow.userId,
        this.getDependencyStepIds(currentStep, workflow.steps, currentStepIndex)
      );

      // Build comprehensive context
      const context = {
        originalMessage: workflow.message,
        workflowId: workflow.id,
        stepId: stepId,
        currentStepIndex,
        totalSteps: workflow.steps.length,
        
        // Enhanced context from new system
        ragResponses: stepContext.ragResponses,
        agentResults: stepContext.agentResults,
        dependencies: stepContext.dependencies,
        
        // Legacy support - convert to old format for backward compatibility
        previousSteps: [],
        sharedState: {},
        
        // Rich context data for intelligent parameter crafting
        availableContext: {
          emailData: this.extractEmailContextData(stepContext.ragResponses),
          summaries: this.extractSummaryData(stepContext.agentResults),
          documents: this.extractDocumentData(stepContext.agentResults),
          previousActions: this.extractActionHistory(stepContext.dependencies)
        }
      };

      // Build legacy previousSteps format for backward compatibility
      for (let i = 0; i < currentStepIndex; i++) {
        const step = workflow.steps[i];
        if (step.status === 'completed' && step.result) {
          context.previousSteps.push({
            action: step.action,
            result: step.result,
          });
          
          // Also add to sharedState for EmailAgent compatibility
          context.sharedState[`step_${i}_output`] = this.parseStepResultForSharedState(step.result);
        }
      }

      this.logger.debug('[WORKFLOW-MANAGER] Enhanced context built:', {
        ragResponsesCount: stepContext.ragResponses.length,
        agentResultsCount: stepContext.agentResults.length,
        dependenciesCount: stepContext.dependencies.length,
        emailDataAvailable: context.availableContext.emailData.length > 0,
        summariesAvailable: context.availableContext.summaries.length > 0
      });

      return context;
    } catch (error) {
      this.logger.error('[WORKFLOW-MANAGER] Error building step context:', error);
      
      // Fallback to basic context
      return {
        originalMessage: workflow.message,
        previousSteps: [],
        sharedState: {},
        availableContext: {
          emailData: [],
          summaries: [],
          documents: [],
          previousActions: []
        }
      };
    }
  }

  private async generateWorkflowSummary(workflowId: string): Promise<any> {
    const workflow = await this.workflowStorage.getWorkflow(workflowId);
    
    const completedSteps = workflow.steps.filter(s => s.status === 'completed');
    const summary = {
      message: `Successfully completed ${completedSteps.length} actions`,
      output: completedSteps.map(s => s.result?.output || '').join('\n'),
      data: completedSteps.map(s => ({
        action: s.action,
        result: s.result,
      })),
    };

    return summary;
  }

  // Enhanced context helper methods
  private getDependencyStepIds(currentStep: any, allSteps: any[], currentIndex: number): string[] {
    const dependencies: string[] = [];
    
    // Check explicit dependencies
    if (currentStep?.dependencies && Array.isArray(currentStep.dependencies)) {
      for (const depId of currentStep.dependencies) {
        // Convert step_N format to actual step IDs if needed
        if (depId.startsWith('step_')) {
          const stepNumber = parseInt(depId.split('_')[1]);
          if (stepNumber >= 0 && stepNumber < allSteps.length) {
            dependencies.push(allSteps[stepNumber].id || `${allSteps[stepNumber].action}_${stepNumber}`);
          }
        } else {
          dependencies.push(depId);
        }
      }
    }
    
    // Also include previous step if useContextFrom parameter is set
    if (currentStep?.parameters?.useContextFrom) {
      const contextFrom = currentStep.parameters.useContextFrom;
      if (contextFrom.startsWith('step_')) {
        const stepNumber = parseInt(contextFrom.split('_')[1]);
        if (stepNumber >= 0 && stepNumber < allSteps.length) {
          dependencies.push(allSteps[stepNumber].id || `${allSteps[stepNumber].action}_${stepNumber}`);
        }
      }
    }
    
    return dependencies;
  }

  private extractEmailContextData(ragResponses: any[]): any[] {
    return ragResponses
      .filter(ctx => ctx.source === 'EmailRAGService' || ctx.type === 'rag_response')
      .map(ctx => {
        // Ensure we extract the actual summary text, not JSON
        let fullSummary = '';
        if (ctx.data?.results?.summary && typeof ctx.data.results.summary === 'string') {
          fullSummary = ctx.data.results.summary;
        } else if (ctx.data?.message && typeof ctx.data.message === 'string') {
          fullSummary = ctx.data.message;
        } else if (typeof ctx.summary === 'string') {
          fullSummary = ctx.summary;
        }
        
        return {
          contextId: ctx.id,
          summary: ctx.summary,
          query: ctx.data?.query || '',
          emailCount: ctx.data?.results?.directMatches?.length || 0,
          emails: ctx.data?.results?.directMatches || [],
          insights: ctx.data?.results?.insights || [],
          fullSummary: fullSummary,
          timestamp: ctx.metadata?.timestamp
        };
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  private extractSummaryData(agentResults: any[]): any[] {
    return agentResults
      .filter(ctx => 
        ctx.source?.includes('Agent') && 
        (ctx.data?.summary || ctx.summary?.includes('summary') || ctx.data?.message?.includes('summary'))
      )
      .map(ctx => ({
        contextId: ctx.id,
        summary: ctx.summary,
        fullSummary: ctx.data?.summary || ctx.data?.message || ctx.summary,
        emailCount: ctx.data?.emailCount || 0,
        source: ctx.source,
        timestamp: ctx.metadata?.timestamp
      }))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  private extractDocumentData(agentResults: any[]): any[] {
    return agentResults
      .filter(ctx => 
        ctx.source === 'DocsAgent' || 
        ctx.data?.document || 
        ctx.data?.url?.includes('docs.google.com')
      )
      .map(ctx => ({
        contextId: ctx.id,
        summary: ctx.summary,
        documentId: ctx.data?.document?.documentId || ctx.data?.documentId,
        title: ctx.data?.document?.title || ctx.data?.title,
        url: ctx.data?.document?.url || ctx.data?.url,
        content: ctx.data?.document?.content || ctx.data?.content,
        timestamp: ctx.metadata?.timestamp
      }))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  private extractActionHistory(dependencies: any[]): any[] {
    return dependencies.map(ctx => ({
      contextId: ctx.id,
      action: ctx.source || 'unknown',
      summary: ctx.summary,
      result: ctx.data,
      timestamp: ctx.metadata?.timestamp,
      stepId: ctx.stepId
    })).sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  private parseStepResultForSharedState(result: any): any {
    try {
      // If result is a string, try to parse it
      if (typeof result === 'string') {
        const parsed = JSON.parse(result);
        return {
          emails: parsed.data?.results?.directMatches || parsed.emails || [],
          summary: parsed.data?.results?.summary || parsed.summary || parsed.message,
          count: parsed.data?.results?.directMatches?.length || parsed.count || 0,
          rawResult: parsed
        };
      }
      
      // If it's already an object
      return {
        emails: result?.data?.results?.directMatches || result?.emails || [],
        summary: result?.data?.results?.summary || result?.summary || result?.message || '',
        count: result?.data?.results?.directMatches?.length || result?.count || 0,
        rawResult: result
      };
    } catch (error) {
      this.logger.warn('[WORKFLOW-MANAGER] Error parsing step result for shared state:', error);
      return {
        emails: [],
        summary: typeof result === 'string' ? result : JSON.stringify(result),
        count: 0,
        rawResult: result
      };
    }
  }

  // Method to store context after step execution
  async storeStepResult(
    stepId: string,
    workflowId: string,
    userId: string,
    agentName: string,
    result: any,
    referencedContexts: string[] = []
  ): Promise<string> {
    try {
      return await this.enhancedContextService.storeAgentResult(
        stepId,
        workflowId,
        userId,
        agentName,
        result,
        referencedContexts
      );
    } catch (error) {
      this.logger.error('[WORKFLOW-MANAGER] Error storing step result:', error);
      throw error;
    }
  }
}