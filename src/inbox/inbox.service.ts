import { Injectable, Logger } from '@nestjs/common';
import { CalendarAPIService } from '../core/calendar/calendar.service';
import { GmailService } from '../core/gmail/gmail.service';
import { EmailRAGService } from '../core/email-rag/email-rag.service';
import { AIService } from '../ai/ai.service';
import { SupabaseService } from '../supabase/supabase.service';

export interface CalendarEvent {
  id: string;
  title: string;
  summary: string;
  start: string;
  end: string;
  attendees: string[];
  location?: string;
  description?: string;
  status?: string;
  creator?: string;
}

export interface EmailData {
  id: string;
  threadId?: string;
  from: string;
  to: string;
  subject: string;
  snippet: string;
  body: string;
  timestamp: string;
  isUnread: boolean;
  hasAttachments: boolean;
  labels: string[];
}

export interface SuggestedResponse {
  id: string;
  type: 'quick' | 'detailed' | 'custom';
  title: string;
  content: string;
  tone: 'professional' | 'casual' | 'friendly';
  confidence: number;
  reasoning: string;
}

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly calendarService: CalendarAPIService,
    private readonly gmailService: GmailService,
    private readonly emailRAGService: EmailRAGService,
    private readonly aiService: AIService,
    private readonly supabaseService: SupabaseService,
  ) {}

  async getUpcomingCalendarEvents(userId: string, days: number = 7): Promise<CalendarEvent[]> {
    try {
      this.logger.debug(`[INBOX] Getting upcoming calendar events for ${days} days`);
      
      const startDate = new Date();
      const endDate = new Date();
      endDate.setDate(endDate.getDate() + days);

      const events = await this.calendarService.listEvents(userId, {
        timeMin: startDate.toISOString(),
        timeMax: endDate.toISOString(),
        maxResults: 25,
        singleEvents: true,
        orderBy: 'startTime'
      });

      return events.map(event => ({
        id: event.id || 'unknown',
        title: event.summary || 'Untitled Event',
        summary: event.summary || 'Untitled Event', 
        start: event.start?.dateTime || event.start?.date || new Date().toISOString(),
        end: event.end?.dateTime || event.end?.date || new Date().toISOString(),
        attendees: event.attendees?.map(a => a.email) || [],
        location: event.location,
        description: event.description,
        status: event.status,
        creator: event.creator?.email
      }));
    } catch (error) {
      this.logger.error(`[INBOX] Error getting calendar events:`, error);
      throw error;
    }
  }

  async getUnreadEmails(userId: string, maxResults: number = 50, page: number = 1, limit: number = 20): Promise<EmailData[]> {
    try {
      this.logger.debug(`[INBOX] Getting unread emails, maxResults: ${maxResults}, page: ${page}, limit: ${limit}`);
      
      const emails = await this.gmailService.getEmailsByQuery(userId, 'is:unread', maxResults);
      
      const mappedEmails = emails.map(email => ({
        id: email.id,
        threadId: email.threadId,
        from: email.from || 'Unknown Sender',
        to: email.to || 'me',
        subject: email.subject || 'No Subject',
        snippet: email.snippet || '',
        body: email.body || email.snippet || '',
        timestamp: email.date || new Date().toISOString(),
        isUnread: true,
        hasAttachments: email.hasAttachments || false,
        labels: email.labels || []
      }));

      // Apply pagination
      const startIndex = (page - 1) * limit;
      const endIndex = startIndex + limit;
      
      return mappedEmails.slice(startIndex, endIndex);
    } catch (error) {
      this.logger.error(`[INBOX] Error getting unread emails:`, error);
      throw error;
    }
  }

  async getEmailDetail(userId: string, emailId: string): Promise<EmailData> {
    try {
      this.logger.debug(`[INBOX] Getting email detail for ${emailId}`);
      
      const email = await this.gmailService.getEmailById(userId, emailId);
      
      return {
        id: email.id,
        threadId: email.threadId,
        from: email.from || 'Unknown Sender',
        to: email.to || 'me',
        subject: email.subject || 'No Subject',
        snippet: email.snippet || '',
        body: email.body || email.snippet || '',
        timestamp: email.date || new Date().toISOString(),
        isUnread: !email.read,
        hasAttachments: email.hasAttachments || false,
        labels: email.labels || []
      };
    } catch (error) {
      this.logger.error(`[INBOX] Error getting email detail:`, error);
      throw error;
    }
  }

  async generateResponseSuggestions(
    userId: string,
    emailContent: string,
    fromAddress: string,
    subject: string,
    userPrompt?: string
  ): Promise<SuggestedResponse[]> {
    try {
      this.logger.debug(`[INBOX] Generating response suggestions using RAG`);
      
      // Get user information for personalization
      const userInfo = await this.supabaseService.getUserById(userId);
      
      // Use RAG to analyze email history and generate contextual responses
      const ragQuery = `emails from ${fromAddress} about similar topics to: ${emailContent}`;
      const ragResponse = await this.emailRAGService.queryEmails(ragQuery, userId, { maxResults: 5 });
      const ragContext = ragResponse.success ? ragResponse.results : null;
      
      // Generate responses based on historical patterns and user prompt
      const responsePrompt = userPrompt 
        ? `
Based on my email history and communication patterns, craft a response to this email according to the user's specific request:

From: ${fromAddress}
Subject: ${subject}
Content: ${emailContent}

User Request: ${userPrompt}

User Context: ${userInfo ? `Name: ${userInfo.name}, Email: ${userInfo.email}` : 'Unknown user'}

Historical Context: ${ragContext ? JSON.stringify(ragContext) : 'No historical context available'}

Please provide 1 response that fulfills the user's request:
- type: 'custom'
- title: Brief description of the response
- content: The actual response text that fulfills the user's request
- tone: Match the tone requested or inferred from the user's prompt
- confidence: 0.0 to 1.0
- reasoning: Why this response was crafted this way

Return as JSON array with single response object.
        `
        : `
Based on my email history and communication patterns, suggest 3 different responses to this email:

From: ${fromAddress}
Subject: ${subject}
Content: ${emailContent}

User Context: ${userInfo ? `Name: ${userInfo.name}, Email: ${userInfo.email}` : 'Unknown user'}

Historical Context: ${ragContext ? JSON.stringify(ragContext) : 'No historical context available'}

Please provide 3 responses:
1. Quick acknowledgment (professional, brief)
2. Detailed response (comprehensive, professional)
3. Custom response (based on my historical communication style)

For each response, include:
- type: 'quick' | 'detailed' | 'custom'
- title: Brief description
- content: The actual response text
- tone: 'professional' | 'casual' | 'friendly'
- confidence: 0.0 to 1.0
- reasoning: Why this response was suggested

Return as JSON array of response objects.
        `;

      const aiResponse = await this.aiService.generateText(responsePrompt);
      
      try {
        const parsed = JSON.parse(aiResponse);
        if (Array.isArray(parsed)) {
          return parsed.map((response, index) => ({
            id: `suggestion-${index}`,
            type: response.type || ['quick', 'detailed', 'custom'][index],
            title: response.title || `Response ${index + 1}`,
            content: response.content || '',
            tone: response.tone || 'professional',
            confidence: response.confidence || 0.8,
            reasoning: response.reasoning || 'Generated based on context'
          }));
        }
      } catch (parseError) {
        this.logger.warn(`[INBOX] Failed to parse AI response, using fallback`);
      }
      
      // Fallback responses
      return this.generateFallbackResponses(emailContent, fromAddress, subject);
    } catch (error) {
      this.logger.error(`[INBOX] Error generating response suggestions:`, error);
      return this.generateFallbackResponses(emailContent, fromAddress, subject);
    }
  }

  private generateFallbackResponses(emailContent: string, fromAddress: string, subject: string): SuggestedResponse[] {
    const senderName = fromAddress.split('@')[0];
    
    return [
      {
        id: 'fallback-quick',
        type: 'quick',
        title: 'Quick Acknowledgment',
        content: `Thank you for your email. I'll review this and get back to you shortly.`,
        tone: 'professional',
        confidence: 0.9,
        reasoning: 'Standard professional acknowledgment'
      },
      {
        id: 'fallback-detailed',
        type: 'detailed',
        title: 'Detailed Response',
        content: `Hi ${senderName},\n\nThank you for reaching out regarding "${subject}". I appreciate you taking the time to share this information with me.\n\nI'll need to review the details carefully and will respond with a comprehensive answer within the next 24 hours.\n\nBest regards`,
        tone: 'professional',
        confidence: 0.8,
        reasoning: 'Professional detailed response template'
      },
      {
        id: 'fallback-custom',
        type: 'custom',
        title: 'Custom Response',
        content: `Hi ${senderName},\n\nThanks for the message. I'll take a look at this and get back to you with thoughts.\n\nBest`,
        tone: 'casual',
        confidence: 0.7,
        reasoning: 'Casual tone based on context'
      }
    ];
  }

  async sendEmailResponse(
    userId: string,
    to: string,
    subject: string,
    content: string,
    originalEmailId?: string
  ): Promise<any> {
    try {
      this.logger.debug(`[INBOX] Sending email response to ${to}`);
      
      // Format subject for reply
      const replySubject = subject.startsWith('Re:') ? subject : `Re: ${subject}`;
      
      // Send email using Gmail service
      const result = await this.gmailService.sendEmail({
        to,
        subject: replySubject,
        body: content
      }, userId);
      
      // If this is a reply, mark original as read
      if (originalEmailId) {
        try {
          await this.gmailService.markEmailAsRead(userId, originalEmailId);
        } catch (error) {
          this.logger.warn(`[INBOX] Failed to mark original email as read:`, error);
        }
      }
      
      return {
        messageId: result.id,
        threadId: result.threadId,
        to,
        subject: replySubject,
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      this.logger.error(`[INBOX] Error sending email response:`, error);
      throw error;
    }
  }
}