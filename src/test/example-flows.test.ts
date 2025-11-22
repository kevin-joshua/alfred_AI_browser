import { Test, TestingModule } from '@nestjs/testing';
import { OrchestratorService } from '../coordination/orchestrator.service';
import { AgentRegistry } from '../agents/registry/agent.registry';
import { EmailAgent } from '../agents/email/email.agent';
import { CalendarAgent } from '../agents/calendar/calendar.agent';
import { DocsAgent } from '../agents/docs/docs.agent';

describe('Alfred v2 Multi-Agent Flows', () => {
  let orchestratorService: OrchestratorService;
  let agentRegistry: AgentRegistry;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrchestratorService,
        AgentRegistry,
        EmailAgent,
        CalendarAgent,
        DocsAgent,
        // Mock providers for dependencies
        {
          provide: 'WorkflowPlannerService',
          useValue: {
            planWorkflow: jest.fn(),
            analyzeWorkflowComplexity: jest.fn(),
          },
        },
        {
          provide: 'WorkflowEngine',
          useValue: {
            executeWorkflow: jest.fn(),
            getWorkflowState: jest.fn(),
            pauseWorkflow: jest.fn(),
            resumeWorkflow: jest.fn(),
            cancelWorkflow: jest.fn(),
          },
        },
        {
          provide: 'IntentService',
          useValue: {
            processUserInput: jest.fn(),
          },
        },
      ],
    }).compile();

    orchestratorService = module.get<OrchestratorService>(OrchestratorService);
    agentRegistry = module.get<AgentRegistry>(AgentRegistry);
  });

  describe('Single Agent Flows', () => {
    it('should handle simple email search', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: 'Show me emails from this week',
        useMultiAgent: false,
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.success).toBe(true);
      expect(result.mode).toBe('single-agent');
    });

    it('should handle calendar event creation', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: 'Create a meeting tomorrow at 2 PM',
        useMultiAgent: false,
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.success).toBe(true);
      expect(result.mode).toBe('single-agent');
    });

    it('should handle document creation', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: 'Create a document titled "Meeting Notes"',
        useMultiAgent: false,
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.success).toBe(true);
      expect(result.mode).toBe('single-agent');
    });
  });

  describe('Multi-Agent Flows', () => {
    it('should handle BigBasket email workflow', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: 'Check all BigBasket emails from this month, summarize them, put it in a doc, and send it to my dad',
        useMultiAgent: true,
        confirmationHandler: jest.fn().mockResolvedValue(true),
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.mode).toBe('multi-agent');
      expect(result.workflowId).toBeDefined();
    });

    it('should handle calendar and document integration', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: 'Check my calendar for tomorrow, create a meeting agenda document, and send it to all attendees',
        useMultiAgent: true,
        confirmationHandler: jest.fn().mockResolvedValue(true),
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.mode).toBe('multi-agent');
      expect(result.workflowId).toBeDefined();
    });

    it('should handle data analysis workflow', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: 'Analyze my expense sheet, create a summary presentation, and schedule a meeting to discuss it',
        useMultiAgent: true,
        confirmationHandler: jest.fn().mockResolvedValue(true),
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.mode).toBe('multi-agent');
      expect(result.workflowId).toBeDefined();
    });
  });

  describe('Confirmation Flows', () => {
    it('should pause workflow for confirmation', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: 'Send an email to john@example.com with my meeting summary',
        useMultiAgent: false,
        confirmationHandler: jest.fn().mockResolvedValue(false), // Reject first
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.confirmationPending).toBeDefined();
    });

    it('should handle confirmation approval', async () => {
      const confirmationData = {
        action: 'send_email',
        draftId: 'draft-123',
        to: 'john@example.com',
        subject: 'Meeting Summary',
      };

      const result = await orchestratorService.confirmAndContinue(
        'test-workflow-id',
        'test-step-id',
        true,
        'test-user'
      );
      
      expect(result.success).toBe(true);
    });
  });

  describe('Error Handling', () => {
    it('should handle invalid requests gracefully', async () => {
      const request = {
        userId: 'test-user',
        conversationId: 'test-conv',
        message: '', // Empty message
        useMultiAgent: false,
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should handle agent failures', async () => {
      const request = {
        userId: 'invalid-user',
        conversationId: 'test-conv',
        message: 'Send an email',
        useMultiAgent: false,
      };

      const result = await orchestratorService.processRequest(request);
      
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });
  });
});

// Example test data
export const testWorkflows = {
  simpleEmailSearch: {
    message: 'Show me emails from this week',
    expectedAgents: ['email-agent'],
    expectedSteps: 1,
  },
  
  complexEmailWorkflow: {
    message: 'Find all Amazon emails, summarize them, create a doc, and email it to my assistant',
    expectedAgents: ['email-agent', 'docs-agent'],
    expectedSteps: 4,
  },
  
  calendarAndDocs: {
    message: 'Check tomorrow\'s meetings, create an agenda, and send to attendees',
    expectedAgents: ['calendar-agent', 'docs-agent', 'email-agent'],
    expectedSteps: 3,
  },
  
  dataAnalysis: {
    message: 'Analyze expense spreadsheet, create summary presentation, schedule review meeting',
    expectedAgents: ['sheets-agent', 'slides-agent', 'calendar-agent'],
    expectedSteps: 3,
  },
};