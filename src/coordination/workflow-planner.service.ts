import { Injectable, Logger } from '@nestjs/common';
import { AIService } from '../ai/ai.service';
import { IntentDetectorService } from '../ai/intent-detector';
import { WorkflowDefinition, WorkflowStep } from '../workflows/types/workflow.types';
import { AgentCapability, AgentTask } from '../agents/types/agent.types';
import { v4 as uuidv4 } from 'uuid';

interface TaskPlan {
  description: string;
  capability: AgentCapability;
  input: any;
  dependencies?: string[];
  requiresConfirmation?: boolean;
}

@Injectable()
export class WorkflowPlannerService {
  private readonly logger = new Logger(WorkflowPlannerService.name);

  constructor(
    private readonly aiService: AIService,
    private readonly intentDetector: IntentDetectorService,
  ) {}

  async planWorkflow(userRequest: string, userId: string): Promise<WorkflowDefinition> {
    this.logger.log(`Planning workflow for request: ${userRequest}`);

    // First, detect all intents in the request
    const intents = await this.detectMultipleIntents(userRequest);
    
    // Then, plan the workflow steps
    const taskPlans = await this.planTasks(userRequest, intents);
    
    // Convert task plans to workflow steps
    const steps = this.convertToWorkflowSteps(taskPlans);

    return {
      id: uuidv4(),
      name: this.generateWorkflowName(userRequest),
      description: userRequest,
      steps,
      onError: 'stop',
      timeout: 300000, // 5 minutes
    };
  }

  private async detectMultipleIntents(userRequest: string): Promise<string[]> {
    const prompt = `Analyze this user request and identify ALL the distinct actions/intents present:

User Request: "${userRequest}"

List each intent on a new line. Be specific and include all sub-tasks.
For example, for "Check emails and summarize them", you would list:
- email:search
- email:summarize

For "Summarize my emails", you should list:
- email:search
- email:summarize

Note: Email summarization requires searching first to find the emails to summarize.

Intents:`;

    const response = await this.aiService.generateText(prompt);
    let intents = response.split('\n')
      .map(line => line.trim())
      .filter(line => line.startsWith('-'))
      .map(line => line.substring(1).trim());

    // Special handling: if only email:summarize is detected, add email:search first
    if (intents.length === 1 && intents[0] === 'email:summarize') {
      intents = ['email:search', 'email:summarize'];
    }

    return intents;
  }

