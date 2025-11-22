import { Injectable } from '@nestjs/common';
import { BaseAgent } from '../base/base.agent';
import { AgentCapability, AgentTask, AgentResult } from '../types/agent.types';
import { SheetsService } from '../../core/sheets/sheets.service';
import { SheetsAutomationService } from '../../automations/sheets.service';

@Injectable()
export class SheetsAgent extends BaseAgent {
  constructor(
    private readonly sheetsService: SheetsService,
    private readonly sheetsAutomation: SheetsAutomationService,
  ) {
    super(
      'sheets-agent',
      'Sheets Agent',
      'Handles all Google Sheets operations',
      [
        AgentCapability.SHEETS_CREATE,
        AgentCapability.SHEETS_UPDATE,
        AgentCapability.SHEETS_READ,
        AgentCapability.SHEETS_ANALYZE,
      ]
    );
  }

  protected async performTask(task: AgentTask): Promise<AgentResult> {
    try {
      switch (task.type) {
        case AgentCapability.SHEETS_CREATE:
          return await this.createSpreadsheet(task);
        
        case AgentCapability.SHEETS_UPDATE:
          return await this.updateSpreadsheet(task);
        
        case AgentCapability.SHEETS_READ:
          return await this.readSpreadsheet(task);
        
        case AgentCapability.SHEETS_ANALYZE:
          return await this.analyzeSpreadsheet(task);
        
        default:
          return this.createErrorResult(task.id, `Unsupported sheets operation: ${task.type}`);
      }
    } catch (error) {
      this.logger.error(`Error in SheetsAgent:`, error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  private async createSpreadsheet(task: AgentTask): Promise<AgentResult> {
    const { title, data, headers } = task.input;
    const { userId } = task.context;

    const spreadsheet = await this.sheetsService.createSpreadsheet(userId, {
      properties: {
        title: title || 'Untitled Spreadsheet',
      },
    });

    // Add headers if provided
    if (headers && headers.length > 0) {
      await this.sheetsService.updateValues(userId, spreadsheet.spreadsheetId, {
        range: 'A1:Z1',
        values: [headers],
      });
    }

    // Add data if provided
    if (data && data.length > 0) {
      const startRow = headers ? 2 : 1;
      await this.sheetsService.updateValues(userId, spreadsheet.spreadsheetId, {
        range: `A${startRow}:Z${startRow + data.length}`,
        values: data,
      });
    }

    const preview = {
      spreadsheetId: spreadsheet.spreadsheetId,
      title: spreadsheet.properties.title,
      url: `https://docs.google.com/spreadsheets/d/${spreadsheet.spreadsheetId}/edit`,
      headers,
      rowCount: data ? data.length : 0,
    };

    return this.createSuccessResult(
      task.id,
      { spreadsheet, preview },
      undefined,
      {
        message: 'Would you like to create this spreadsheet?',
        preview,
        action: 'confirm_create_sheet',
      }
    );
  }

  private async updateSpreadsheet(task: AgentTask): Promise<AgentResult> {
    const { spreadsheetId, range, values, append } = task.input;
    const { userId } = task.context;

    let result;
    if (append) {
      result = await this.sheetsService.appendValues(userId, spreadsheetId, {
        range: range || 'A1',
        values,
      });
    } else {
      result = await this.sheetsService.updateValues(userId, spreadsheetId, {
        range: range || 'A1',
        values,
      });
    }

    const preview = {
      spreadsheetId,
      range: result.updatedRange,
      updatedRows: result.updatedRows,
      updatedColumns: result.updatedColumns,
      url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    };

    return this.createSuccessResult(
      task.id,
      { result, preview },
      undefined,
      {
        message: 'Would you like to update this spreadsheet?',
        preview,
        action: 'confirm_update_sheet',
      }
    );
  }

  private async readSpreadsheet(task: AgentTask): Promise<AgentResult> {
    const { spreadsheetId, range } = task.input;
    const { userId } = task.context;

    const spreadsheet = await this.sheetsService.getSpreadsheet(userId, spreadsheetId);
    const values = await this.sheetsService.getValues(userId, spreadsheetId, range || 'A1:Z1000');

    return this.createSuccessResult(task.id, {
      spreadsheetId,
      title: spreadsheet.properties.title,
      values: values.values || [],
      range: values.range,
      url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    });
  }

  private async analyzeSpreadsheet(task: AgentTask): Promise<AgentResult> {
    const { spreadsheetId, analysisType = 'summary' } = task.input;
    const { userId } = task.context;

    const spreadsheet = await this.sheetsService.getSpreadsheet(userId, spreadsheetId);
    const values = await this.sheetsService.getValues(userId, spreadsheetId, 'A1:Z1000');

    if (!values.values || values.values.length === 0) {
      return this.createErrorResult(task.id, 'No data found in spreadsheet');
    }

    const analysis = this.performAnalysis(values.values, analysisType);

    return this.createSuccessResult(task.id, {
      spreadsheetId,
      title: spreadsheet.properties.title,
      analysisType,
      analysis,
      dataRange: values.range,
      url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    });
  }

  private performAnalysis(values: any[][], analysisType: string): any {
    const headers = values[0] || [];
    const data = values.slice(1);

    switch (analysisType) {
      case 'summary':
        return {
          totalRows: data.length,
          totalColumns: headers.length,
          headers,
          sampleData: data.slice(0, 5),
        };

      case 'statistics':
        const stats: any = {};
        headers.forEach((header, index) => {
          const column = data.map(row => row[index]).filter(cell => cell !== undefined && cell !== '');
          const numericValues = column.map(Number).filter(n => !isNaN(n));
          
          if (numericValues.length > 0) {
            stats[header] = {
              count: numericValues.length,
              sum: numericValues.reduce((a, b) => a + b, 0),
              avg: numericValues.reduce((a, b) => a + b, 0) / numericValues.length,
              min: Math.min(...numericValues),
              max: Math.max(...numericValues),
            };
          } else {
            stats[header] = {
              count: column.length,
              type: 'text',
              uniqueValues: [...new Set(column)].length,
            };
          }
        });
        return stats;

      default:
        return { message: 'Analysis type not supported' };
    }
  }
}