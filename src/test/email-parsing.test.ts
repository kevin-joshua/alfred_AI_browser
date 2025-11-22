import { WorkflowPlannerService } from '../coordination/workflow-planner.service';

describe('Email Parsing Tests', () => {
  let service: WorkflowPlannerService;

  beforeEach(() => {
    // Create a mock service instance to test the private parsing method
    service = new WorkflowPlannerService(null as any, null as any);
  });

  describe('parseEmailFromUserRequest', () => {
    it('should extract email address from user request', () => {
      // Access the private method for testing
      const parseMethod = (service as any).parseEmailFromUserRequest.bind(service);
      
      const testCases = [
        {
          input: 'Send an email to tejasbaid3@gmail.com about the work',
          expected: {
            to: 'tejasbaid3@gmail.com',
            subject: 'the work',
            body: ''
          }
        },
        {
          input: 'Email john@example.com the meeting notes',
          expected: {
            to: 'john@example.com',
            subject: '',
            body: ''
          }
        },
        {
          input: 'Draft an email to team@company.com with subject "Project Update" saying hello',
          expected: {
            to: 'team@company.com',
            subject: 'Project Update',
            body: 'hello'
          }
        },
        {
          input: 'Send email to user@test.com about project status saying we are on track',
          expected: {
            to: 'user@test.com',
            subject: 'project status',
            body: 'we are on track'
          }
        }
      ];

      testCases.forEach(testCase => {
        const result = parseMethod(testCase.input);
        expect(result.to).toBe(testCase.expected.to);
        
        if (testCase.expected.subject) {
          expect(result.subject).toContain(testCase.expected.subject);
        }
        
        if (testCase.expected.body) {
          expect(result.body).toContain(testCase.expected.body);
        }
      });
    });

    it('should handle missing email addresses gracefully', () => {
      const parseMethod = (service as any).parseEmailFromUserRequest.bind(service);
      
      const result = parseMethod('Send an email about the work');
      expect(result.to).toBe('');
      expect(result.subject).toBe('the work');
    });

    it('should handle missing subject gracefully', () => {
      const parseMethod = (service as any).parseEmailFromUserRequest.bind(service);
      
      const result = parseMethod('Send an email to test@example.com');
      expect(result.to).toBe('test@example.com');
      expect(result.subject).toBe('');
    });
  });

  describe('Email regex validation', () => {
    it('should match valid email addresses', () => {
      const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
      
      const validEmails = [
        'tejasbaid3@gmail.com',
        'john@example.com',
        'team@company.com',
        'user.name@domain.co.uk',
        'test+label@example.org'
      ];

      validEmails.forEach(email => {
        const matches = email.match(emailRegex);
        expect(matches).toBeTruthy();
        expect(matches[0]).toBe(email);
      });
    });

    it('should not match invalid email addresses', () => {
      const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
      
      const invalidEmails = [
        '@example.com',
        'user@',
        'user@domain',
        'user.domain.com',
        'user@.com'
      ];

      invalidEmails.forEach(email => {
        const matches = email.match(emailRegex);
        expect(matches).toBeFalsy();
      });
    });
  });
});