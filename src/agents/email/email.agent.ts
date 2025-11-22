import { Injectable } from '@nestjs/common';
import { BaseAgent } from '../base/base.agent';
import { AgentCapability, AgentTask, AgentResult } from '../types/agent.types';
import { GmailService } from '../../core/gmail/gmail.service';
import { AIService } from '../../ai/ai.service';
import { EmailService } from '../../automations/email.service';
import { EnhancedContextService } from '../../core/context/enhanced-context.service';
import { EmailRAGService } from '../../core/email-rag/email-rag.service';

@Injectable()
export class EmailAgent extends BaseAgent {
  constructor(
    private readonly gmailService: GmailService,
    private readonly aiService: AIService,
    private readonly emailService: EmailService,
    private readonly enhancedContextService: EnhancedContextService,
    private readonly emailRAGService: EmailRAGService,
  ) {
    super(
      'email-agent',
      'Email Agent',
      'Handles all email-related operations',
      [
        AgentCapability.EMAIL_SEND,
        AgentCapability.EMAIL_DRAFT,
        AgentCapability.EMAIL_READ,
        AgentCapability.EMAIL_SEARCH,
        AgentCapability.EMAIL_SUMMARIZE,
        AgentCapability.EMAIL_REPLY,
        AgentCapability.EMAIL_FORWARD,
      ]
    );
  }

