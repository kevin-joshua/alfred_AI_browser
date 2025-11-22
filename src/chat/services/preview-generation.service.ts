import { Injectable, Logger } from '@nestjs/common';
import { AutomationRegistry } from '../../automations/registry';
import { AIService } from '../../ai/ai.service';
import { DateTime } from 'luxon';

export interface PreviewData {
  type: string;
  action: string;
  details: any;
  previewData?: any;
  fullEmailData?: any;
  fullDocumentData?: any;
  fullCalendarData?: any;
  confirmMessage: string;
  summary?: string;
  error?: string;
}

@Injectable()
export class PreviewGenerationService {
  private readonly logger = new Logger(PreviewGenerationService.name);

  constructor(
    private readonly automationRegistry: AutomationRegistry,
    private readonly aiService: AIService,
  ) {}

  /**
   * Create preview for a specific step action
   */
  async createPreviewForStep(step: any, message: string, userId: string): Promise<PreviewData> {
    const { action, parameters } = step;
    
    switch (action) {
      case 'email.send':
        return await this.createEmailPreview(message, parameters, userId);
      case 'docs.create':
        return await this.createDocPreview(message, parameters);
      case 'sheets.create':
        return await this.createSheetPreview(message, parameters);
      case 'slides.create':
        return await this.createSlidesPreview(message, parameters);
      case 'calendar.create':
        return await this.createCalendarPreview(message, parameters);
      default:
        return this.createGenericActionPreview(action, parameters);
    }
  }

  /**
   * Create email preview with structured data
   */
  private async createEmailPreview(message: string, parameters: any, userId: string): Promise<PreviewData> {
    try {
      this.logger.debug('[PREVIEW] Creating email preview:', {
        to: parameters.to,
        subject: parameters.subject,
        hasActualContent: !!parameters.actualContent
      });

      // Build email prompt based on parameters
      let emailPrompt: string;
      let contentToUse: string = '';
      
      if (parameters.useContextFrom && parameters.actualContent) {
        contentToUse = parameters.actualContent;
      } else if (parameters.content) {
        contentToUse = parameters.content;
      }

      if (parameters.userRequest) {
        emailPrompt = `${parameters.userRequest}
        
Recipient: ${parameters.to}
Subject: ${parameters.subject}
${contentToUse ? `Content to include: ${contentToUse}` : ''}

Create a professional email that directly fulfills the user's request.`;
      } else {
        emailPrompt = `Draft an email to ${parameters.to} with subject "${parameters.subject || 'Email from Alfred'}"
        
${contentToUse ? `Content to include: ${contentToUse}` : `Content: ${parameters.content || 'Professional email content'}`}`;
      }

      // Generate email content using AI
      const emailContent = await this.automationRegistry.getEmailService().draftEmail(emailPrompt, parameters);
      
      // Parse the JSON response
      let parsedEmail;
      try {
        parsedEmail = JSON.parse(emailContent);
        
        // Extract from the new format if needed
        if (parsedEmail.data) {
          parsedEmail = parsedEmail.data;
        }
      } catch (parseError) {
        this.logger.warn('[PREVIEW] Failed to parse email JSON, generating fresh content');
        parsedEmail = await this.generateFreshEmailContent(parameters, emailPrompt);
      }
      
      // Ensure we have the correct recipient
      const finalTo = parameters.to || parsedEmail.to || 'Not specified';
      const finalSubject = parameters.subject || parsedEmail.subject || 'Not specified';
      const finalBody = parsedEmail.body || contentToUse || 'Email content will be generated';
      
      // Extract CC and BCC from parsed email or parameters
      const finalCc = parameters.cc || parsedEmail.cc || null;
      const finalBcc = parameters.bcc || parsedEmail.bcc || null;
      
      // Return structured JSON for frontend consumption
      const emailPreviewData: any = {
        to: finalTo,
        subject: finalSubject,
        body: finalBody
      };
      
      // Only include CC/BCC in preview if they exist
      if (finalCc) emailPreviewData.cc = finalCc;
      if (finalBcc) emailPreviewData.bcc = finalBcc;
      
      const contextNote = contentToUse ? " (Using content from previous step)" : "";
      
      return {
        type: 'email',
        action: 'Send Email',
        details: emailPreviewData,
        previewData: emailPreviewData,
        fullEmailData: emailPreviewData,
        confirmMessage: `Send email to ${finalTo}${contextNote}?`,
        summary: `Email to ${finalTo} with subject "${finalSubject}"`
      };

    } catch (error) {
      this.logger.error('[PREVIEW] Failed to create email preview:', error);
      return {
        type: 'email',
        action: 'Send Email',
        details: {
          to: parameters.to || 'Not specified',
          subject: parameters.subject || 'Email from Alfred',
          body: 'Email content will be generated'
        },
        confirmMessage: `Send email to ${parameters.to || 'recipient'}?`,
        error: error.message
      };
    }
  }

