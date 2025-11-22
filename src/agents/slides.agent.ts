import { Agent } from './agent.service';
import { SlidesAutomationService } from '../automations/slides.service';
import { OpenAIService } from '../core/openai/openai.service';

export class SlidesAgent implements Agent {
  name = 'Slides Agent';
  type = 'presentation';
  capabilities = ['create presentation', 'update presentation', 'read presentation'];

  constructor(
    private slidesService: SlidesAutomationService,
    private openaiService: OpenAIService,
  ) {}

  async generatePreview(message: string, actionDetail: any): Promise<any> {
    try {
      const result = await this.slidesService.createPresentation(message, actionDetail);
      return {
        type: 'presentation',
        preview: result,
        content: result,
        message: 'Presentation prepared. Please review and confirm to create.',
      };
    } catch (error) {
      return {
        type: 'presentation',
        error: error.message,
        message: 'Failed to generate presentation preview.',
      };
    }
  }

  async execute(userId: string, message: string, actionDetail: any): Promise<any> {
    try {
      const parameters = { ...actionDetail, userId };
      const result = await this.slidesService.createPresentation(message, parameters);
      
      return {
        type: 'presentation',
        success: true,
        output: result,
        message: result,
      };
    } catch (error) {
      return {
        type: 'presentation',
        success: false,
        error: error.message,
        message: 'Failed to create presentation.',
      };
    }
  }
}