  private async planTasks(userRequest: string, intents: string[]): Promise<TaskPlan[]> {
    const prompt = `Create a detailed task plan for this user request:

User Request: "${userRequest}"
Detected Intents: ${intents.join(', ')}

For each task, provide:
1. A clear description
2. The capability required (from the list below)
3. The input data needed
4. Dependencies on other tasks (if any)
5. Whether it requires user confirmation

Available capabilities:
- email:send, email:draft, email:read, email:search, email:summarize, email:reply, email:forward
- calendar:create, calendar:update, calendar:delete, calendar:list, calendar:find_time
- docs:create, docs:update, docs:read, docs:export
- sheets:create, sheets:update, sheets:read, sheets:analyze
- slides:create, slides:update, slides:read

IMPORTANT: Only use capabilities from the above list. Do not create new capabilities like "general:plan" or "general:confirm".

EMAIL PARSING INSTRUCTIONS:
- Extract email addresses from text like "tejasbaid3@gmail.com", "john@example.com", "team@company.com"
- Extract subject from phrases like "about the work", "meeting notes", "project update"
- Extract body content from the user's message context
- For email:send and email:draft, ALWAYS include "to", "subject", and "body" in input
- Example: "Send an email to tejasbaid3@gmail.com about the work" → {"to": "tejasbaid3@gmail.com", "subject": "About the work", "body": "Regarding the work"}

Return the plan as a JSON array with this structure:
[
  {
    "description": "task description",
    "capability": "capability:action",
    "input": { ... },
    "dependencies": ["task-0-id"],
    "requiresConfirmation": true/false
  }
]

Plan:`;

    const response = await this.aiService.generateText(prompt);
    
    try {
      // Extract JSON from response
      const jsonMatch = response.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        throw new Error('No JSON found in response');
      }
      
      return JSON.parse(jsonMatch[0]);
    } catch (error) {
      this.logger.error('Failed to parse task plan:', error);
      // Fallback to simple intent-based planning
      return this.createSimplePlan(intents, userRequest);
    }
  }

  private createSimplePlan(intents: string[], userRequest?: string): TaskPlan[] {
    const plans: TaskPlan[] = [];
    
    for (let i = 0; i < intents.length; i++) {
      const intent = intents[i];
      const capability = this.mapIntentToCapability(intent);
      
      if (capability) {
        // Handle special cases for better default inputs
        let input = {};
        
        if (intent === 'email:search') {
          // Default search query for recent emails
          input = { query: 'in:inbox', maxResults: 20 };
        } else if (intent === 'email:summarize' && i > 0 && intents[i - 1] === 'email:search') {
          input = { useSearchResults: true, fromStep: `step-${i - 1}` };
        } else if (intent === 'email:draft' || intent === 'email:compose' || intent === 'email:send') {
          // Try to parse email details from user request
          const parsedEmail = userRequest ? this.parseEmailFromUserRequest(userRequest) : {};
          input = { 
            to: parsedEmail.to || '', 
            subject: parsedEmail.subject || '', 
            body: parsedEmail.body || '' 
          };
          
          this.logger.debug(`[WORKFLOW-PLANNER] Email parsing fallback for ${intent}:`, {
            userRequest,
            parsedEmail,
            input
          });
        }
        
        plans.push({
          description: `Execute ${intent}`,
          capability,
          input,
          dependencies: i > 0 ? [`step-${i - 1}`] : undefined,
          requiresConfirmation: this.requiresConfirmation(capability),
        });
      }
    }
    
    return plans;
  }

  private parseEmailFromUserRequest(userRequest: string): { to?: string; subject?: string; body?: string } {
    const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
    const emailMatches = userRequest.match(emailRegex);
    
    let to = '';
    let subject = '';
    let body = '';
    
    if (emailMatches && emailMatches.length > 0) {
      to = emailMatches[0]; // Take the first email found
    }
    
    // Extract subject from common patterns
    const subjectPatterns = [
      /about\s+(.+?)(?:\s+(?:saying|with|and)|$)/i,
      /subject\s+['""](.+?)['""]?/i,
      /titled\s+['""](.+?)['""]?/i,
      /regarding\s+(.+?)(?:\s+(?:saying|with|and)|$)/i,
    ];
    
    for (const pattern of subjectPatterns) {
      const match = userRequest.match(pattern);
      if (match) {
        subject = match[1].trim();
        break;
      }
    }
    
    // Extract body from common patterns
    const bodyPatterns = [
      /saying\s+(.+?)(?:\s+(?:to|about|and)|$)/i,
      /with\s+(.+?)(?:\s+(?:to|about|and)|$)/i,
      /message\s+(.+?)(?:\s+(?:to|about|and)|$)/i,
    ];
    
    for (const pattern of bodyPatterns) {
      const match = userRequest.match(pattern);
      if (match) {
        body = match[1].trim();
        break;
      }
    }
    
    // If no specific subject found, derive from context
    if (!subject && userRequest.includes('about')) {
      const aboutMatch = userRequest.match(/about\s+(.+?)(?:\s+(?:to|and)|$)/i);
      if (aboutMatch) {
        subject = aboutMatch[1].trim();
      }
    }
    
    return { to, subject, body };
  }

  private mapIntentToCapability(intent: string): AgentCapability | null {
    const mapping: Record<string, AgentCapability> = {
      'email:send': AgentCapability.EMAIL_SEND,
      'email:draft': AgentCapability.EMAIL_DRAFT,
      'email:compose': AgentCapability.EMAIL_DRAFT, // Map compose to draft
      'email:read': AgentCapability.EMAIL_READ,
      'email:search': AgentCapability.EMAIL_SEARCH,
      'email:summarize': AgentCapability.EMAIL_SUMMARIZE,
      'email:reply': AgentCapability.EMAIL_REPLY,
      'email:forward': AgentCapability.EMAIL_FORWARD,
      'calendar:create': AgentCapability.CALENDAR_CREATE,
      'calendar:update': AgentCapability.CALENDAR_UPDATE,
      'calendar:delete': AgentCapability.CALENDAR_DELETE,
      'calendar:list': AgentCapability.CALENDAR_LIST,
      'calendar:find_time': AgentCapability.CALENDAR_FIND_TIME,
      'docs:create': AgentCapability.DOCS_CREATE,
      'docs:update': AgentCapability.DOCS_UPDATE,
      'docs:read': AgentCapability.DOCS_READ,
      'docs:export': AgentCapability.DOCS_EXPORT,
      'sheets:create': AgentCapability.SHEETS_CREATE,
      'sheets:update': AgentCapability.SHEETS_UPDATE,
      'sheets:read': AgentCapability.SHEETS_READ,
      'sheets:analyze': AgentCapability.SHEETS_ANALYZE,
      'slides:create': AgentCapability.SLIDES_CREATE,
      'slides:update': AgentCapability.SLIDES_UPDATE,
      'slides:read': AgentCapability.SLIDES_READ,
    };
    
    return mapping[intent] || null;
  }

  private requiresConfirmation(capability: AgentCapability): boolean {
    // Only email.send and docs.create require confirmation as per user request
    const confirmationRequired = [
      AgentCapability.EMAIL_SEND,
      AgentCapability.DOCS_CREATE,
    ];
    
    return confirmationRequired.includes(capability);
  }

  private convertToWorkflowSteps(taskPlans: TaskPlan[]): WorkflowStep[] {
    return taskPlans.map((plan, index) => ({
      id: `step-${index}`,
      name: plan.description,
      task: {
        id: uuidv4(),
        type: plan.capability,
        input: plan.input,
        context: {} as any, // Will be filled by workflow engine
        requiresConfirmation: plan.requiresConfirmation,
      },
      dependencies: plan.dependencies,
      requiresConfirmation: plan.requiresConfirmation,
    }));
  }

  private generateWorkflowName(userRequest: string): string {
    // Extract key action words
    const actionWords = ['send', 'create', 'summarize', 'check', 'find', 'update', 'delete'];
    const words = userRequest.toLowerCase().split(' ');
    const foundActions = words.filter(word => actionWords.includes(word));
    
    if (foundActions.length > 0) {
      return `${foundActions[0]}_workflow`;
    }
    
    return 'custom_workflow';
  }

  async analyzeWorkflowComplexity(userRequest: string): Promise<{
    isComplex: boolean;
    requiresMultiAgent: boolean;
    estimatedSteps: number;
  }> {
    const intents = await this.detectMultipleIntents(userRequest);
    
    return {
      isComplex: intents.length > 1,
      requiresMultiAgent: intents.length > 2,
      estimatedSteps: intents.length,
    };
  }
}