  /**
   * Create document preview with real AI-generated content
   */
  private async createDocPreview(message: string, parameters: any): Promise<PreviewData> {
    try {
      this.logger.debug('[PREVIEW] Creating document preview with REAL content generation:', {
        title: parameters.title,
        topic: parameters.topic,
        hasActualContent: !!parameters.actualContent
      });

      const title = parameters.title || parameters.topic || 'Professional Document';
      const topic = parameters.topic || parameters.content || message || 'your request';
      
      // Generate real preview content that will be reused for actual document creation
      let previewContent = '';
      
      if (parameters.actualContent && parameters.actualContent.trim().length > 50) {
        previewContent = parameters.actualContent;
        this.logger.debug('[PREVIEW] Using actualContent for preview');
      } else {
        // Generate real content for preview
        this.logger.debug('[PREVIEW] Generating real preview content with AI');
        
        const previewPrompt = `Create a comprehensive document about: ${title}

Topic: ${topic}

Generate a well-structured document with:
- Clear markdown headings (# ## ###)
- Professional business content 
- Multiple detailed sections
- Actionable information
- 4-5 substantial sections with real content

Write the complete document content now:`;

        previewContent = await this.aiService.generateText(previewPrompt);
        
        // Ensure proper title formatting
        if (!previewContent.startsWith('#')) {
          previewContent = `# ${title}\n\n${previewContent}`;
        }
      }

      // Return preview with real content
      const documentPreviewData = {
        title: title,
        content: previewContent,
        contentLength: previewContent.length,
        hasGeneratedContent: true,
        contentType: 'document',
        actualContent: previewContent,
        sections: this.countDocumentSections(previewContent)
      };

      return {
        type: 'document',
        action: 'Create Google Document',
        details: documentPreviewData,
        previewData: documentPreviewData,
        fullDocumentData: documentPreviewData,
        confirmMessage: `Create document "${title}"?`,
        summary: `Create document "${title}" with ${documentPreviewData.sections} sections`
      };

    } catch (error) {
      this.logger.error('[PREVIEW] Failed to create document preview:', error);
      return {
        type: 'document',
        action: 'Create Google Document',
        details: {
          title: parameters.title || 'Professional Document',
          content: 'Document content will be generated based on your request.',
          contentLength: 0,
          hasGeneratedContent: false,
          contentType: 'document'
        },
        confirmMessage: `Create document "${parameters.title || 'Professional Document'}"?`,
        error: error.message
      };
    }
  }

  /**
   * Create spreadsheet preview
   */
  private async createSheetPreview(message: string, parameters: any): Promise<PreviewData> {
    return {
      type: 'spreadsheet',
      action: 'Create Google Spreadsheet',
      details: {
        title: parameters.title || 'New Spreadsheet',
        type: parameters.type || 'general',
        description: 'Spreadsheet will be created with appropriate headers and structure'
      },
      confirmMessage: `Create spreadsheet "${parameters.title || 'New Spreadsheet'}"?`
    };
  }

