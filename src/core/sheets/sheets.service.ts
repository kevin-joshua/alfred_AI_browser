import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google } from 'googleapis';
import { AuthService } from '../../auth/auth.service';
import { SupabaseService } from '../../supabase/supabase.service';

export interface SpreadsheetContent {
  title: string;
  data?: string[][];
  headers?: string[];
}

@Injectable()
export class SheetsService {
  private readonly logger = new Logger(SheetsService.name);

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private supabaseService: SupabaseService,
  ) {}

  private async getSheetsClient(userId: string): Promise<any> {
    try {
      const tokens = await this.supabaseService.getUserTokens(userId);
      
      if (!tokens) {
        throw new Error('No Google tokens found for user. Please re-authenticate.');
      }

      const authClient = this.authService.getAuthenticatedClient(tokens);
      const sheets = google.sheets({ version: 'v4', auth: authClient });
      
      return sheets;
    } catch (error) {
      this.logger.error('[SHEETS] Failed to create Sheets client:', error);
      throw error;
    }
  }

  async createSpreadsheet(userId: string, spreadsheetData: { properties: { title: string } }): Promise<{ spreadsheetId: string; properties: { title: string } }> {
    try {
      const sheets = await this.getSheetsClient(userId);
      
      const response = await sheets.spreadsheets.create({
        requestBody: spreadsheetData,
      });
      
      return {
        spreadsheetId: response.data.spreadsheetId,
        properties: response.data.properties,
      };
    } catch (error) {
      this.logger.error('[SHEETS] Failed to create spreadsheet:', error);
      throw error;
    }
  }

  async updateValues(userId: string, spreadsheetId: string, updateData: { range: string; values: any[][] }): Promise<any> {
    try {
      const sheets = await this.getSheetsClient(userId);
      
      const response = await sheets.spreadsheets.values.update({
        spreadsheetId: spreadsheetId,
        range: updateData.range,
        valueInputOption: 'RAW',
        requestBody: {
          values: updateData.values,
        },
      });
      
      return response.data;
    } catch (error) {
      this.logger.error('[SHEETS] Failed to update values:', error);
      throw error;
    }
  }

  async appendValues(userId: string, spreadsheetId: string, appendData: { range: string; values: any[][] }): Promise<any> {
    try {
      const sheets = await this.getSheetsClient(userId);
      
      const response = await sheets.spreadsheets.values.append({
        spreadsheetId: spreadsheetId,
        range: appendData.range,
        valueInputOption: 'RAW',
        requestBody: {
          values: appendData.values,
        },
      });
      
      return response.data;
    } catch (error) {
      this.logger.error('[SHEETS] Failed to append values:', error);
      throw error;
    }
  }

  async getSpreadsheet(userId: string, spreadsheetId: string): Promise<{ properties: { title: string } }> {
    try {
      const sheets = await this.getSheetsClient(userId);
      
      const response = await sheets.spreadsheets.get({
        spreadsheetId: spreadsheetId,
      });
      
      return {
        properties: response.data.properties,
      };
    } catch (error) {
      this.logger.error('[SHEETS] Failed to get spreadsheet:', error);
      throw error;
    }
  }

  async getValues(userId: string, spreadsheetId: string, range: string): Promise<{ values: any[][]; range: string }> {
    try {
      const sheets = await this.getSheetsClient(userId);
      
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: range,
      });
      
      return {
        values: response.data.values || [],
        range: response.data.range || range,
      };
    } catch (error) {
      this.logger.error('[SHEETS] Failed to get values:', error);
      throw error;
    }
  }

  async batchUpdate(userId: string, spreadsheetId: string, batchData: { requests: any[] }): Promise<any> {
    try {
      const sheets = await this.getSheetsClient(userId);
      
      const response = await sheets.spreadsheets.batchUpdate({
        spreadsheetId: spreadsheetId,
        requestBody: batchData,
      });
      
      return response.data;
    } catch (error) {
      this.logger.error('[SHEETS] Failed to batch update:', error);
      throw error;
    }
  }
}