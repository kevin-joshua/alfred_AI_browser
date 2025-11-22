import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AIService } from '../ai/ai.service';
import { GmailService } from '../core/gmail/gmail.service';
import { EmailRAGService } from '../core/email-rag/email-rag.service';
import { SupabaseService } from '../supabase/supabase.service';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private readonly aiService: AIService,
    private readonly gmailService: GmailService,
    private readonly emailRAGService: EmailRAGService,
    private readonly supabaseService: SupabaseService,
    private readonly configService: ConfigService,
  ) {}

  /** Send an email directly (for confirmations) */
  async sendDirectEmail(params: any, userId: string): Promise<string> {
    try {
      const { to, subject, content, actualContent, intelligentTitle, contextSummary, cumulativeSteps, stepContext, contextualContent, conversationHistory } = params;
      
      this.logger.debug('[EMAIL] sendDirectEmail called with params:', { 
        to, 
        subject, 
        contentLength: content?.length, 
        actualContentLength: actualContent?.length,
        hasContext: !!stepContext,
        hasContextualContent: !!contextualContent,
        hasConversationHistory: !!conversationHistory,
        cumulativeStepsCount: cumulativeSteps?.length || 0
      });
      
      // ENHANCED: Use AI to craft intelligent email content based on cumulative context
      let finalEmailContent: any;
      
      if (contextualContent) {
        // Contextual email - use conversation history
        this.logger.debug('[EMAIL] Using contextual content from conversation history');
        finalEmailContent = await this.craftContextualEmail({
          to,
          originalSubject: subject,
          originalContent: content,
          contextualContent,
          conversationHistory,
          userRequest: params.userRequest || 'Send email about previous conversation'
        });
      } else if (actualContent || cumulativeSteps?.length > 0) {
        // Multi-step workflow - craft intelligent email using cumulative context
        this.logger.debug('[EMAIL] Using multi-step workflow with actual content');
        finalEmailContent = await this.craftIntelligentEmail({
          to,
          originalSubject: subject,
          originalContent: content,
          cumulativeContext: cumulativeSteps || [],
          latestResult: actualContent,
          intelligentTitle,
          contextSummary,
          stepContext,
          userRequest: params.previousContext || params.userRequest,
          actualContent: actualContent,
          useContextFrom: params.useContextFrom,
          availableLinks: params.availableLinks,
          userId: userId
        });
      } else {
        // Simple email - use basic content
        this.logger.debug('[EMAIL] Using simple email composition');
        finalEmailContent = await this.craftSimpleEmail({
          to,
          subject: subject || 'Email from Alfred',
          content: content || 'Professional email content',
          userRequest: params.userRequest
        });
      }
      
      // Send the email
      await this.gmailService.sendEmail(finalEmailContent, userId);
      
      this.logger.debug('[EMAIL] Email sent successfully:', { 
        to: finalEmailContent.to,
        subject: finalEmailContent.subject
      });
      
      return JSON.stringify({
        type: 'email.send',
        intent: 'Email sent successfully',
        success: true,
        action: 'email_sent',
        data: {
          to: finalEmailContent.to,
          subject: finalEmailContent.subject,
          timestamp: new Date().toISOString()
        },
        message: `Email sent successfully to ${finalEmailContent.to}!`
      });
      
    } catch (error) {
      this.logger.error('[EMAIL] Failed to send email:', error);
      throw error;
    }
  }

  /** Draft a new email (for previews) - returns structured data */
  async draftEmail(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      this.logger.debug('[EMAIL] Creating email draft with parameters:', {
        to: parameters?.to,
        subject: parameters?.subject,
        hasActualContent: !!parameters?.actualContent,
        hasStepContext: !!parameters?.stepContext,
        hasContextualContent: !!parameters?.contextualContent
      });

      // CRITICAL FIX: Use the same intelligent email crafting logic as sendDirectEmail
      let finalEmailContent: any;
      
      if (parameters?.contextualContent) {
        // Contextual email - use conversation history
        this.logger.debug('[EMAIL] Using contextual content for draft');
        finalEmailContent = await this.craftContextualEmail({
          to: parameters.to,
          originalSubject: parameters.subject,
          originalContent: parameters.content,
          contextualContent: parameters.contextualContent,
          conversationHistory: parameters.conversationHistory,
          userRequest: parameters.userRequest || 'Send email about previous conversation'
        });
      } else if (parameters?.actualContent || parameters?.stepContext) {
        // Multi-step workflow - craft intelligent email using cumulative context
        this.logger.debug('[EMAIL] Using multi-step workflow for draft');
        
        // Use the same content selection logic as sendDirectEmail
        let contentToUse = parameters?.actualContent;
        if (parameters?.stepContext?.actualContent) {
          contentToUse = parameters.stepContext.actualContent;
        } else if (parameters?.stepContext?.email_extracted_content) {
          contentToUse = parameters.stepContext.email_extracted_content;
        }
        
        finalEmailContent = await this.craftIntelligentEmail({
          to: parameters?.to || 'recipient@example.com',
          originalSubject: parameters?.subject,
          originalContent: parameters?.content,
          cumulativeContext: parameters?.cumulativeContext || [],
          latestResult: contentToUse,
          actualContent: contentToUse,
          intelligentTitle: parameters?.intelligentTitle,
          contextSummary: parameters?.contextSummary,
          stepContext: parameters?.stepContext,
          userRequest: parameters?.userRequest,
          useContextFrom: parameters?.useContextFrom,
          availableLinks: parameters?.availableLinks
        });
      } else {
        // Simple email - use basic content
        this.logger.debug('[EMAIL] Using simple email composition for draft');
        finalEmailContent = await this.craftSimpleEmail({
          to: parameters?.to || 'recipient@example.com',
          subject: parameters?.subject || 'Email from Alfred',
          content: parameters?.content || 'Professional email content',
          userRequest: parameters?.userRequest
        });
      }
      
      this.logger.debug('[EMAIL] Generated email content for draft:', { 
        to: finalEmailContent.to, 
        subject: finalEmailContent.subject,
        bodyLength: finalEmailContent.body?.length 
      });
      
      // Return structured response with type and intent
      const emailData = {
        type: 'email.draft',
        intent: 'Creating email draft for review',
        success: true,
        action: 'email_drafted',
        data: {
          to: finalEmailContent.to,
          subject: finalEmailContent.subject,
          body: finalEmailContent.body
        },
        message: `Email draft created successfully for ${finalEmailContent.to}, master`
      };
      
      return JSON.stringify(emailData);
    } catch (error) {
      this.logger.error('[EMAIL] Failed to draft email:', error);
      return `I apologize, Master Baid, but I encountered an issue drafting the email: ${error.message}. Please try again.`;
    }
  }

  /** Reply to an email */
  async replyEmail(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const emailContent = await this.aiService.generateEmailDraft(prompt, context);
      const parsedEmail = this.parseEmailContent(emailContent);
      
      // Return structured response with type and intent
      const emailData = {
        type: 'email.reply',
        intent: 'Creating reply email draft',
        success: true,
        action: 'email_reply_drafted',
        data: {
          to: parsedEmail.to,
          subject: parsedEmail.subject.startsWith('Re:') ? parsedEmail.subject : `Re: ${parsedEmail.subject}`,
          body: parsedEmail.body
        },
        message: `Reply email draft created successfully for ${parsedEmail.to}, master`
      };
      
      return JSON.stringify(emailData);
    } catch (error) {
      this.logger.error('[EMAIL] Failed to reply to email:', error);
      return `I apologize, Master Baid, but I encountered an issue preparing the reply: ${error.message}. Please try again.`;
    }
  }

  /** Forward an email */
  async forwardEmail(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const emailContent = await this.aiService.generateEmailDraft(prompt, context);
      const parsedEmail = this.parseEmailContent(emailContent);
      
      // Return structured response with type and intent
      const emailData = {
        type: 'email.forward',
        intent: 'Creating forward email draft',
        success: true,
        action: 'email_forward_drafted',
        data: {
          to: parsedEmail.to,
          subject: parsedEmail.subject.startsWith('Fwd:') ? parsedEmail.subject : `Fwd: ${parsedEmail.subject}`,
          body: parsedEmail.body
        },
        message: `Forward email draft created successfully for ${parsedEmail.to}, master`
      };
      
      return JSON.stringify(emailData);
    } catch (error) {
      this.logger.error('[EMAIL] Failed to forward email:', error);
      return `I apologize, Master Baid, but I encountered an issue preparing the forward: ${error.message}. Please try again.`;
    }
  }

  /** Generate a general response for email-related queries */
  async generateResponse(prompt: string, context?: string): Promise<string> {
    // For email-related queries that don't fit specific actions, provide helpful guidance
    return `I can help you with email-related tasks such as:
    
- Drafting professional emails
- Sending emails to recipients
- Creating email templates
- Managing email communication

For your request: "${prompt}"

Could you please be more specific about what you'd like me to help you with? For example:
- "Draft an email to john@example.com about the meeting"
- "Send an email to the team about project updates"
- "Create an email template for client follow-ups"

How may I assist you with your email needs?`;
  }

  /** Summarize emails from user's inbox */
  async summarizeEmails(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      if (!userId) {
        throw new Error('User ID required for summarizing emails');
      }

      // Get recent emails
      const emails = await this.gmailService.getRecentEmails(userId, parameters?.maxResults || 10);
      
      if (emails.length === 0) {
        return "You have no recent emails to summarize, Master Baid.";
      }

      // Generate summary using AI
      const emailTexts = emails.map(email => 
        `From: ${email.from}\nSubject: ${email.subject}\nDate: ${email.date}\nSnippet: ${email.snippet}`
      ).join('\n\n---\n\n');

      const summary = await this.aiService.generateEmailSummary(emailTexts, context);
      
      return JSON.stringify({
        type: 'email.summarize',
        intent: `Summarizing ${emails.length} recent emails`,
        success: true,
        action: 'emails_summarized',
        data: {
          emailCount: emails.length,
          summary: summary,
          timeRange: parameters?.maxResults || 10
        },
        message: `Successfully summarized ${emails.length} recent emails, master`
      });
    } catch (error) {
      this.logger.error('[EMAIL] Failed to summarize emails:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        const env = this.configService.get<string>('ENV') || 'DEVELOPMENT';
        const authUrl = env === 'PRODUCTION' 
          ? 'https://alfred-v2-backend.herokuapp.com/auth/login'
          : 'http://localhost:8000/auth/login';
        return `I apologize, Master Baid, but it appears your Google authentication has expired. Please visit ${authUrl} to re-authenticate, then I'll be able to summarize your emails.`;
      }
      
      // Check for missing tokens
      if (error.message?.includes('No Google tokens found')) {
        const env = this.configService.get<string>('ENV') || 'DEVELOPMENT';
        const authUrl = env === 'PRODUCTION' 
          ? 'https://alfred-v2-backend.herokuapp.com/auth/login'
          : 'http://localhost:8000/auth/login';
        return `I apologize, Master Baid, but I don't have your Google credentials yet. Please visit ${authUrl} to authenticate with Google first.`;
      }
      
      return `I apologize, Master Baid, but I encountered an issue summarizing your emails: ${error.message}. Please try again or check your authentication.`;
    }
  }

  /** Query emails using advanced RAG system */
  async queryEmails(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      if (!userId) {
        throw new Error('User ID required for querying emails');
      }

      this.logger.debug('[EMAIL] Using advanced RAG system for email query:', {
        prompt: prompt.substring(0, 100),
        userId
      });

      // Use the advanced Email RAG system for intelligent email retrieval
      const ragResponse = await this.emailRAGService.queryEmails(prompt, userId, {
        maxResults: parameters?.maxResults || 10
      });

      if (!ragResponse.success) {
        throw new Error('RAG query failed');
      }

      const { results, metadata } = ragResponse;

      // Check if we found any results
      if (!results.directMatches || results.directMatches.length === 0) {
        return JSON.stringify({
          type: ragResponse.type,
          intent: ragResponse.intent,
          success: false,
          action: 'emails_queried',
          data: {
            query: prompt,
            results: ragResponse.results,
            metadata: ragResponse.metadata
          },
          message: `No emails found matching your query, master. Try different keywords or check if your emails are embedded in the system.`
        });
      }

      // Use the conversational summary as the main response
      let response = results.summary || `Found ${results.directMatches.length} emails but couldn't generate a summary.`;
      
      // Only add additional insights if they exist and are meaningful
      if (results.insights && results.insights.length > 0) {
        // Add insights naturally if they provide value
        const meaningfulInsights = results.insights.filter(insight => 
          insight && insight.length > 10 && !insight.includes('Email') && !insight.includes('communication')
        );
        
        if (meaningfulInsights.length > 0) {
          response += `\n\nSome additional insights: ${meaningfulInsights.join('. ')}.`;
        }
      }
      
      // Add action items only if they're specific and actionable
      if (results.actionItems && results.actionItems.length > 0) {
        const specificActions = results.actionItems.filter(action => 
          action && action.length > 15 && !action.toLowerCase().includes('follow up')
        );
        
        if (specificActions.length > 0) {
          response += `\n\nAction items to consider: ${specificActions.join('; ')}.`;
        }
      }

      // Return the conversational response directly
      return JSON.stringify({
        type: ragResponse.type,
        intent: ragResponse.intent,
        success: ragResponse.success,
        action: 'emails_queried',
        data: {
          query: prompt,
          results: {
            ...ragResponse.results,
            summary: response  // Use our processed conversational response
          },
          metadata: ragResponse.metadata
        },
        message: response  // Use the conversational response as the main message
      });

    } catch (error) {
      this.logger.error('[EMAIL] RAG query failed:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return `I apologize, but it appears your Google authentication has expired. Please visit the authentication page to re-authenticate, then I'll be able to query your emails.`;
      }
      
      // Check for missing tokens
      if (error.message?.includes('No Google tokens found')) {
        return `I apologize, but I don't have your Google credentials yet. Please authenticate with Google first to enable email querying.`;
      }

      // Check for embedding-related errors
      if (error.message?.includes('embeddings') || error.message?.includes('vector')) {
        return `I apologize, but it looks like your emails haven't been embedded in the system yet. Please run the embedding process first to enable advanced email search capabilities.

You can embed your emails by calling the email embedding endpoint.`;
      }
      
      return `I apologize, but I encountered an issue searching your emails: ${error.message}. Please try again or check your authentication.`;
    }
  }

  /** Extract search query from user prompt */
  private async extractSearchQuery(prompt: string): Promise<string> {
    try {
      const aiPrompt = `
You are an AI assistant helping to convert user queries into Gmail search queries. 
Convert this user request into a Gmail search query:

"${prompt}"

Gmail search operators you can use:
- from:email@example.com (sender)
- to:email@example.com (recipient)
- subject:"exact subject" (subject contains)
- has:attachment (has attachments)
- is:unread (unread emails)
- is:important (important emails)
- after:YYYY/MM/DD (after date)
- before:YYYY/MM/DD (before date)
- label:labelname (specific label)
- in:inbox, in:sent, in:drafts (specific folder)
- newer_than:7d (newer than 7 days)
- older_than:1m (older than 1 month)

Examples:
- "emails from John" → "from:john"
- "unread emails about project" → "is:unread project"
- "emails with attachments from last week" → "has:attachment newer_than:7d"
- "important emails from my boss" → "is:important from:boss"

Return only the Gmail search query, nothing else.
      `;

      const response = await this.aiService.generateText(aiPrompt);
      return response.trim();
    } catch (error) {
      this.logger.error('[EMAIL] Failed to extract search query:', error);
      // Fallback to basic search
      return prompt.toLowerCase().replace(/emails?|find|search|show|get/gi, '').trim();
    }
  }

  /** Format email body for better presentation */
  private formatEmailBody(body: string): string {
    // Convert markdown-style formatting to HTML for better email presentation
    let formatted = body
      // Convert headers to HTML
      .replace(/^# (.+)$/gm, '<h1>$1</h1>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      
      // Convert bold and italic
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      
      // Convert bullet points
      .replace(/^- (.+)$/gm, '• $1')
      .replace(/^• (.+)$/gm, '<li>$1</li>')
      
      // Convert numbered lists
      .replace(/^(\d+)\. (.+)$/gm, '<li>$2</li>')
      
      // Convert line breaks to proper HTML
      .replace(/\n\n/g, '</p><p>')
      .replace(/\n/g, '<br>');
    
    // Wrap in paragraphs if HTML tags are present
    if (formatted.includes('<h1>') || formatted.includes('<h2>') || formatted.includes('<li>') || formatted.includes('<strong>')) {
      // Wrap lists in ul/ol tags
      formatted = formatted.replace(/(<li>.*<\/li>)/g, '<ul>$1</ul>');
      formatted = formatted.replace(/<\/ul>\s*<ul>/g, ''); // Merge consecutive lists
      
      // Wrap content in proper HTML structure
      if (!formatted.startsWith('<')) {
        formatted = `<p>${formatted}</p>`;
      }
    }
    
    // Clean up extra tags
    formatted = formatted
      .replace(/<\/p><p>/g, '</p>\n<p>')
      .replace(/<br><\/p>/g, '</p>')
      .replace(/<p><br>/g, '<p>')
      .replace(/(<p><\/p>)/g, '');
    
    return formatted.trim();
  }

  private parseEmailContent(content: string): { to: string; subject: string; body: string } {
    try {
      // Try to parse as JSON first (most likely from AI service)
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.to && parsed.subject && parsed.body) {
          return {
            to: parsed.to,
            subject: parsed.subject,
            body: parsed.body
          };
        }
      }

      // Fallback to text parsing
      const lines = content.split('\n');
      const email: Partial<{ to: string; subject: string; body: string }> = {};
      let isBody = false;
      const bodyLines: string[] = [];

      for (const line of lines) {
        if (line.toLowerCase().startsWith('to:')) {
          email.to = line.substring(3).trim();
        } else if (line.toLowerCase().startsWith('subject:')) {
          email.subject = line.substring(8).trim();
        } else {
          if (line.trim() === '' && !isBody && email.to && email.subject) {
            isBody = true;
          } else if (isBody || (!email.to && !email.subject)) {
            bodyLines.push(line);
          }
        }
      }

      if (email.to && email.subject) {
        email.body = bodyLines.join('\n').trim();
        return email as { to: string; subject: string; body: string };
      }

      // If parsing fails, extract basic info
      throw new Error('Could not parse email content');
    } catch (error) {
      this.logger.error('[EMAIL] Failed to parse email content:', error);
      // Return a default structure
      return {
        to: 'recipient@example.com',
        subject: 'Email Subject',
        body: content || 'Email content'
      };
    }
  }

  async createDraft(userId: string, draftData: { to: string; subject: string; body: string; context?: string; threadId?: string }): Promise<{ id: string; message: any }> {
    try {
      const emailContent = {
        to: draftData.to,
        subject: draftData.subject,
        body: draftData.body
      };
      
      const draft = await this.gmailService.createDraft(emailContent, userId);
      
      return {
        id: draft.id,
        message: {
          to: draftData.to,
          subject: draftData.subject,
          body: draftData.body
        }
      };
    } catch (error) {
      this.logger.error('[EMAIL] Failed to create draft:', error);
      throw error;
    }
  }

  async sendEmail(userId: string, emailData: { to: string; subject: string; body: string }): Promise<{ id: string; threadId?: string }> {
    try {
      const emailContent = {
        to: emailData.to,
        subject: emailData.subject,
        body: emailData.body
      };
      
      await this.gmailService.sendEmail(emailContent, userId);
      
      return {
        id: 'sent-' + Date.now(),
        threadId: 'thread-' + Date.now()
      };
    } catch (error) {
      this.logger.error('[EMAIL] Failed to send email:', error);
      throw error;
    }
  }

  private async craftIntelligentEmail(params: {
    to: string;
    originalSubject?: string;
    originalContent?: string;
    cumulativeContext: any[];
    latestResult?: string;
    intelligentTitle?: string;
    contextSummary?: string;
    stepContext?: any;
    userRequest?: string;
    actualContent?: string;
    useContextFrom?: string;
    availableLinks?: any[];
    userId?: string;
  }): Promise<any> {
    try {
      this.logger.debug('[EMAIL] Crafting intelligent email with enhanced params:', {
        to: params.to,
        originalSubject: params.originalSubject,
        hasLatestResult: !!params.latestResult,
        latestResultLength: params.latestResult?.length,
        hasOriginalContent: !!params.originalContent,
        hasActualContent: !!params.actualContent,
        actualContentLength: params.actualContent?.length,
        userRequest: params.userRequest,
        useContextFrom: params.useContextFrom
      });

      // CRITICAL: Determine if this step should use context from previous steps
      const shouldUseContext = params.useContextFrom && params.actualContent;
      
      let contentToUse = '';
      let contentSource = '';
      let emailMode = 'independent'; // vs 'dependent'
      
      if (shouldUseContext) {
        // This email depends on content from a previous step
        contentToUse = params.actualContent;
        contentSource = 'actualContent (from step dependency)';
        emailMode = 'dependent';
      } else {
        // This email is independent - generate content based on user request
        emailMode = 'independent';
        contentSource = 'user request (independent)';
        // Don't use previous step content for independent emails
      }
      
      // CRITICAL: Extract available links from parameters
      const availableLinks = params.availableLinks || [];
      this.logger.debug('[EMAIL] Available links for email:', {
        linkCount: availableLinks.length,
        links: availableLinks.map(link => ({ title: link.title, url: link.url }))
      });
      
      this.logger.debug('[EMAIL] Email mode determined:', {
        emailMode,
        contentSource,
        shouldUseContext,
        contentLength: contentToUse.length
      });

      let craftingPrompt = '';
      
      if (emailMode === 'dependent') {
        // Email depends on content from previous step
        craftingPrompt = `
Generate a professional email in first-person as if the user is sending it directly, referencing content from a previous step.

USER'S PRIMARY REQUEST: ${params.userRequest || 'Send email with provided content'}
RECIPIENT: ${params.to}
SUBJECT: ${params.originalSubject || 'Professional Email'}

CONTENT FROM PREVIOUS STEP: ${contentToUse}

AVAILABLE LINKS TO INCLUDE:
${availableLinks.length > 0 ? availableLinks.map(link => `• ${link.title || link.action || 'Document'}: ${link.url}`).join('\n') : '• No links available'}

CRITICAL REQUIREMENTS:
1. **REFERENCE THE PREVIOUS STEP** - This email should reference or include the content from the previous step
2. **INCLUDE ALL AVAILABLE LINKS** - Include all provided links in the email body with proper descriptions
3. **PROPER GREETING** - Use "Dear [Recipient Name]" or "Dear Colleague" as appropriate
4. **CLEAN FORMATTING** - No markdown, no **bold**, no special formatting
5. **PROFESSIONAL TONE** - Clear, concise, business-appropriate
6. **PLAIN TEXT** - Just clean, readable text
7. **MEANINGFUL CONTENT** - Include substantial content, not generic text

Create a professional email that:
- References the content from the previous step
- Uses the provided content as the main email body
- Includes ALL available links with clear descriptions
- Is clean, readable plain text (no markdown)
- Has a clear subject line related to the content
- Is professional but not overly formal

Return JSON format:
{
  "to": "${params.to}",
  "subject": "Clear, professional subject line based on content",
  "body": "Professional email with greeting, the actual content provided above, ALL available links listed clearly with descriptions, and proper closing. Must include the real content and ALL links, not generic placeholder text. NO markdown formatting."
}
        `;
      } else {
        // Independent email - generate content based on user request
        craftingPrompt = `
Generate a professional email in first-person as if the user is sending it directly, based on the user's request.

USER'S PRIMARY REQUEST: ${params.userRequest || 'Send email'}
RECIPIENT: ${params.to}
SUBJECT: ${params.originalSubject || 'Professional Email'}

AVAILABLE LINKS TO INCLUDE:
${availableLinks.length > 0 ? availableLinks.map(link => `• ${link.title || link.action || 'Document'}: ${link.url}`).join('\n') : '• No links available'}

CRITICAL REQUIREMENTS:
1. **FOLLOW USER'S REQUEST** - Create email content based on what the user specifically asked for
2. **EXTRACT TOPIC FROM REQUEST** - If the user mentioned a specific topic (e.g., "about onions"), make the email about that topic
3. **INCLUDE ALL AVAILABLE LINKS** - Include all provided links in the email body with proper descriptions
4. **CLEAN FORMATTING** - No markdown, no **bold**, no special formatting
5. **PROFESSIONAL TONE** - Clear, concise, business-appropriate
6. **PLAIN TEXT** - Just clean, readable text
7. **MEANINGFUL CONTENT** - Include substantial content related to the requested topic

Create a professional email that:
- Directly addresses the topic mentioned in the user's request
- Generates relevant content about that topic
- Includes ALL available links with clear descriptions
- Is clean, readable plain text (no markdown)
- Has a clear subject line related to the requested topic
- Is professional but not overly formal
- Contains meaningful content about the requested topic

Return JSON format:
{
  "to": "${params.to}",
  "subject": "Clear, professional subject line based on requested topic",
  "body": "Professional email with greeting, meaningful content about the requested topic, ALL available links listed clearly with descriptions, and proper closing. Must include real content about the topic and ALL links, not generic placeholder text. NO markdown formatting."
}
        `;
      }

      this.logger.debug('[EMAIL] Sending enhanced prompt to AI service');
      const response = await this.aiService.generateText(craftingPrompt);
      this.logger.debug('[EMAIL] AI response received:', { responseLength: response?.length });
      
      try {
        const parsed = JSON.parse(response);
        this.logger.debug('[EMAIL] Successfully parsed AI response:', {
          to: parsed.to,
          subject: parsed.subject,
          bodyLength: parsed.body?.length,
          bodyPreview: parsed.body?.substring(0, 100) + '...'
        });
        
        // Clean any residual markdown from the response
        if (parsed.body) {
          parsed.body = this.cleanMarkdownFromText(parsed.body);
        }
        
        // Add proper signature with user info if available
        let userInfo = null;
        if (params.userId) {
          userInfo = await this.supabaseService.getUserById(params.userId);
        }
        if (!userInfo) {
          userInfo = await this.getUserInfoFromContext(params.cumulativeContext || []);
        }
        const signature = userInfo?.name ? `\n\nBest regards,\n${userInfo.name}` : `\n\nBest regards`;
        if (parsed.body && !parsed.body.includes('Best regards') && !parsed.body.includes('Sincerely')) {
          parsed.body = parsed.body + signature;
        }
        
        // Ensure we have meaningful content
        if (!parsed.body || parsed.body.trim().length < 10) {
          this.logger.warn('[EMAIL] AI generated insufficient content, creating enhanced fallback');
          parsed.body = this.createEnhancedEmailBody({
            ...params,
            contentToUse,
            contentSource
          });
        }
        
        return parsed;
      } catch (parseError) {
        this.logger.error('[EMAIL] Failed to parse AI response, using enhanced fallback:', parseError);
        // Enhanced fallback with actual content
        return {
          to: params.to,
          subject: this.cleanMarkdownFromText(params.originalSubject || 'Professional Email'),
          body: this.createEnhancedEmailBody({
            ...params,
            contentToUse,
            contentSource
          })
        };
      }

    } catch (error) {
      this.logger.error('[EMAIL] Error crafting email:', error);
      
      // Fallback to enhanced email with available content
      return {
        to: params.to,
        subject: params.originalSubject || 'Professional Email',
        body: this.createEnhancedEmailBody(params)
      };
    }
  }

  private async craftContextualEmail(params: {
    to: string;
    originalSubject?: string;
    originalContent?: string;
    contextualContent: string;
    conversationHistory?: any[];
    userRequest?: string;
  }): Promise<any> {
    try {
      this.logger.debug('[EMAIL] Crafting contextual email:', {
        to: params.to,
        hasContextualContent: !!params.contextualContent,
        hasConversationHistory: !!params.conversationHistory,
        userRequest: params.userRequest
      });

      const emailPrompt = `Draft a professional email based on the user's request and recent conversation context.

User Request: "${params.userRequest}"
Recipient: ${params.to}
Subject: ${params.originalSubject || 'Professional Email'}

Recent Conversation Context:
${params.contextualContent}

Create a professional email that:
1. References the conversation context appropriately
2. Provides a clear subject line
3. Has a professional greeting and closing
4. Includes the relevant information from the conversation

Return a JSON object with: to, subject, body`;

      const emailDraftJson = await this.aiService.generateEmailDraft(emailPrompt, '');
      
      try {
        const emailContent = JSON.parse(emailDraftJson);
        return {
          to: emailContent.to || params.to,
          subject: emailContent.subject || params.originalSubject || 'Professional Email',
          body: emailContent.body || emailContent.content || params.contextualContent
        };
      } catch (parseError) {
        this.logger.error('[EMAIL] JSON parsing failed for contextual email:', parseError);
        return {
          to: params.to,
          subject: params.originalSubject || 'Professional Email',
          body: `Dear Colleague,\n\nI hope this message finds you well.\n\nFollowing up on our recent conversation:\n\n${params.contextualContent}\n\nBest regards`
        };
      }
    } catch (error) {
      this.logger.error('[EMAIL] Error crafting contextual email:', error);
      throw error;
    }
  }

  private async craftSimpleEmail(params: {
    to: string;
    subject: string;
    content: string;
    userRequest?: string;
  }): Promise<any> {
    try {
      this.logger.debug('[EMAIL] Crafting simple email:', {
        to: params.to,
        subject: params.subject,
        contentLength: params.content?.length,
        userRequest: params.userRequest
      });

      const emailPrompt = `Draft a professional email:

Recipient: ${params.to}
Subject: ${params.subject}
Content: ${params.content}
User Request: ${params.userRequest || 'Send professional email'}

Create a professional email with proper greeting and closing.

Return a JSON object with: to, subject, body`;

      const emailDraftJson = await this.aiService.generateEmailDraft(emailPrompt, '');
      
      try {
        const emailContent = JSON.parse(emailDraftJson);
        return {
          to: emailContent.to || params.to,
          subject: emailContent.subject || params.subject,
          body: emailContent.body || emailContent.content || params.content
        };
      } catch (parseError) {
        this.logger.error('[EMAIL] JSON parsing failed for simple email:', parseError);
        return {
          to: params.to,
          subject: params.subject,
          body: `Dear Colleague,\n\nI hope this message finds you well.\n\n${params.content}\n\nBest regards`
        };
      }
    } catch (error) {
      this.logger.error('[EMAIL] Error crafting simple email:', error);
      throw error;
    }
  }

  /** Create enhanced email body with actual content */
  private createEnhancedEmailBody(params: any): string {
    const greeting = `Dear Recipient,\n\n`;
    
    let mainContent = '';
    
    // Determine if this is a dependent or independent email
    const isDependent = params.contentToUse || params.actualContent;
    
    if (isDependent) {
      // Dependent email - use content from previous step
      const contentToUse = params.contentToUse || params.actualContent;
      mainContent = `I wanted to share the following information with you:\n\n${this.cleanMarkdownFromText(contentToUse)}\n\n`;
      this.logger.debug('[EMAIL] Using content from previous step for dependent email');
    } else {
      // Independent email - generate content based on user request
      const userRequest = params.userRequest || '';
      
      // Extract topic from user request (e.g., "about onions")
      const aboutMatch = userRequest.match(/about\s+(\w+)/i);
      const topic = aboutMatch ? aboutMatch[1] : 'your request';
      
      if (aboutMatch) {
        mainContent = `I hope this email finds you well.\n\nI wanted to reach out to you regarding ${topic}. Here's some information about ${topic}:\n\n${this.generateTopicContent(topic)}\n\n`;
        this.logger.debug('[EMAIL] Generated independent content about topic:', { topic });
      } else {
        mainContent = `I hope this email finds you well. I'm reaching out to you as requested.\n\n`;
        this.logger.debug('[EMAIL] Using generic content for independent email');
      }
    }
    
    const closing = `Please let me know if you have any questions or need any additional information.\n\nBest regards`;
    
    const fullBody = greeting + mainContent + closing;
    
    this.logger.debug('[EMAIL] Created enhanced email body:', { 
      bodyLength: fullBody.length,
      isDependent,
      contentSource: params.contentSource || 'fallback'
    });
    
    return fullBody;
  }

  /** Generate content about a specific topic */
  private generateTopicContent(topic: string): string {
    const topicLower = topic.toLowerCase();
    
    // Add some basic content for common topics
    const topicContent: { [key: string]: string } = {
      'onions': 'Onions are a versatile vegetable that belong to the allium family. They are widely used in cooking across many cultures and provide numerous health benefits, including antioxidants and anti-inflammatory compounds.',
      'sharks': 'Sharks are fascinating marine predators that have existed for over 400 million years. They play a crucial role in maintaining ocean ecosystems and come in various species, from the massive whale shark to the smaller dogfish.',
      'coffee': 'Coffee is one of the world\'s most popular beverages, made from roasted coffee beans. It has a rich history and cultural significance, and provides caffeine which can enhance alertness and cognitive function.',
      'technology': 'Technology continues to rapidly evolve and transform how we live and work. From artificial intelligence to renewable energy, technological advances are shaping our future in unprecedented ways.',
      'business': 'Business success depends on understanding market needs, delivering value to customers, and adapting to changing conditions. Strong leadership and strategic planning are essential for sustainable growth.'
    };
    
    return topicContent[topicLower] || `${topic} is an interesting topic that deserves attention and discussion. I'd be happy to provide more specific information if you have particular aspects you'd like to explore.`;
  }

  private cleanMarkdownFromText(text: string): string {
    if (!text) return '';
    
    return text
      .replace(/\*\*([^*]+)\*\*/g, '$1')  // Remove **bold**
      .replace(/\*([^*]+)\*/g, '$1')      // Remove *italic*
      .replace(/#{1,6}\s*/g, '')          // Remove # headers
      .replace(/`([^`]+)`/g, '$1')        // Remove `code`
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Remove [links](url)
      .replace(/^\s*[-*+]\s+/gm, '• ')    // Convert markdown lists to bullets
      .replace(/^\s*\d+\.\s+/gm, '')      // Remove numbered lists
      .trim();
  }

  private async getUserInfoFromContext(cumulativeContext: any[]): Promise<any> {
    try {
      // Try to extract userId from context
      let userId = null;
      
      // First try: Look for userId in any context step
      if (cumulativeContext && cumulativeContext.length > 0) {
        for (const step of cumulativeContext) {
          if (step?.userId) {
            userId = step.userId;
            break;
          }
          // Also check parameters
          if (step?.parameters?.userId) {
            userId = step.parameters.userId;
            break;
          }
          // Check in stepContext
          if (step?.stepContext?.userId) {
            userId = step.stepContext.userId;
            break;
          }
        }
      }
      
      if (userId) {
        const userInfo = await this.supabaseService.getUserById(userId);
        this.logger.debug('[EMAIL] Retrieved user info:', {
          userId,
          hasUserInfo: !!userInfo,
          userName: userInfo?.name || 'Not found'
        });
        return userInfo;
      }
      
      this.logger.warn('[EMAIL] No userId found in cumulative context');
      return null;
    } catch (error) {
      this.logger.error('[EMAIL] Failed to get user info from context:', error);
      return null;
    }
  }
} 