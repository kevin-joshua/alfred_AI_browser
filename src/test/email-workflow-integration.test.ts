import { Test, TestingModule } from '@nestjs/testing';
import { WorkflowPlannerService } from '../coordination/workflow-planner.service';
import { AIService } from '../ai/ai.service';
import { IntentDetectorService } from '../ai/intent-detector';

describe('Email Workflow Integration Tests', () => {
  let workflowPlannerService: WorkflowPlannerService;
  let aiService: AIService;
  let intentDetectorService: IntentDetectorService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkflowPlannerService,
        {
          provide: AIService,
          useValue: {
            generateText: jest.fn(),
          },
        },
        {
          provide: IntentDetectorService,
          useValue: {
            detectMultipleIntents: jest.fn(),
          },
        },
      ],
    }).compile();

    workflowPlannerService = module.get<WorkflowPlannerService>(WorkflowPlannerService);
    aiService = module.get<AIService>(AIService);
    intentDetectorService = module.get<IntentDetectorService>(IntentDetectorService);
  });

  describe('Email Parsing in Workflow Planning', () => {
    it('should parse email addresses from user requests', async () => {
      // Mock the AI service to simulate failure (triggering fallback)
      jest.spyOn(aiService, 'generateText').mockResolvedValue('Invalid JSON response');

      // Mock the intent detection to return email.send
      jest.spyOn(workflowPlannerService as any, 'detectMultipleIntents').mockResolvedValue(['email:send']);

      const workflow = await workflowPlannerService.planWorkflow(
        'Send an email to tejasbaid3@gmail.com about the work',
        'test-user'
      );

      expect(workflow.steps).toHaveLength(1);
      expect(workflow.steps[0].task.input.to).toBe('tejasbaid3@gmail.com');
      expect(workflow.steps[0].task.input.subject).toBe('the work');
    });

    it('should handle complex email requests with multiple parts', async () => {
      // Mock the AI service to simulate failure (triggering fallback)
      jest.spyOn(aiService, 'generateText').mockResolvedValue('Invalid JSON response');
      jest.spyOn(workflowPlannerService as any, 'detectMultipleIntents').mockResolvedValue(['email:send']);

      const workflow = await workflowPlannerService.planWorkflow(
        'Send an email to john@example.com about project status saying we are on track',
        'test-user'
      );

      expect(workflow.steps).toHaveLength(1);
      expect(workflow.steps[0].task.input.to).toBe('john@example.com');
      expect(workflow.steps[0].task.input.subject).toBe('project status');
      expect(workflow.steps[0].task.input.body).toBe('we are on track');
    });

    it('should handle email drafting requests', async () => {
      jest.spyOn(aiService, 'generateText').mockResolvedValue('Invalid JSON response');
      jest.spyOn(workflowPlannerService as any, 'detectMultipleIntents').mockResolvedValue(['email:draft']);

      const workflow = await workflowPlannerService.planWorkflow(
        'Draft an email to team@company.com with subject "Meeting Update"',
        'test-user'
      );

      expect(workflow.steps).toHaveLength(1);
      expect(workflow.steps[0].task.input.to).toBe('team@company.com');
      expect(workflow.steps[0].task.input.subject).toBe('Meeting Update');
    });

    it('should handle requests with no email address gracefully', async () => {
      jest.spyOn(aiService, 'generateText').mockResolvedValue('Invalid JSON response');
      jest.spyOn(workflowPlannerService as any, 'detectMultipleIntents').mockResolvedValue(['email:send']);

      const workflow = await workflowPlannerService.planWorkflow(
        'Send an email about the project',
        'test-user'
      );

      expect(workflow.steps).toHaveLength(1);
      expect(workflow.steps[0].task.input.to).toBe('');
      expect(workflow.steps[0].task.input.subject).toBe('the project');
    });

    it('should handle multiple email addresses by selecting the first one', async () => {
      jest.spyOn(aiService, 'generateText').mockResolvedValue('Invalid JSON response');
      jest.spyOn(workflowPlannerService as any, 'detectMultipleIntents').mockResolvedValue(['email:send']);

      const workflow = await workflowPlannerService.planWorkflow(
        'Send an email to john@example.com and jane@example.com about the meeting',
        'test-user'
      );

      expect(workflow.steps).toHaveLength(1);
      expect(workflow.steps[0].task.input.to).toBe('john@example.com');
      expect(workflow.steps[0].task.input.subject).toBe('the meeting');
    });
  });

  describe('Email Validation', () => {
    it('should validate email format correctly', () => {
      const parseMethod = (workflowPlannerService as any).parseEmailFromUserRequest.bind(workflowPlannerService);
      
      // Valid email addresses
      expect(parseMethod('Send to valid@example.com').to).toBe('valid@example.com');
      expect(parseMethod('Send to user.name@domain.co.uk').to).toBe('user.name@domain.co.uk');
      expect(parseMethod('Send to test+label@example.org').to).toBe('test+label@example.org');
      
      // Invalid patterns should not match
      expect(parseMethod('Send to @invalid.com').to).toBe('');
      expect(parseMethod('Send to invalid@').to).toBe('');
      expect(parseMethod('Send to invalid.com').to).toBe('');
    });
  });
});