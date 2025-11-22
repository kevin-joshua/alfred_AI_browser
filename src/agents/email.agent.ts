import { Agent } from './agent.service';
import { EmailService } from '../automations/email.service';
import { OpenAIService } from '../core/openai/openai.service';

export class EmailAgent implements Agent {
  name = 'Email Agent';
  type = 'email';
  capabilities = ['send email', 'draft email', 'summarize emails', 'search emails'];

  constructor(
    private emailService: EmailService,
    private openaiService: OpenAIService,
  ) {}

  async generatePreview(message: string, actionDetail: any): Promise<any> {
    try {
      const result = await this.emailService.draftEmail(message, actionDetail);
      return {
        type: 'email',
        preview: result,
        content: result,
        message: 'Email draft prepared. Please review and confirm to send.',
      };
    } catch (error) {
      return {
        type: 'email',
        error: error.message,
        message: 'Failed to generate email preview.',
      };
    }
  }

  async execute(userId: string, message: string, actionDetail: any): Promise<any> {
    try {
      const parameters = { ...actionDetail, userId };
      const result = await this.emailService.sendDirectEmail(message, parameters);
      
      return {
        type: 'email',
        success: true,
        output: result,
        message: result,
      };
    } catch (error) {
      return {
        type: 'email',
        success: false,
        error: error.message,
        message: 'Failed to send email.',
      };
    }
  }
}