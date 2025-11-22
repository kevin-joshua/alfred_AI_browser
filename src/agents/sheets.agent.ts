import { Agent } from './agent.service';
import { SheetsAutomationService } from '../automations/sheets.service';
import { OpenAIService } from '../core/openai/openai.service';

export class SheetsAgent implements Agent {
  name = 'Sheets Agent';
  type = 'spreadsheet';
  capabilities = ['create spreadsheet', 'update spreadsheet', 'read spreadsheet'];

  constructor(
    private sheetsService: SheetsAutomationService,
    private openaiService: OpenAIService,
  ) {}

  async generatePreview(message: string, actionDetail: any): Promise<any> {
    try {
      const result = await this.sheetsService.createSpreadsheet(message, actionDetail);
      return {
        type: 'spreadsheet',
        preview: result,
        content: result,
        message: 'Spreadsheet prepared. Please review and confirm to create.',
      };
    } catch (error) {
      return {
        type: 'spreadsheet',
        error: error.message,
        message: 'Failed to generate spreadsheet preview.',
      };
    }
  }

  async execute(userId: string, message: string, actionDetail: any): Promise<any> {
    try {
      const parameters = { ...actionDetail, userId };
      const result = await this.sheetsService.createSpreadsheet(message, parameters);
      
      return {
        type: 'spreadsheet',
        success: true,
        output: result,
        message: result,
      };
    } catch (error) {
      return {
        type: 'spreadsheet',
        success: false,
        error: error.message,
        message: 'Failed to create spreadsheet.',
      };
    }
  }
}