  /**
   * Create slides preview
   */
  private async createSlidesPreview(message: string, parameters: any): Promise<PreviewData> {
    return {
      type: 'presentation',
      action: 'Create Google Slides',
      details: {
        title: parameters.title || 'New Presentation',
        topic: parameters.topic || 'general',
        slideCount: parameters.slideCount || 'Multiple slides'
      },
      confirmMessage: `Create presentation "${parameters.title || 'New Presentation'}"?`
    };
  }
  private async generateResolveDate(userDate: string): Promise<string> {
    const current = DateTime.now().setZone('Asia/Kolkata');
    if (!userDate) return current.toISODate();

    // Always use AI to resolve the date
    const prompt = `Given today's date is ${current.toISODate()} (IST), resolve "${userDate}" into an exact date in YYYY-MM-DD format. Only return the date.`;
    const aiResult = await this.aiService.generateText(prompt);

    // Try to extract a valid date from the AI's response
    const match = aiResult.match(/\d{4}-\d{2}-\d{2}/);
    if (match) {
      return match[0];
    }

    // Fallback: return current date if nothing else matched
    return current.toISODate();
  }
  /**
   * Create structured calendar preview with enhanced details and Google Meet integration
   */
  private async createCalendarPreview(message: string, parameters: any): Promise<PreviewData> {
    try {
      this.logger.debug('[PREVIEW] Creating enhanced calendar preview:', {
        title: parameters.title,
        date: parameters.date,
        time: parameters.time,
        duration: parameters.duration,
        attendees: parameters.attendees,
        // includesMeet: parameters.includeMeet || message.toLowerCase().includes('meet')
        includeMeet: true
      });

      // Enhanced calendar prompt with more context
      this.logger.log('[PREVIEW] Parameters:', parameters.date);
      const calendarPrompt = `Create a comprehensive calendar event: ${message}
      
Context: ${parameters.userRequest || message}
Event Details:
- Title: ${parameters.title || 'Not specified'}
- Date: ${await this.generateResolveDate(parameters.date) || 'Not specified'}
- Time: ${parameters.time || 'Not specified'}
- Duration: ${parameters.duration || 'Not specified'}
- Attendees: ${parameters.attendees || 'Not specified'}
- Location: ${parameters.location || 'Not specified'}
- Include Google Meet: ${parameters.includeMeet || message.toLowerCase().includes('meet') ? 'Yes' : 'No'}

Generate a professional calendar event with all details.`;

      const calendarContent = await this.aiService.generateCalendarEvent(calendarPrompt);
      
      // Enhanced parsing with better fallbacks
      let parsedEvent;
      try {
        parsedEvent = this.parseCalendarResponse(calendarContent);
      } catch (parseError) {
        this.logger.warn('[PREVIEW] Failed to parse calendar response, using enhanced fallback');
        parsedEvent = this.createEnhancedCalendarFallback(parameters, message);
      }

      // Determine if Google Meet should be included
      // const shouldIncludeMeet = parameters.includeMeet || 
      //                          message.toLowerCase().includes('meet') || 
      //                          message.toLowerCase().includes('video') ||
      //                          message.toLowerCase().includes('virtual') ||
      //                          message.toLowerCase().includes('online') ||
      //                          (parsedEvent.attendees && parsedEvent.attendees.length > 1);

      const shouldIncludeMeet = true; // Default to true for enhanced user experience
      
      // Create comprehensive calendar data with enhanced details
      const calendarPreviewData = {
        title: parsedEvent.title || parameters.title || 'New Meeting',
        start: parsedEvent.start || this.generateDefaultStart(parameters),
        end: parsedEvent.end || this.generateDefaultEnd(parameters),
        description: await this.generateEnhancedDescription(parsedEvent, parameters, message),
        location: parsedEvent.location || parameters.location || (shouldIncludeMeet ? 'Google Meet (link will be generated)' : 'To be determined'),
        attendees: this.parseAttendees(parsedEvent.attendees || parameters.attendees || []),
        reminders: this.generateSmartReminders(parsedEvent, parameters),
        eventType: 'calendar',
        duration: this.calculateDuration(parsedEvent.start || this.generateDefaultStart(parameters), 
                                        parsedEvent.end || this.generateDefaultEnd(parameters)),
        timezone: parameters.timezone || 'UTC',
        priority: this.determinePriority(message, parameters),
        meetingType: this.determineMeetingType(message, parameters),
        // Google Meet integration
        includeMeet: shouldIncludeMeet,
        meetLink: shouldIncludeMeet ? 'Google Meet link will be generated upon creation' : null,
        conferenceType: shouldIncludeMeet ? 'Google Meet' : null,
        // Enhanced metadata
        createdBy: 'Alfred AI Assistant',
        createdAt: new Date().toISOString(),
        estimatedDuration: this.estimateDurationFromContext(message, parameters),
        suggestedAgenda: this.generateSuggestedAgenda(message, parameters),
        preparationItems: this.generatePreparationItems(message, parameters)
      };

      // Enhanced confirmation message
      const confirmMessage = this.generateEnhancedConfirmMessage(calendarPreviewData);

      return {
        type: 'calendar',
        action: shouldIncludeMeet ? 'Create Calendar Event with Google Meet' : 'Create Calendar Event',
        details: calendarPreviewData,
        previewData: calendarPreviewData,
        fullCalendarData: calendarPreviewData,
        confirmMessage: confirmMessage,
        summary: `Create "${calendarPreviewData.title}" on ${this.formatDateForPreview(calendarPreviewData.start)}${shouldIncludeMeet ? ' (with Google Meet)' : ''}`
      };

    } catch (error) {
      this.logger.error('[PREVIEW] Failed to create enhanced calendar preview:', error);
      return this.createCalendarErrorFallback(parameters, message, error);
    }
  }

