import { Injectable, Logger } from '@nestjs/common';
import { 
  Agent, 
  AgentCapability, 
  AgentContext, 
  AgentResult, 
  AgentStatus, 
  AgentTask 
} from '../types/agent.types';

@Injectable()
export abstract class BaseAgent implements Agent {
  protected readonly logger: Logger;
  
  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly description: string,
    public readonly capabilities: AgentCapability[],
  ) {
    this.logger = new Logger(this.constructor.name);
    this.status = AgentStatus.IDLE;
  }
  
  public status: AgentStatus;
  
  async initialize(): Promise<void> {
    this.logger.log(`Initializing agent: ${this.name}`);
    this.status = AgentStatus.IDLE;
  }
  
  canHandle(task: AgentTask): boolean {
    return this.capabilities.includes(task.type);
  }
  
  async execute(task: AgentTask): Promise<AgentResult> {
    if (!this.canHandle(task)) {
      return {
        taskId: task.id,
        agentId: this.id,
        success: false,
        error: `Agent ${this.name} cannot handle task type: ${task.type}`,
      };
    }
    
    this.status = AgentStatus.BUSY;
    try {
      this.logger.log(`Executing task ${task.id} of type ${task.type}`);
      const result = await this.performTask(task);
      this.status = AgentStatus.IDLE;
      return result;
    } catch (error) {
      this.logger.error(`Error executing task ${task.id}:`, error);
      this.status = AgentStatus.ERROR;
      return {
        taskId: task.id,
        agentId: this.id,
        success: false,
        error: error.message || 'Unknown error occurred',
      };
    }
  }
  
  async shutdown(): Promise<void> {
    this.logger.log(`Shutting down agent: ${this.name}`);
    this.status = AgentStatus.OFFLINE;
  }
  
  protected abstract performTask(task: AgentTask): Promise<AgentResult>;
  
  protected createSuccessResult(
    taskId: string, 
    output: any, 
    nextTasks?: AgentTask[],
    confirmationRequired?: AgentResult['confirmationRequired']
  ): AgentResult {
    return {
      taskId,
      agentId: this.id,
      success: true,
      output,
      nextTasks,
      confirmationRequired,
    };
  }
  
  protected createErrorResult(taskId: string, error: string): AgentResult {
    return {
      taskId,
      agentId: this.id,
      success: false,
      error,
    };
  }

  // Compatibility methods for the AgentService interface
  get type(): string {
    return this.capabilities[0]?.split(':')[0] || 'unknown';
  }

  async generatePreview(message: string, actionDetail: any): Promise<any> {
    // Default implementation - can be overridden by subclasses
    return {
      type: this.type,
      action: actionDetail.action || 'unknown',
      message: `Preview for ${this.name}`,
      details: actionDetail
    };
  }

  // Compatibility execute method for AgentService
  async executeForService(userId: string, message: string, actionDetail: any): Promise<any> {
    const task: AgentTask = {
      id: `task_${Date.now()}`,
      type: this.mapActionToCapability(actionDetail.action),
      input: {
        ...actionDetail.parameters,
        message,
        userId
      },
      context: {
        userId,
        ...actionDetail.context
      }
    };

    const result = await this.execute(task);
    return result.success ? result.output : result.error;
  }

  protected mapActionToCapability(action: string): AgentCapability {
    // Map action strings to capabilities
    const actionMap: Record<string, AgentCapability> = {
      'email.send': AgentCapability.EMAIL_SEND,
      'email.draft': AgentCapability.EMAIL_DRAFT,
      'email.search': AgentCapability.EMAIL_SEARCH,
      'email.query': AgentCapability.EMAIL_SEARCH,
      'email.summarize': AgentCapability.EMAIL_SUMMARIZE,
      'docs.create': AgentCapability.DOCS_CREATE,
      'docs.update': AgentCapability.DOCS_UPDATE,
      'calendar.create': AgentCapability.CALENDAR_CREATE,
      'sheets.create': AgentCapability.SHEETS_CREATE,
      'slides.create': AgentCapability.SLIDES_CREATE,
    };

    return actionMap[action] || this.capabilities[0];
  }
}