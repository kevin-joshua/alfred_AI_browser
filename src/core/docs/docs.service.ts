import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google } from 'googleapis';
import { AuthService } from '../../auth/auth.service';
import { SupabaseService } from '../../supabase/supabase.service';

export interface DocumentContent {
  title: string;
  content: string;
}

@Injectable()
export class DocsService {
  private readonly logger = new Logger(DocsService.name);

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private supabaseService: SupabaseService,
  ) {}

  private async getDocsClient(userId: string): Promise<any> {
    try {
      const tokens = await this.supabaseService.getUserTokens(userId);
      
      if (!tokens) {
        throw new Error('No Google tokens found for user. Please re-authenticate.');
      }

      const authClient = this.authService.getAuthenticatedClient(tokens);
      const docs = google.docs({ version: 'v1', auth: authClient });
      
      return docs;
    } catch (error) {
      this.logger.error('[DOCS] Failed to create Docs client:', error);
      throw error;
    }
  }

  async createDocument(userId: string, documentData: { title: string }): Promise<{ documentId: string; title: string }> {
    try {
      const docs = await this.getDocsClient(userId);
      
      const response = await docs.documents.create({
        requestBody: {
          title: documentData.title,
        },
      });
      
      return {
        documentId: response.data.documentId,
        title: response.data.title,
      };
    } catch (error) {
      this.logger.error('[DOCS] Failed to create document:', error);
      throw error;
    }
  }

  async updateDocument(userId: string, documentId: string, updateData: { requests: any[] }): Promise<any> {
    try {
      const docs = await this.getDocsClient(userId);
      
      const response = await docs.documents.batchUpdate({
        documentId: documentId,
        requestBody: {
          requests: updateData.requests,
        },
      });
      
      return response.data;
    } catch (error) {
      this.logger.error('[DOCS] Failed to update document:', error);
      throw error;
    }
  }

  async getDocument(userId: string, documentId: string): Promise<{ 
    title: string; 
    content: string; 
    documentId: string; 
    revisionId: string; 
    body: any 
  }> {
    try {
      const docs = await this.getDocsClient(userId);
      
      const response = await docs.documents.get({
        documentId: documentId,
      });
      
      const document = response.data;
      const content = this.extractTextFromDocument(document);
      
      return {
        title: document.title,
        content: content,
        documentId: document.documentId,
        revisionId: document.revisionId,
        body: document.body,
      };
    } catch (error) {
      this.logger.error('[DOCS] Failed to get document:', error);
      throw error;
    }
  }

  async exportDocument(userId: string, documentId: string, mimeType: string): Promise<Buffer> {
    try {
      const docs = await this.getDocsClient(userId);
      
      const response = await docs.documents.get({
        documentId: documentId,
      });
      
      // For now, return the document content as a buffer
      // In a real implementation, you'd use the Google Drive API to export
      const content = this.extractTextFromDocument(response.data);
      return Buffer.from(content, 'utf-8');
    } catch (error) {
      this.logger.error('[DOCS] Failed to export document:', error);
      throw error;
    }
  }

  private extractTextFromDocument(document: any): string {
    if (!document.body || !document.body.content) {
      return '';
    }

    let text = '';
    for (const element of document.body.content) {
      if (element.paragraph) {
        for (const textElement of element.paragraph.elements || []) {
          if (textElement.textRun) {
            text += textElement.textRun.content;
          }
        }
      }
    }

    return text;
  }
}