  /**
   * Generate enhanced description with context and agenda
   */
  private async generateEnhancedDescription(parsedEvent: any, parameters: any, message: string): Promise<string> {
    const baseDescription = parsedEvent.description || parameters.description || `Meeting: ${parsedEvent.title || parameters.title}`;
    
    // Add context from user message
    const contextNote = message.length > 50 ? `\n\nContext: ${message}` : '';
    
    // Add agenda if suggested
    const agenda = await this.generateSuggestedAgenda(message, parameters);
    const agendaNote = agenda.length > 0 ? `\n\nSuggested Agenda:\n${agenda.map(item => `• ${item}`).join('\n')}` : '';
    
    // Add preparation items
    const prep = await this.generatePreparationItems(message, parameters);
    const prepNote = prep.length > 0 ? `\n\nPreparation:\n${prep.map(item => `• ${item}`).join('\n')}` : '';
    
    return `${baseDescription}${contextNote}${agendaNote}${prepNote}`;
  }

  /**
   * Parse attendees with validation and formatting
   */
  private parseAttendees(attendees: any): Array<{email: string, name?: string, status?: string}> {
    if (!attendees) return [];
    
    if (typeof attendees === 'string') {
      return attendees.split(',').map(email => ({
        email: email.trim(),
        status: 'pending'
      })).filter(attendee => attendee.email.includes('@'));
    }
    
    if (Array.isArray(attendees)) {
      return attendees.map(attendee => {
        if (typeof attendee === 'string') {
          return { email: attendee.trim(), status: 'pending' };
        }
        return {
          email: attendee.email || attendee,
          name: attendee.name,
          status: attendee.status || 'pending'
        };
      }).filter(attendee => attendee.email && attendee.email.includes('@'));
    }
    
    return [];
  }

  /**
   * Generate smart reminders based on event type and importance
   */
  private generateSmartReminders(parsedEvent: any, parameters: any): Array<{method: string, minutes: number}> {
    const priority = this.determinePriority(parameters.userRequest || '', parameters);
    const attendeeCount = this.parseAttendees(parsedEvent.attendees || parameters.attendees || []).length;
    
    // High priority or large meetings get more reminders
    if (priority === 'high' || attendeeCount > 5) {
      return [
        { method: 'email', minutes: 1440 }, // 1 day before
        { method: 'popup', minutes: 60 },   // 1 hour before
        { method: 'popup', minutes: 15 }    // 15 minutes before
      ];
    }
    
    // Medium priority meetings
    if (priority === 'medium' || attendeeCount > 2) {
      return [
        { method: 'email', minutes: 60 },   // 1 hour before
        { method: 'popup', minutes: 15 }    // 15 minutes before
      ];
    }
    
    // Default reminders
    return [
      { method: 'popup', minutes: 15 }      // 15 minutes before
    ];
  }

  /**
   * Determine meeting priority from context
   */
  private determinePriority(message: string, parameters: any): 'low' | 'medium' | 'high' {
    const highPriorityKeywords = ['urgent', 'critical', 'important', 'emergency', 'asap', 'board', 'executive', 'ceo', 'president'];
    const mediumPriorityKeywords = ['meeting', 'review', 'discussion', 'presentation', 'demo', 'interview'];
    
    const lowerMessage = message.toLowerCase();
    
    if (highPriorityKeywords.some(keyword => lowerMessage.includes(keyword))) {
      return 'high';
    }
    
    if (mediumPriorityKeywords.some(keyword => lowerMessage.includes(keyword))) {
      return 'medium';
    }
    
    return 'low';
  }

