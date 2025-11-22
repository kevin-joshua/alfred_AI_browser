import { Injectable, Logger } from '@nestjs/common';
import { EmailAgent } from './email/email.agent';
import { CalendarAgent } from './calendar.agent';
import { DocsAgent } from './docs/docs.agent';
import { SheetsAgent } from './sheets.agent';
import { SlidesAgent } from './slides.agent';
import { AIService } from '../ai/ai.service';

export interface Agent {
  name: string;
  type: string;
  capabilities?: any[];
  generatePreview(message: string, actionDetail: any): Promise<any>;
  execute(userId: string, message: string, actionDetail: any): Promise<any>;
}

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private agents: Map<string, Agent> = new Map();

  constructor(
    private emailAgent: EmailAgent,
    private calendarAgent: CalendarAgent,
    private docsAgent: DocsAgent,
    private sheetsAgent: SheetsAgent,
    private slidesAgent: SlidesAgent,
    private aiService: AIService,
  ) {
    this.initializeAgents();
  }

  private initializeAgents() {
    // Create service-compatible wrapper agents
    this.agents.set('email', this.createAgentWrapper(this.emailAgent));
    this.agents.set('calendar', this.createAgentWrapper(this.calendarAgent));
    this.agents.set('document', this.createAgentWrapper(this.docsAgent));
    this.agents.set('spreadsheet', this.createAgentWrapper(this.sheetsAgent));
    this.agents.set('presentation', this.createAgentWrapper(this.slidesAgent));
  }

  private createAgentWrapper(baseAgent: any): Agent {
    return {
      name: baseAgent.name,
      type: baseAgent.type,
      capabilities: baseAgent.capabilities,
      
      async generatePreview(message: string, actionDetail: any): Promise<any> {
        return await baseAgent.generatePreview(message, actionDetail);
      },
      
      async execute(userId: string, message: string, actionDetail: any): Promise<any> {
        if (baseAgent.executeForService) {
          return await baseAgent.executeForService(userId, message, actionDetail);
        }
        // Fallback for agents that don't have the service method
        const task = {
          id: `task_${Date.now()}`,
          type: actionDetail.action || 'unknown',
          input: { ...actionDetail.parameters, message, userId },
          context: { userId, ...actionDetail.context }
        };
        const result = await baseAgent.execute(task);
        return result.success ? result.output : result.error;
      }
    };
  }

  getAgent(type: string): Agent {
    const agent = this.agents.get(type);
    if (!agent) {
      this.logger.warn(`No agent found for type: ${type}, using email agent as default`);
      return this.agents.get('email');
    }
    return agent;
  }

  async determineAgent(message: string): Promise<string> {
    const prompt = `Determine which type of agent should handle this request:
- email: for sending, searching, summarizing emails
- calendar: for creating, updating calendar events
- document: for creating, editing Google Docs
- spreadsheet: for creating, editing Google Sheets
- presentation: for creating, editing Google Slides

Request: "${message}"

Return only the agent type (one word).`;

    try {
      const response = await this.aiService.generateText(prompt);

      const agentType = response.trim().toLowerCase();
      return this.agents.has(agentType) ? agentType : 'email';
    } catch (error) {
      this.logger.error('Error determining agent:', error);
      return 'email';
    }
  }
}