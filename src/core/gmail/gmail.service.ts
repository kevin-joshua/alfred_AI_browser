import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { AuthService } from '../../auth/auth.service';
import { SupabaseService } from '../../supabase/supabase.service';

interface EmailContent {
  to: string;
  subject: string;
  body: string;
  cc?: string[];
  bcc?: string[];
}

@Injectable()
export class GmailService {
  private readonly logger = new Logger(GmailService.name);

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private supabaseService: SupabaseService,
  ) {
    this.logger.debug('[GMAIL] Service initialized');
  }

  private encodeMessage(message: string) {
    return Buffer.from(message).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  private createEmail(emailContent: EmailContent): string {
    // Convert plain text body to HTML format for proper rendering
    const htmlBody = this.convertPlainTextToHtml(emailContent.body);
    
    const message = [
      'Content-Type: text/html; charset="UTF-8"\n',
      'MIME-Version: 1.0\n',
      'Content-Transfer-Encoding: 7bit\n',
      `To: ${emailContent.to}\n`,
      `Subject: ${emailContent.subject}\n`,
      emailContent.cc ? `Cc: ${emailContent.cc.join(',')}\n` : '',
      emailContent.bcc ? `Bcc: ${emailContent.bcc.join(',')}\n` : '',
      '\n',
      htmlBody,
    ].join('');

    return this.encodeMessage(message);
  }

  /** Convert plain text content to proper HTML */
  private convertPlainTextToHtml(plainText: string): string {
    if (!plainText) return '';
    
    return plainText
      // Convert line breaks to HTML breaks
      .replace(/\n/g, '<br>')
      // Convert double breaks to paragraphs
      .replace(/<br><br>/g, '</p><p>')
      // Wrap in paragraphs
      .replace(/^/, '<p>')
      .replace(/$/, '</p>')
      // Clean up empty paragraphs
      .replace(/<p><\/p>/g, '')
      // Fix paragraph spacing for bullets
      .replace(/(<br>•)/g, '<br><br>•')
      // Ensure proper spacing around lists
      .replace(/(•[^<]*)<br>([^•])/g, '$1<br><br>$2')
      // Clean up any triple breaks
      .replace(/<br><br><br>/g, '<br><br>');
  }

  private async getGmailClient(userId: string, retryCount = 0): Promise<any> {
    try {
      // Get user tokens from database
      const tokens = await this.supabaseService.getUserTokens(userId);
      
      if (!tokens) {
        throw new Error('No Google tokens found for user. Please re-authenticate.');
      }

      if (!tokens.access_token) {
        throw new Error('No access token found');
      }

      // Create authenticated OAuth client
      const authClient = this.authService.getAuthenticatedClient(tokens);
      
      // Create Gmail client with user's auth
      const gmail = google.gmail({ version: 'v1', auth: authClient });
      
      this.logger.debug('[GMAIL] Created authenticated Gmail client for user:', { userId });
      return gmail;
    } catch (error) {
      this.logger.error('[GMAIL] Failed to create Gmail client:', error);
      
      // If it's an invalid_grant error and we have a refresh token, try to refresh
      if (error.message?.includes('invalid_grant') && retryCount === 0) {
        this.logger.debug('[GMAIL] Attempting to refresh tokens due to invalid_grant error');
        
        try {
          const tokens = await this.supabaseService.getUserTokens(userId);
          if (tokens?.refresh_token) {
            const newAccessToken = await this.authService.refreshAccessToken(tokens.refresh_token);
            
            // Update tokens in database
            await this.supabaseService.updateUserTokens(userId, {
              access_token: newAccessToken,
              refresh_token: tokens.refresh_token
            });
            
            this.logger.debug('[GMAIL] Successfully refreshed tokens, retrying Gmail client creation');
            return this.getGmailClient(userId, retryCount + 1);
          }
        } catch (refreshError) {
          this.logger.error('[GMAIL] Failed to refresh tokens:', refreshError);
          throw new Error('Authentication failed. Please re-authenticate with Google.');
        }
      }
      
      throw error;
    }
  }

  async createDraft(emailContent: EmailContent, userId?: string): Promise<{ id: string }> {
    try {
      const gmail = userId ? await this.getGmailClient(userId) : google.gmail({ version: 'v1', auth: this.authService.getOAuth2Client() });
      const encodedMessage = this.createEmail(emailContent);

      const draft = await gmail.users.drafts.create({
        userId: 'me',
        requestBody: {
          message: {
            raw: encodedMessage,
          },
        },
      });

      this.logger.debug('[GMAIL] Draft created:', { id: draft.data.id });
      return { id: draft.data.id };
    } catch (error) {
      this.logger.error('[GMAIL] Failed to create draft:', error);
      throw error;
    }
  }

  async sendDraft(draftId: string, userId?: string): Promise<void> {
    try {
      const gmail = userId ? await this.getGmailClient(userId) : google.gmail({ version: 'v1', auth: this.authService.getOAuth2Client() });
      
      await gmail.users.drafts.send({
        userId: 'me',
        requestBody: {
          id: draftId,
        },
      });

      this.logger.debug('[GMAIL] Draft sent:', { draftId });
    } catch (error) {
      this.logger.error('[GMAIL] Failed to send draft:', error);
      throw error;
    }
  }

  async sendEmail(emailContent: EmailContent, userId?: string): Promise<{ id: string; threadId?: string }> {
    try {
      this.logger.debug('[GMAIL] Sending email:', { to: emailContent.to, subject: emailContent.subject, userId });
      
      const gmail = userId ? await this.getGmailClient(userId) : google.gmail({ version: 'v1', auth: this.authService.getOAuth2Client() });
      const encodedMessage = this.createEmail(emailContent);

      const result = await gmail.users.messages.send({
        userId: 'me',
        requestBody: {
          raw: encodedMessage,
        },
      });

      this.logger.debug('[GMAIL] Email sent successfully:', { messageId: result.data.id, to: emailContent.to });
      
      return {
        id: result.data.id,
        threadId: result.data.threadId
      };
    } catch (error) {
      this.logger.error('[GMAIL] Failed to send email:', error);
      
      // Check if it's an authentication error
      if (error.message?.includes('invalid_grant') || error.message?.includes('invalid_token')) {
        throw new Error('Authentication failed. Please re-authenticate with Google to send emails.');
      }
      
      throw error;
    }
  }

  async getDraft(draftId: string, userId?: string): Promise<EmailContent> {
    try {
      const gmail = userId ? await this.getGmailClient(userId) : google.gmail({ version: 'v1', auth: this.authService.getOAuth2Client() });
      
      const draft = await gmail.users.drafts.get({
        userId: 'me',
        id: draftId,
        format: 'full',
      });

      // Parse the draft message and return email content
      // Implementation depends on how you want to parse the message
      return {
        to: '',  // Parse from draft.data
        subject: '',  // Parse from draft.data
        body: '',  // Parse from draft.data
      };
    } catch (error) {
      this.logger.error('[GMAIL] Failed to get draft:', error);
      throw error;
    }
  }

  async getRecentEmails(userId: string, maxResults: number = 10): Promise<Array<{
    id: string;
    from: string;
    subject: string;
    date: string;
    snippet: string;
  }>> {
    try {
      const gmail = await this.getGmailClient(userId);
      
      // Get list of recent message IDs
      const messageList = await gmail.users.messages.list({
        userId: 'me',
        maxResults,
        q: 'in:inbox',
      });

      if (!messageList.data.messages || messageList.data.messages.length === 0) {
        return [];
      }

      // Get detailed info for each message
      const emails = await Promise.all(
        messageList.data.messages.map(async (message) => {
          const messageDetail = await gmail.users.messages.get({
            userId: 'me',
            id: message.id,
            format: 'metadata',
            metadataHeaders: ['From', 'Subject', 'Date'],
          });

          const headers = messageDetail.data.payload.headers;
          const from = headers.find(h => h.name === 'From')?.value || 'Unknown';
          const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
          const date = headers.find(h => h.name === 'Date')?.value || 'Unknown Date';

          return {
            id: message.id,
            from,
            subject,
            date,
            snippet: messageDetail.data.snippet || '',
          };
        })
      );

      this.logger.debug('[GMAIL] Retrieved recent emails:', { count: emails.length });
      return emails;
    } catch (error) {
      this.logger.error('[GMAIL] Failed to get recent emails:', error);
      throw error;
    }
  }

  async searchMessages(userId: string, query: string, maxResults: number = 10): Promise<Array<any>> {
    try {
      const gmail = await this.getGmailClient(userId);
      
      const messageList = await gmail.users.messages.list({
        userId: 'me',
        maxResults,
        q: query,
      });

      if (!messageList.data.messages || messageList.data.messages.length === 0) {
        return [];
      }

      const emails = await Promise.all(
        messageList.data.messages.map(async (message) => {
          const messageDetail = await gmail.users.messages.get({
            userId: 'me',
            id: message.id,
            format: 'full',
          });

          return messageDetail.data;
        })
      );

      return emails;
    } catch (error) {
      this.logger.error('[GMAIL] Failed to search messages:', error);
      throw error;
    }
  }

  async getMessage(userId: string, messageId: string): Promise<any> {
    try {
      const gmail = await this.getGmailClient(userId);
      
      const messageDetail = await gmail.users.messages.get({
        userId: 'me',
        id: messageId,
        format: 'full',
      });

      return messageDetail.data;
    } catch (error) {
      this.logger.error('[GMAIL] Failed to get message:', error);
      throw error;
    }
  }

  async getEmailsByQuery(userId: string, query: string, maxResults: number = 50): Promise<Array<{
    id: string;
    threadId: string;
    from: string;
    to: string;
    subject: string;
    snippet: string;
    body: string;
    date: string;
    hasAttachments: boolean;
    labels: string[];
  }>> {
    try {
      const gmail = await this.getGmailClient(userId);
      
      const messageList = await gmail.users.messages.list({
        userId: 'me',
        maxResults,
        q: query,
      });

      if (!messageList.data.messages || messageList.data.messages.length === 0) {
        return [];
      }

      const emails = await Promise.all(
        messageList.data.messages.map(async (message) => {
          const messageDetail = await gmail.users.messages.get({
            userId: 'me',
            id: message.id,
            format: 'full',
          });

          const headers = messageDetail.data.payload.headers;
          const from = headers.find(h => h.name === 'From')?.value || 'Unknown';
          const to = headers.find(h => h.name === 'To')?.value || 'me';
          const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
          const date = headers.find(h => h.name === 'Date')?.value || new Date().toISOString();

          // Extract body from message
          const body = this.extractMessageBody(messageDetail.data.payload);

          return {
            id: message.id,
            threadId: messageDetail.data.threadId,
            from,
            to,
            subject,
            snippet: messageDetail.data.snippet || '',
            body,
            date,
            hasAttachments: (messageDetail.data.payload.parts || []).some(part => part.filename && part.filename.length > 0),
            labels: messageDetail.data.labelIds || []
          };
        })
      );

      return emails;
    } catch (error) {
      this.logger.error('[GMAIL] Failed to get emails by query:', error);
      throw error;
    }
  }

  async getEmailById(userId: string, emailId: string): Promise<{
    id: string;
    threadId: string;
    from: string;
    to: string;
    subject: string;
    snippet: string;
    body: string;
    date: string;
    hasAttachments: boolean;
    labels: string[];
    read: boolean;
  }> {
    try {
      const gmail = await this.getGmailClient(userId);
      
      const messageDetail = await gmail.users.messages.get({
        userId: 'me',
        id: emailId,
        format: 'full',
      });

      const headers = messageDetail.data.payload.headers;
      const from = headers.find(h => h.name === 'From')?.value || 'Unknown';
      const to = headers.find(h => h.name === 'To')?.value || 'me';
      const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
      const date = headers.find(h => h.name === 'Date')?.value || new Date().toISOString();

      // Extract body from message
      const body = this.extractMessageBody(messageDetail.data.payload);

      return {
        id: emailId,
        threadId: messageDetail.data.threadId,
        from,
        to,
        subject,
        snippet: messageDetail.data.snippet || '',
        body,
        date,
        hasAttachments: (messageDetail.data.payload.parts || []).some(part => part.filename && part.filename.length > 0),
        labels: messageDetail.data.labelIds || [],
        read: !(messageDetail.data.labelIds || []).includes('UNREAD')
      };
    } catch (error) {
      this.logger.error('[GMAIL] Failed to get email by ID:', error);
      throw error;
    }
  }

  async markEmailAsRead(userId: string, emailId: string): Promise<void> {
    try {
      const gmail = await this.getGmailClient(userId);
      
      await gmail.users.messages.modify({
        userId: 'me',
        id: emailId,
        requestBody: {
          removeLabelIds: ['UNREAD']
        }
      });

      this.logger.debug(`[GMAIL] Marked email ${emailId} as read`);
    } catch (error) {
      this.logger.error('[GMAIL] Failed to mark email as read:', error);
      throw error;
    }
  }

  private extractMessageBody(payload: any): string {
    if (!payload) return '';

    // Check if the payload has a body directly
    if (payload.body && payload.body.data) {
      return Buffer.from(payload.body.data, 'base64').toString('utf-8');
    }

    // Check if the payload has parts
    if (payload.parts) {
      for (const part of payload.parts) {
        if (part.mimeType === 'text/plain' && part.body && part.body.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf-8');
        }
        if (part.mimeType === 'text/html' && part.body && part.body.data) {
          // Convert HTML to plain text (basic implementation)
          const html = Buffer.from(part.body.data, 'base64').toString('utf-8');
          return html.replace(/<[^>]*>/g, ''); // Remove HTML tags
        }
        // Recursively check nested parts
        if (part.parts) {
          const nestedBody = this.extractMessageBody(part);
          if (nestedBody) return nestedBody;
        }
      }
    }

    return '';
  }
} 