  /**
   * Determine meeting type from context
   */
  private determineMeetingType(message: string, parameters: any): string {
    const lowerMessage = message.toLowerCase();
    
    if (lowerMessage.includes('standup') || lowerMessage.includes('daily')) return 'Daily Standup';
    if (lowerMessage.includes('1:1') || lowerMessage.includes('one on one')) return 'One-on-One';
    if (lowerMessage.includes('interview')) return 'Interview';
    if (lowerMessage.includes('demo') || lowerMessage.includes('presentation')) return 'Presentation/Demo';
    if (lowerMessage.includes('review')) return 'Review Meeting';
    if (lowerMessage.includes('planning')) return 'Planning Session';
    if (lowerMessage.includes('retrospective') || lowerMessage.includes('retro')) return 'Retrospective';
    if (lowerMessage.includes('training')) return 'Training Session';
    if (lowerMessage.includes('workshop')) return 'Workshop';
    
    return 'General Meeting';
  }

  /**
   * Calculate duration between start and end times
   */
  private calculateDuration(start: string, end: string): string {
    try {
      const startTime = new Date(start);
      const endTime = new Date(end);
      const durationMs = endTime.getTime() - startTime.getTime();
      const durationMinutes = Math.round(durationMs / (1000 * 60));
      
      if (durationMinutes < 60) {
        return `${durationMinutes} minutes`;
      } else {
        const hours = Math.floor(durationMinutes / 60);
        const minutes = durationMinutes % 60;
        return minutes > 0 ? `${hours} hour${hours > 1 ? 's' : ''} ${minutes} minutes` : `${hours} hour${hours > 1 ? 's' : ''}`;
      }
    } catch {
      return 'Duration not specified';
    }
  }

  /**
   * Estimate duration from message context
   */
  private estimateDurationFromContext(message: string, parameters: any): string {
    const lowerMessage = message.toLowerCase();
    
    if (lowerMessage.includes('quick') || lowerMessage.includes('brief')) return '15-30 minutes';
    if (lowerMessage.includes('standup') || lowerMessage.includes('daily')) return '15 minutes';
    if (lowerMessage.includes('1:1') || lowerMessage.includes('one on one')) return '30 minutes';
    if (lowerMessage.includes('interview')) return '45-60 minutes';
    if (lowerMessage.includes('demo') || lowerMessage.includes('presentation')) return '60 minutes';
    if (lowerMessage.includes('workshop') || lowerMessage.includes('training')) return '2-4 hours';
    if (lowerMessage.includes('all day') || lowerMessage.includes('full day')) return 'All day';
    
    return '60 minutes (estimated)';
  }

  /**
   * Generate suggested agenda items
   */
  private async generateSuggestedAgenda(message: string, parameters: any): Promise<string[]> {
    // const agenda: string[] = [];
    const lowerMessage = message.toLowerCase();
    
    const agenda = await this.aiService.generateText(`Generate a suggested agenda for the following meeting: ${message}`);
    this.logger.log('[PREVIEW] Agenda:', agenda);
    return agenda.split('\n').map(item => item.trim()) as string[];

    // Always start with introductions for larger meetings
    // const attendeeCount = this.parseAttendees(parameters.attendees || []).length;
    // if (attendeeCount > 2) {
    //   agenda.push('Introductions and opening remarks');
    // }
    
    // // Add context-specific agenda items
    // if (lowerMessage.includes('review')) {
    //   agenda.push('Review previous action items', 'Discuss current status', 'Identify next steps');
    // }
    
    // if (lowerMessage.includes('planning')) {
    //   agenda.push('Define objectives', 'Discuss timeline', 'Assign responsibilities');
    // }
    
    // if (lowerMessage.includes('demo') || lowerMessage.includes('presentation')) {
    //   agenda.push('Presentation/Demo', 'Q&A session', 'Feedback and discussion');
    // }
    
    // if (lowerMessage.includes('standup') || lowerMessage.includes('daily')) {
    //   agenda.push('What did you work on yesterday?', 'What will you work on today?', 'Any blockers or impediments?');
    // }
    
    // if (lowerMessage.includes('interview')) {
    //   agenda.push('Introduction and background', 'Technical discussion', 'Role and company overview', 'Q&A');
    // }
    
    // if (lowerMessage.includes('retrospective') || lowerMessage.includes('retro')) {
    //   agenda.push('What went well?', 'What could be improved?', 'Action items for next iteration');
    // }
    
    // // Generic agenda items if nothing specific detected
    // if (agenda.length === 0 || (agenda.length === 1 && agenda[0].includes('Introductions'))) {
    //   agenda.push('Discuss main topic', 'Review action items', 'Next steps');
    // }
    
    // // Always end with closing for longer meetings
    // if (attendeeCount > 2 || !lowerMessage.includes('quick')) {
    //   agenda.push('Wrap up and next steps');
    // }
    
    // return agenda;
  }

