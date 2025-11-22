import { AgentTask } from '../../agents/types/agent.types';

export enum WorkflowStatus {
  PENDING = 'pending',
  RUNNING = 'running',
  PAUSED = 'paused',
  COMPLETED = 'completed',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}

export interface WorkflowStep {
  id: string;
  name: string;
  agentId?: string;
  task: AgentTask;
  dependencies?: string[];
  parallel?: boolean;
  requiresConfirmation?: boolean;
}

export interface WorkflowState {
  workflowId: string;
  status: WorkflowStatus;
  currentStepId?: string;
  completedSteps: string[];
  failedSteps: string[];
  results: Record<string, any>;
  context: Record<string, any>;
  confirmationPending?: {
    stepId: string;
    message: string;
    preview: any;
  };
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  onError?: 'stop' | 'continue' | 'rollback';
  timeout?: number;
}

export interface WorkflowExecutionOptions {
  userId: string;
  conversationId: string;
  initialContext?: Record<string, any>;
  confirmationHandler?: (confirmation: any) => Promise<boolean>;
}

export interface WorkflowResult {
  workflowId: string;
  status: WorkflowStatus;
  results: Record<string, any>;
  errors?: Record<string, string>;
  duration: number;
}