  protected async performTask(task: AgentTask): Promise<AgentResult> {
    try {
      switch (task.type) {
        case AgentCapability.EMAIL_SEARCH:
          // Route email queries to RAG-enabled method for enhanced context
          if (task.input.query || task.input.person) {
            return await this.queryEmailsWithRAG(task);
          }
          return await this.searchEmails(task);
        
        case AgentCapability.EMAIL_SUMMARIZE:
          return await this.summarizeEmails(task);
        
        case AgentCapability.EMAIL_DRAFT:
          return await this.draftEmail(task);
        
        case AgentCapability.EMAIL_SEND:
          return await this.sendEmail(task);
        
        case AgentCapability.EMAIL_READ:
          return await this.readEmail(task);
        
        case AgentCapability.EMAIL_REPLY:
          return await this.replyToEmail(task);
        
        case AgentCapability.EMAIL_FORWARD:
          return await this.forwardEmail(task);
        
        default:
          return this.createErrorResult(task.id, `Unsupported email operation: ${task.type}`);
      }
    } catch (error) {
      this.logger.error(`Error in EmailAgent:`, error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  private async searchEmails(task: AgentTask): Promise<AgentResult> {
    const { query, maxResults = 10 } = task.input;
    const { userId } = task.context;

    this.logger.log(`Searching emails with query: ${query}`);
    const emails = await this.gmailService.searchMessages(userId, query, maxResults);
    
    return this.createSuccessResult(task.id, { emails, count: emails.length });
  }

  /**
   * Enhanced email query method using RAG and context storage
   */
  private async queryEmailsWithRAG(task: AgentTask): Promise<AgentResult> {
    const { query, person } = task.input;
    const { userId } = task.context;

    this.logger.log(`[EMAIL-AGENT] Querying emails with RAG: ${query}`);

    try {
      // Use EmailRAGService for intelligent email retrieval
      const ragResponse = await this.emailRAGService.queryEmails(query, userId);

      if (!ragResponse.success) {
        return this.createErrorResult(task.id, 'Failed to query emails');
      }

      // Store RAG response in enhanced context for later steps
      const contextId = await this.enhancedContextService.storeRAGResponse(
        task.context.stepId || task.id,
        task.context.workflowId,
        userId,
        ragResponse,
        query
      );

      this.logger.debug('[EMAIL-AGENT] Stored RAG response in context:', { contextId, emailCount: ragResponse.results.directMatches.length });

      return this.createSuccessResult(task.id, {
        emails: ragResponse.results.directMatches,
        count: ragResponse.results.directMatches.length,
        summary: ragResponse.results.summary,
        insights: ragResponse.results.insights,
        ragResponse,
        contextId
      });
    } catch (error) {
      this.logger.error('[EMAIL-AGENT] Error in RAG query:', error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  private async summarizeEmails(task: AgentTask): Promise<AgentResult> {
    let { emails, topic, useSearchResults, fromStep } = task.input;
    const { userId, sharedState, availableContext } = task.context;

    this.logger.debug('[EMAIL-AGENT] Summarizing emails with enhanced context:', {
      hasEmails: !!emails,
      useSearchResults,
      fromStep,
      hasSharedState: !!sharedState,
      hasAvailableContext: !!availableContext,
      emailDataCount: availableContext?.emailData?.length || 0
    });

    // ENHANCED: Try to get emails from enhanced context first
    if (!emails || emails.length === 0) {
      if (availableContext?.emailData?.length > 0) {
        // Use rich email data from enhanced context
        const emailData = availableContext.emailData[0]; // Most recent
        emails = emailData.emails;
        topic = topic || emailData.query;
        
        this.logger.debug('[EMAIL-AGENT] Using emails from enhanced context:', {
          emailCount: emails.length,
          topic
        });
      } else if (useSearchResults && fromStep && sharedState) {
        // Fallback to legacy shared state
        const searchResults = sharedState[`${fromStep}_output`];
        if (searchResults && searchResults.emails) {
          emails = searchResults.emails;
        }
      }
    }

    if (!emails || emails.length === 0) {
      return this.createErrorResult(task.id, 'No emails available to summarize. Ensure email search was performed first.');
    }

    try {
      // Enhanced email processing with context awareness
      let emailTexts: string;
      
      if (emails[0]?.content || emails[0]?.metadata) {
        // Emails from RAG already have processed content
        emailTexts = emails.map((email: any) => {
          const subject = email.metadata?.subject || 'No Subject';
          const from = email.metadata?.from || 'Unknown';
          const date = email.metadata?.date || 'Unknown Date';
          const content = email.content || email.snippet || '';
          
          return `From: ${from}\nDate: ${date}\nSubject: ${subject}\n\n${content}`;
        }).join('\n\n---\n\n');
      } else {
        // Legacy format - fetch full content
        const fullEmails = await Promise.all(
          emails.map(async (email: any) => {
            if (typeof email === 'string') {
              return await this.gmailService.getMessage(userId, email);
            }
            return email;
          })
        );

        emailTexts = fullEmails.map((email: any) => {
          const headers = email.payload?.headers || [];
          const from = headers.find((h: any) => h.name === 'From')?.value || 'Unknown';
          const subject = headers.find((h: any) => h.name === 'Subject')?.value || 'No Subject';
          const body = this.extractEmailBody(email);
          
          return `From: ${from}\nSubject: ${subject}\n\n${body}`;
        }).join('\n\n---\n\n');
      }

      // Enhanced prompt with context awareness
      let prompt = `Provide a comprehensive summary of these emails`;
      if (topic) {
        prompt += ` related to ${topic}`;
      }
      prompt += `:\n\n${emailTexts}`;

      // Add existing insights if available
      if (availableContext?.emailData?.length > 0 && availableContext.emailData[0].insights?.length > 0) {
        prompt += `\n\nExisting insights from search:\n${availableContext.emailData[0].insights.join('\n')}`;
      }

      prompt += `\n\nPlease provide:
1. A detailed summary of the key points discussed
2. Important decisions or action items mentioned
3. Communication patterns and relationships
4. Any urgent or time-sensitive items
5. Overall context and themes`;

      const summary = await this.aiService.generateText(prompt);

      // Store the summarization result in enhanced context
      const result = { 
        summary, 
        emailCount: emails.length,
        emails: emails.slice(0, 5), // Store sample emails for reference
        topic: topic || 'Email Summary',
        insights: availableContext?.emailData?.[0]?.insights || [],
        processedWithEnhancedContext: !!availableContext?.emailData?.length
      };

      await this.enhancedContextService.storeAgentResult(
        task.context.stepId || task.id,
        task.context.workflowId,
        userId,
        'EmailAgent',
        result,
        availableContext?.emailData?.map(ed => ed.contextId) || []
      );

      return this.createSuccessResult(task.id, result);
    } catch (error) {
      this.logger.error('[EMAIL-AGENT] Error summarizing emails:', error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  private async draftEmail(task: AgentTask): Promise<AgentResult> {
    const { to, subject, body, context: emailContext } = task.input;
    const { userId } = task.context;

    // Validate email address
    if (!to || to.trim() === '') {
      return this.createErrorResult(task.id, 'No recipient email address provided. Please specify a valid email address.');
    }

    const emailRegex = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}$/;
    if (!emailRegex.test(to)) {
      return this.createErrorResult(task.id, `Invalid email address format: ${to}. Please provide a valid email address.`);
    }

    this.logger.debug(`[EMAIL-AGENT] Creating draft email to: ${to}, subject: ${subject}`);

    const draft = await this.emailService.createDraft(userId, {
      to,
      subject,
      body,
      context: emailContext,
    });

    const preview = {
      to,
      subject,
      body: draft.message.body,
      draftId: draft.id,
    };

    return this.createSuccessResult(
      task.id,
      { draft, preview },
      undefined,
      {
        message: 'Email draft created. Would you like to send it?',
        preview,
        action: 'send_draft',
      }
    );
  }

  private async sendEmail(task: AgentTask): Promise<AgentResult> {
    const { to, subject, body, draftId } = task.input;
    const { userId } = task.context;

    // Validate email address
    if (!to || to.trim() === '') {
      return this.createErrorResult(task.id, 'No recipient email address provided. Please specify a valid email address.');
    }

    const emailRegex = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}$/;
    if (!emailRegex.test(to)) {
      return this.createErrorResult(task.id, `Invalid email address format: ${to}. Please provide a valid email address.`);
    }

    this.logger.debug(`[EMAIL-AGENT] Sending email to: ${to}, subject: ${subject}`);

    let result;
    if (draftId) {
      // Send existing draft
      result = await this.gmailService.sendDraft(userId, draftId);
    } else {
      // Create and send new email
      result = await this.emailService.sendEmail(userId, {
        to,
        subject,
        body,
      });
    }

    return this.createSuccessResult(task.id, { 
      messageId: result.id,
      threadId: result.threadId,
      status: 'sent' 
    });
  }

  private async readEmail(task: AgentTask): Promise<AgentResult> {
    const { messageId } = task.input;
    const { userId } = task.context;

    const email = await this.gmailService.getMessage(userId, messageId);
    const headers = email.payload?.headers || [];
    
    const emailData = {
      id: email.id,
      threadId: email.threadId,
      from: headers.find((h: any) => h.name === 'From')?.value,
      to: headers.find((h: any) => h.name === 'To')?.value,
      subject: headers.find((h: any) => h.name === 'Subject')?.value,
      date: headers.find((h: any) => h.name === 'Date')?.value,
      body: this.extractEmailBody(email),
    };

    return this.createSuccessResult(task.id, emailData);
  }

  private async replyToEmail(task: AgentTask): Promise<AgentResult> {
    const { messageId, body } = task.input;
    const { userId } = task.context;

    // Get original email
    const originalEmail = await this.gmailService.getMessage(userId, messageId);
    const headers = originalEmail.payload?.headers || [];
    const from = headers.find((h: any) => h.name === 'From')?.value;
    const subject = headers.find((h: any) => h.name === 'Subject')?.value;
    
    // Create reply
    const replySubject = subject?.startsWith('Re:') ? subject : `Re: ${subject}`;
    const reply = await this.emailService.createDraft(userId, {
      to: from,
      subject: replySubject,
      body,
      threadId: originalEmail.threadId,
    });

    const preview = {
      to: from,
      subject: replySubject,
      body: reply.message.body,
      draftId: reply.id,
      threadId: originalEmail.threadId,
    };

    return this.createSuccessResult(
      task.id,
      { draft: reply, preview },
      undefined,
      {
        message: 'Reply draft created. Would you like to send it?',
        preview,
        action: 'send_reply',
      }
    );
  }

  private async forwardEmail(task: AgentTask): Promise<AgentResult> {
    const { messageId, to, additionalMessage } = task.input;
    const { userId } = task.context;

    // Get original email
    const originalEmail = await this.gmailService.getMessage(userId, messageId);
    const headers = originalEmail.payload?.headers || [];
    const subject = headers.find((h: any) => h.name === 'Subject')?.value;
    const originalBody = this.extractEmailBody(originalEmail);
    
    // Create forward
    const forwardSubject = subject?.startsWith('Fwd:') ? subject : `Fwd: ${subject}`;
    const forwardBody = `${additionalMessage || ''}\n\n---------- Forwarded message ---------\n${originalBody}`;
    
    const forward = await this.emailService.createDraft(userId, {
      to,
      subject: forwardSubject,
      body: forwardBody,
    });

    const preview = {
      to,
      subject: forwardSubject,
      body: forward.message.body,
      draftId: forward.id,
    };

    return this.createSuccessResult(
      task.id,
      { draft: forward, preview },
      undefined,
      {
        message: 'Forward draft created. Would you like to send it?',
        preview,
        action: 'send_forward',
      }
    );
  }

  private extractEmailBody(email: any): string {
    const parts = email.payload?.parts || [email.payload];
    
    for (const part of parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return Buffer.from(part.body.data, 'base64').toString('utf-8');
      }
    }
    
    // Fallback to HTML if no plain text
    for (const part of parts) {
      if (part.mimeType === 'text/html' && part.body?.data) {
        const html = Buffer.from(part.body.data, 'base64').toString('utf-8');
        // Simple HTML to text conversion
        return html.replace(/<[^>]*>/g, '').trim();
      }
    }
    
    return 'No body content found';
  }
}