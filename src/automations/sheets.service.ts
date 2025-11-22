import { Injectable, Logger } from '@nestjs/common';
import { AIService } from '../ai/ai.service';
import { SheetsService } from '../core/sheets/sheets.service';

@Injectable()
export class SheetsAutomationService {
  private readonly logger = new Logger(SheetsAutomationService.name);

  constructor(
    private readonly aiService: AIService,
    private readonly sheetsService: SheetsService,
  ) {}

  /** Create a new Google Spreadsheet */
  async createSpreadsheet(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      if (!userId) {
        throw new Error('User ID required for creating spreadsheets');
      }

      // Generate spreadsheet content using AI
      const spreadsheetContent = await this.aiService.generateSpreadsheetContent(prompt, context);
      
      // Create spreadsheet
      const result = await this.sheetsService.createSpreadsheet(userId, {
        properties: {
          title: spreadsheetContent.title,
        },
      });
      
      // Add data with proper formatting if available
      if (spreadsheetContent.headers && spreadsheetContent.headers.length > 0) {
        // Add headers with formatting
        await this.sheetsService.updateValues(userId, result.spreadsheetId, {
          range: 'A1:Z1',
          values: [spreadsheetContent.headers],
        });
        
        // Apply header formatting
        await this.formatHeaders(userId, result.spreadsheetId, spreadsheetContent.headers.length);
      }
      
      if (spreadsheetContent.data && spreadsheetContent.data.length > 0) {
        const startRow = spreadsheetContent.headers ? 2 : 1;
        const processedData = this.formatSpreadsheetData(spreadsheetContent.data);
        
        await this.sheetsService.updateValues(userId, result.spreadsheetId, {
          range: `A${startRow}:Z${startRow + processedData.length}`,
          values: processedData,
        });
        
        // Apply data formatting
        await this.formatDataRows(userId, result.spreadsheetId, startRow, processedData.length, spreadsheetContent.headers?.length || processedData[0]?.length || 0);
      }
      
      const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${result.spreadsheetId}/edit`;
      return JSON.stringify({
        type: 'sheets.create',
        success: true,
        data: {
          spreadsheetId: result.spreadsheetId,
          title: spreadsheetContent.title,
          url: spreadsheetUrl
        },
        message: `Google Spreadsheet created successfully, master`
      });
    } catch (error) {
      this.logger.error('[SHEETS] Failed to create spreadsheet:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'sheets.create',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      // Check for missing tokens
      if (error.message?.includes('No Google tokens found')) {
        return JSON.stringify({
          type: 'sheets.create',
          success: false,
          message: `Google credentials not found, master. Please authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'sheets.create',
        success: false,
        message: `Failed to create spreadsheet, master: ${error.message}`
      });
    }
  }

  /** Update an existing Google Spreadsheet */
  async updateSpreadsheet(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      const spreadsheetId = parameters?.spreadsheetId;
      const range = parameters?.range || 'A1';
      
      if (!userId) {
        throw new Error('User ID required for updating spreadsheets');
      }
      
      if (!spreadsheetId) {
        return JSON.stringify({
          type: 'sheets.update',
          success: false,
          message: `I need the spreadsheet ID to update a Google Spreadsheet, master. Please provide the spreadsheet ID or URL.`
        });
      }

      // Generate new data using AI
      const newData = await this.aiService.generateSpreadsheetData(prompt, context);
      
      // Update spreadsheet
      await this.sheetsService.updateValues(userId, spreadsheetId, {
        range: range,
        values: newData,
      });
      
      return JSON.stringify({
        type: 'sheets.update',
        success: true,
        data: {
          spreadsheetId: spreadsheetId,
          range: range,
          rowsUpdated: newData.length
        },
        message: `Google Spreadsheet updated successfully, master`
      });
    } catch (error) {
      this.logger.error('[SHEETS] Failed to update spreadsheet:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'sheets.update',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'sheets.update',
        success: false,
        message: `Failed to update spreadsheet, master: ${error.message}`
      });
    }
  }

  /** Read a Google Spreadsheet */
  async readSpreadsheet(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      const spreadsheetId = parameters?.spreadsheetId;
      const range = parameters?.range || 'A1:Z100';
      
      if (!userId) {
        throw new Error('User ID required for reading spreadsheets');
      }
      
      if (!spreadsheetId) {
        return JSON.stringify({
          type: 'sheets.read',
          success: false,
          message: `I need the spreadsheet ID to read a Google Spreadsheet, master. Please provide the spreadsheet ID or URL.`
        });
      }

      // Get spreadsheet content
      const spreadsheet = await this.sheetsService.getSpreadsheet(userId, spreadsheetId);
      const values = await this.sheetsService.getValues(userId, spreadsheetId, range);
      
      // Generate summary or response based on the prompt
      const response = await this.aiService.generateSpreadsheetSummary(values.values, prompt, context);
      
      return JSON.stringify({
        type: 'sheets.read',
        success: true,
        data: {
          spreadsheetId: spreadsheetId,
          title: spreadsheet.properties.title,
          range: range,
          summary: response
        },
        message: `Spreadsheet read successfully, master`
      });
    } catch (error) {
      this.logger.error('[SHEETS] Failed to read spreadsheet:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'sheets.read',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'sheets.read',
        success: false,
        message: `Failed to read spreadsheet, master: ${error.message}`
      });
    }
  }

  /** Generate a general response for sheets-related queries */
  async generateResponse(prompt: string, context?: string): Promise<string> {
    return `I can help you with Google Sheets automation, Master Baid:
    
• **Create Spreadsheets**: "Create a spreadsheet for budget tracking"
• **Update Spreadsheets**: "Update spreadsheet [ID] with new data..."
• **Read Spreadsheets**: "Analyze data in spreadsheet [ID]" or "What's in spreadsheet [ID]?"
• **Data Analysis**: Generate insights from spreadsheet data

For your request: "${prompt}"

Could you please be more specific about what you'd like me to help you with? For example:
- "Create a spreadsheet for our monthly expenses"
- "Update spreadsheet 1ABC2D3E with sales data"
- "Analyze the data in spreadsheet 1ABC2D3E"

How may I assist you with Google Sheets, Master Baid?`;
  }

  /** Format spreadsheet data for better display */
  private formatSpreadsheetData(data: any[][]): any[][] {
    return data.map(row => 
      row.map(cell => {
        if (typeof cell === 'string') {
          // Clean up common formatting issues
          return cell.trim();
        }
        if (typeof cell === 'number') {
          // Format numbers appropriately
          return cell;
        }
        return cell;
      })
    );
  }

  /** Apply formatting to header row */
  private async formatHeaders(userId: string, spreadsheetId: string, columnCount: number): Promise<void> {
    try {
      await this.sheetsService.batchUpdate(userId, spreadsheetId, {
        requests: [
          {
            repeatCell: {
              range: {
                sheetId: 0,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: columnCount,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: {
                    red: 0.9,
                    green: 0.9,
                    blue: 0.9,
                  },
                  textFormat: {
                    bold: true,
                    fontSize: 11,
                  },
                  borders: {
                    top: { style: 'SOLID', width: 1 },
                    bottom: { style: 'SOLID', width: 1 },
                    left: { style: 'SOLID', width: 1 },
                    right: { style: 'SOLID', width: 1 },
                  },
                },
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat,borders)',
            },
          },
        ],
      });
    } catch (error) {
      this.logger.warn('[SHEETS] Failed to format headers:', error);
    }
  }

  /** Apply formatting to data rows */
  private async formatDataRows(userId: string, spreadsheetId: string, startRow: number, rowCount: number, columnCount: number): Promise<void> {
    try {
      await this.sheetsService.batchUpdate(userId, spreadsheetId, {
        requests: [
          {
            repeatCell: {
              range: {
                sheetId: 0,
                startRowIndex: startRow - 1,
                endRowIndex: startRow - 1 + rowCount,
                startColumnIndex: 0,
                endColumnIndex: columnCount,
              },
              cell: {
                userEnteredFormat: {
                  borders: {
                    top: { style: 'SOLID', width: 1 },
                    bottom: { style: 'SOLID', width: 1 },
                    left: { style: 'SOLID', width: 1 },
                    right: { style: 'SOLID', width: 1 },
                  },
                  textFormat: {
                    fontSize: 10,
                  },
                },
              },
              fields: 'userEnteredFormat(borders,textFormat)',
            },
          },
          {
            autoResizeDimensions: {
              dimensions: {
                sheetId: 0,
                dimension: 'COLUMNS',
                startIndex: 0,
                endIndex: columnCount,
              },
            },
          },
        ],
      });
    } catch (error) {
      this.logger.warn('[SHEETS] Failed to format data rows:', error);
    }
  }
} 