  /**
   * Generate preparation items
   */
  private async generatePreparationItems(message: string, parameters: any): Promise<string[]> {
    // const prep: string[] = [];
    // const lowerMessage = message.toLowerCase();
    
    // if (lowerMessage.includes('review')) {
    //   prep.push('Review previous meeting notes', 'Prepare status updates');
    // }
    
    // if (lowerMessage.includes('demo') || lowerMessage.includes('presentation')) {
    //   prep.push('Test presentation setup', 'Prepare demo environment', 'Review talking points');
    // }
    
    // if (lowerMessage.includes('interview')) {
    //   prep.push('Review candidate resume', 'Prepare interview questions', 'Set up interview environment');
    // }
    
    // if (lowerMessage.includes('planning')) {
    //   prep.push('Gather relevant data and metrics', 'Review previous plans', 'Prepare resource requirements');
    // }
    
    // return prep;
    const prep = await this.aiService.generateText(`Generate a list of preparation items for the following meeting: ${message}`);
    this.logger.log('[PREVIEW] Preparation items:', prep);
    return prep.split('\n').map(item => item.trim()) as string[];
  }

  /**
   * Generate enhanced confirmation message
   */
  private generateEnhancedConfirmMessage(eventData: any): string {
    const meetInfo = eventData.includeMeet ? ' with Google Meet video conferencing' : '';
    const attendeeInfo = eventData.attendees.length > 0 ? ` for ${eventData.attendees.length} attendee${eventData.attendees.length > 1 ? 's' : ''}` : '';
    const durationInfo = eventData.duration ? ` (${eventData.duration})` : '';
    
    return `Create calendar event "${eventData.title}"${meetInfo}${attendeeInfo}${durationInfo}?`;
  }

  /**
   * Create enhanced fallback calendar data
   */
  private createEnhancedCalendarFallback(parameters: any, message: string): any {
    const shouldIncludeMeet = parameters.includeMeet || 
                            message.toLowerCase().includes('meet') || 
                            message.toLowerCase().includes('video') ||
                            message.toLowerCase().includes('virtual');
    
    return {
      title: parameters.title || this.extractTitleFromMessage(message) || 'New Meeting',
      start: parameters.date || this.generateDefaultStart(parameters),
      end: parameters.endDate || this.generateDefaultEnd(parameters),
      description: `Meeting about: ${message}`,
      location: shouldIncludeMeet ? 'Google Meet (link will be generated)' : (parameters.location || 'To be determined'),
      attendees: this.parseAttendees(parameters.attendees || []),
      reminders: [{ method: 'popup', minutes: 15 }],
      includeMeet: shouldIncludeMeet
    };
  }

  /**
   * Extract title from message using simple heuristics
   */
  private extractTitleFromMessage(message: string): string | null {
    // Look for patterns like "schedule a [title]" or "create [title] meeting"
    const patterns = [
      /(?:schedule|create|set up)\s+(?:a\s+)?(.+?)(?:\s+(?:meeting|call|session))/i,
      /(?:meeting|call|session)\s+(?:about|for|on)\s+(.+)/i,
      /(.+?)\s+(?:meeting|call|session)/i
    ];
    
    for (const pattern of patterns) {
      const match = message.match(pattern);
      if (match && match[1]) {
        return match[1].trim();
      }
    }
    
    return null;
  }

  /**
   * Create error fallback for calendar preview
   */
  private createCalendarErrorFallback(parameters: any, message: string, error: any): PreviewData {
    return {
      type: 'calendar',
      action: 'Create Calendar Event',
      details: {
        title: parameters.title || 'New Event',
        start: 'TBD',
        end: 'TBD',
        description: 'Calendar event will be created based on your request',
        location: 'TBD',
        attendees: [],
        eventType: 'calendar',
        error: error.message
      },
      previewData: {},
      fullCalendarData: {},
      confirmMessage: `Create calendar event "${parameters.title || 'New Event'}"?`,
      summary: 'Calendar event creation',
      error: error.message
    };
  }

