import { Injectable, Logger } from '@nestjs/common';
import { 
  WorkflowDefinition, 
  WorkflowExecutionOptions, 
  WorkflowResult, 
  WorkflowState, 
  WorkflowStatus,
  WorkflowStep 
} from '../types/workflow.types';
import { AgentRegistry } from '../../agents/registry/agent.registry';
import { AgentTask, AgentResult } from '../../agents/types/agent.types';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class WorkflowEngine {
  private readonly logger = new Logger(WorkflowEngine.name);
  private runningWorkflows = new Map<string, WorkflowState>();

  constructor(private readonly agentRegistry: AgentRegistry) {}

  async executeWorkflow(
    definition: WorkflowDefinition,
    options: WorkflowExecutionOptions
  ): Promise<WorkflowResult> {
    const workflowId = uuidv4();
    const startTime = Date.now();

    const initialState: WorkflowState = {
      workflowId,
      status: WorkflowStatus.RUNNING,
      completedSteps: [],
      failedSteps: [],
      results: {},
      context: {
        ...options.initialContext,
        userId: options.userId,
        conversationId: options.conversationId,
      },
    };

    this.runningWorkflows.set(workflowId, initialState);

    try {
      const finalState = await this.executeWorkflowSteps(definition, initialState, options);
      
      const result: WorkflowResult = {
        workflowId,
        status: finalState.status,
        results: finalState.results,
        errors: this.extractErrors(finalState),
        duration: Date.now() - startTime,
      };

      this.runningWorkflows.delete(workflowId);
      return result;
    } catch (error) {
      this.logger.error(`Workflow ${workflowId} failed:`, error);
      this.runningWorkflows.delete(workflowId);
      
      return {
        workflowId,
        status: WorkflowStatus.FAILED,
        results: {},
        errors: { workflow: error.message },
        duration: Date.now() - startTime,
      };
    }
  }

  private async executeWorkflowSteps(
    definition: WorkflowDefinition,
    initialState: WorkflowState,
    options: WorkflowExecutionOptions
  ): Promise<WorkflowState> {
    let currentState = initialState;
    
    for (const step of definition.steps) {
      if (currentState.status === WorkflowStatus.FAILED || currentState.status === WorkflowStatus.CANCELLED) {
        break;
      }
      
      // Execute the step
      currentState = await this.executeStep(step, currentState, options);
      
      // Handle confirmation if needed
      if (step.requiresConfirmation && currentState.confirmationPending) {
        currentState = await this.handleConfirmation(step, currentState, options);
        if (currentState.status === WorkflowStatus.CANCELLED) {
          break;
        }
      }
    }
    
    if (currentState.status === WorkflowStatus.RUNNING) {
      currentState.status = WorkflowStatus.COMPLETED;
    }
    
    return currentState;
  }

  private async executeStep(
    step: WorkflowStep,
    state: WorkflowState,
    options: WorkflowExecutionOptions
  ): Promise<WorkflowState> {
    this.logger.log(`Executing step: ${step.name}`);
    
    // Check dependencies
    if (step.dependencies?.length) {
      const unmetDependencies = step.dependencies.filter(
        dep => !state.completedSteps.includes(dep)
      );
      if (unmetDependencies.length > 0) {
        this.logger.error(`Unmet dependencies for step ${step.id}: ${unmetDependencies}`);
        return {
          ...state,
          failedSteps: [...state.failedSteps, step.id],
          status: WorkflowStatus.FAILED,
        };
      }
    }

    // Find agent to execute the task
    const agent = step.agentId 
      ? this.agentRegistry.getAgent(step.agentId)
      : this.agentRegistry.findAgentForTask(step.task);

    if (!agent) {
      this.logger.error(`No agent found for step ${step.id}`);
      return {
        ...state,
        failedSteps: [...state.failedSteps, step.id],
        status: WorkflowStatus.FAILED,
      };
    }

    // Execute the task
    const task: AgentTask = {
      ...step.task,
      context: {
        userId: options.userId,
        conversationId: options.conversationId,
        sharedState: state.context,
      },
    };

    const result = await agent.execute(task);

    if (result.success) {
      const newState = {
        ...state,
        currentStepId: step.id,
        completedSteps: [...state.completedSteps, step.id],
        results: {
          ...state.results,
          [step.id]: result.output,
        },
        context: {
          ...state.context,
          [`${step.id}_output`]: result.output,
        },
      };

      // Handle confirmation requirement
      if (result.confirmationRequired) {
        return {
          ...newState,
          status: WorkflowStatus.PAUSED,
          confirmationPending: {
            stepId: step.id,
            message: result.confirmationRequired.message,
            preview: result.confirmationRequired.preview,
          },
        };
      }

      return newState;
    } else {
      return {
        ...state,
        failedSteps: [...state.failedSteps, step.id],
        status: WorkflowStatus.FAILED,
        results: {
          ...state.results,
          [`${step.id}_error`]: result.error,
        },
      };
    }
  }

  private async handleConfirmation(
    step: WorkflowStep,
    state: WorkflowState,
    options: WorkflowExecutionOptions
  ): Promise<WorkflowState> {
    if (!state.confirmationPending || !options.confirmationHandler) {
      return state;
    }

    const confirmed = await options.confirmationHandler(state.confirmationPending);
    
    if (confirmed) {
      return {
        ...state,
        status: WorkflowStatus.RUNNING,
        confirmationPending: undefined,
      };
    } else {
      return {
        ...state,
        status: WorkflowStatus.CANCELLED,
        confirmationPending: undefined,
      };
    }
  }

  private extractErrors(state: WorkflowState): Record<string, string> | undefined {
    if (state.failedSteps.length === 0) {
      return undefined;
    }

    const errors: Record<string, string> = {};
    for (const stepId of state.failedSteps) {
      errors[stepId] = state.results[`${stepId}_error`] || 'Unknown error';
    }
    return errors;
  }

  async pauseWorkflow(workflowId: string): Promise<void> {
    const state = this.runningWorkflows.get(workflowId);
    if (state) {
      state.status = WorkflowStatus.PAUSED;
    }
  }

  async resumeWorkflow(workflowId: string): Promise<void> {
    const state = this.runningWorkflows.get(workflowId);
    if (state && state.status === WorkflowStatus.PAUSED) {
      state.status = WorkflowStatus.RUNNING;
    }
  }

  async cancelWorkflow(workflowId: string): Promise<void> {
    const state = this.runningWorkflows.get(workflowId);
    if (state) {
      state.status = WorkflowStatus.CANCELLED;
      this.runningWorkflows.delete(workflowId);
    }
  }

  getWorkflowState(workflowId: string): WorkflowState | undefined {
    return this.runningWorkflows.get(workflowId);
  }
}