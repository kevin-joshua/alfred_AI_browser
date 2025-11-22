import { Agent } from './agent.service';
import { CalendarService } from '../automations/calendar.service';
import { OpenAIService } from '../core/openai/openai.service';

export class CalendarAgent implements Agent {
  name = 'Calendar Agent';
  type = 'calendar';
  capabilities = ['create event', 'update event', 'list events', 'find time'];

  constructor(
    private calendarService: CalendarService,
    private openaiService: OpenAIService,
  ) {}

  async generatePreview(message: string, actionDetail: any): Promise<any> {
    try {
      // Generate calendar event preview
      const result = await this.calendarService.createEvent(message, actionDetail);
      return {
        type: 'calendar',
        preview: result,
        content: result,
        message: 'Calendar event prepared. Please review and confirm to create.',
      };
    } catch (error) {
      return {
        type: 'calendar',
        error: error.message,
        message: 'Failed to generate calendar event preview.',
      };
    }
  }

  async execute(userId: string, message: string, actionDetail: any): Promise<any> {
    try {
      const parameters = { ...actionDetail, userId };
      const result = await this.calendarService.createEvent(message, parameters);
      
      return {
        type: 'calendar',
        success: true,
        output: result,
        message: result,
      };
    } catch (error) {
      return {
        type: 'calendar',
        success: false,
        error: error.message,
        message: 'Failed to create calendar event.',
      };
    }
  }
}