  /**
   * Create generic action preview
   */
  private createGenericActionPreview(action: string, parameters: any): PreviewData {
    return {
      type: 'action',
      action: action,
      details: parameters,
      confirmMessage: `Execute ${action}?`
    };
  }

  // Helper methods

  private async generateFreshEmailContent(parameters: any, emailPrompt: string): Promise<any> {
    try {
      const freshEmailPrompt = `Generate a professional email:
To: ${parameters.to}
Subject: ${parameters.subject || 'Project Updates'}
User Request: ${parameters.userRequest || emailPrompt}

Create a professional email with actual content about the topic mentioned in the user's request. No placeholder text.

Return JSON format:
{
  "to": "${parameters.to}",
  "subject": "${parameters.subject || 'Professional Email'}",
  "body": "Actual email content with greeting, relevant content about the topic, and proper closing. NO placeholder text."
}`;

      const freshContent = await this.aiService.generateText(freshEmailPrompt);
      const freshMatch = freshContent.match(/\{[\s\S]*\}/);
      if (freshMatch) {
        return JSON.parse(freshMatch[0]);
      } else {
        // Ultimate fallback with actual content
        const topic = parameters.subject?.toLowerCase().includes('project') ? 'project updates' : 'your request';
        return {
          to: parameters.to || 'recipient@example.com',
          subject: parameters.subject || 'Professional Email',
          body: `Dear Recipient,\n\nI hope this email finds you well.\n\nI wanted to reach out to you regarding ${topic}. Here are some key points:\n\n• Current status and progress updates\n• Next steps and upcoming milestones\n• Any important information you should be aware of\n\nPlease let me know if you have any questions or need additional information.\n\nBest regards`
        };
      }
    } catch (retryError) {
      this.logger.error('[PREVIEW] Failed to generate fresh email content:', retryError);
      const topic = parameters.subject?.toLowerCase().includes('project') ? 'project updates' : 'your request';
      return {
        to: parameters.to || 'recipient@example.com',
        subject: parameters.subject || 'Professional Email',
        body: `Dear Recipient,\n\nI hope this email finds you well.\n\nI wanted to reach out to you regarding ${topic}. Here are some key points:\n\n• Current status and progress updates\n• Next steps and upcoming milestones\n• Any important information you should be aware of\n\nPlease let me know if you have any questions or need additional information.\n\nBest regards`
      };
    }
  }

  private countDocumentSections(content: string): number {
    const headingMatches = content.match(/^#{1,6}\s+/gm);
    return headingMatches ? headingMatches.length : 1;
  }

  private parseCalendarResponse(content: string): any {
    const lines = content.split('\n');
    const event: any = {};
    
    for (const line of lines) {
      if (line.includes('Title:')) {
        event.title = line.split('Title:')[1]?.trim();
      } else if (line.includes('Start:')) {
        event.start = line.split('Start:')[1]?.trim();
      } else if (line.includes('End:')) {
        event.end = line.split('End:')[1]?.trim();
      } else if (line.includes('Description:')) {
        event.description = line.split('Description:')[1]?.trim();
      } else if (line.includes('Location:')) {
        event.location = line.split('Location:')[1]?.trim();
      } else if (line.includes('Attendees:')) {
        const attendeeStr = line.split('Attendees:')[1]?.trim();
        event.attendees = attendeeStr ? attendeeStr.split(',').map(a => a.trim()) : [];
      }
    }
    
    return event;
  }

  private createCalendarFallback(parameters: any): any {
    return {
      title: parameters.title || 'New Event',
      start: parameters.date || 'TBD',
      end: parameters.endDate || 'TBD',
      description: parameters.description || 'Calendar event',
      location: parameters.location || 'Virtual Meeting',
      attendees: parameters.attendees || []
    };
  }

  private generateDefaultStart(parameters: any): string {
    if (parameters.date) return parameters.date;
    
    // Default to next business day at 10 AM
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    return tomorrow.toISOString();
  }

  private generateDefaultEnd(parameters: any): string {
    if (parameters.endDate) return parameters.endDate;
    
    // Default to 1 hour after start
    const start = new Date(this.generateDefaultStart(parameters));
    start.setHours(start.getHours() + 1);
    return start.toISOString();
  }

  private formatDateForPreview(dateStr: string): string {
    try {
      const date = new Date(dateStr);
      return date.toLocaleDateString() + ' at ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return dateStr;
    }
  }
} 