import { Injectable, Logger } from '@nestjs/common';
import { OpenAIService } from '../core/openai/openai.service';
import { CacheService } from '../core/cache/cache.service';
import * as fs from 'fs';
import * as path from 'path';

@Injectable()
export class AIService {
  private readonly logger = new Logger(AIService.name);
  private readonly emailPrompt: string;
  private readonly calendarPrompt: string;
  private readonly chatPrompt: string;

  constructor(
    private readonly openaiService: OpenAIService,
    private readonly cacheService: CacheService
  ) {
    this.emailPrompt = this.loadPrompt('email');
    this.calendarPrompt = this.loadPrompt('calendar');
    this.chatPrompt = this.loadPrompt('chat');
  }

  private loadPrompt(name: string): string {
    const promptPath = path.join(__dirname, 'prompts', `${name}.txt`);
    if (fs.existsSync(promptPath)) {
      return fs.readFileSync(promptPath, 'utf-8');
    }
    return `Generate ${name} content based on user input.`;
  }

  private createCacheKey(prompt: string, context?: string): string {
    // Create a shorter, more efficient cache key
    const content = `${prompt}${context || ''}`;
    return Buffer.from(content).toString('base64').substring(0, 50);
  }

  async generateText(prompt: string, context?: string): Promise<string> {
    try {
      this.logger.debug('[AI] Generating text - OPTIMIZED');

      // Enhanced cache with shorter key for better performance
      const cacheKey = this.createCacheKey(prompt, context);
      const cachedResponse = await this.cacheService.getAIResponse(cacheKey);
      if (cachedResponse) {
        this.logger.debug('[AI] Using cached response - FAST');
        return cachedResponse;
      }

      // OPTIMIZATION: Use faster model with reduced tokens for speed
      const response = await this.openaiService.chat({
        messages: [
          { role: 'system', content: 'You are a helpful AI assistant. Be concise and direct.' },
          { role: 'user', content: prompt }
        ],
        model: 'gpt-4o-mini',
        temperature: 0.3, // Lower temperature for faster, more consistent responses
        max_tokens: 500   // Reduced from 1000 for speed
      });

      const content = response.choices?.[0]?.message?.content || '';
      this.logger.debug('[AI] Generated text - OPTIMIZED:', { contentLength: content.length });
      
      // Cache the response with extended TTL for frequently used content
      await this.cacheService.setAIResponse(cacheKey, content);
      
      return content;
    } catch (error) {
      this.logger.error('[AI] Failed to generate text:', error);
      throw error;
    }
  }

  async generateEmailDraft(prompt: string, context?: string): Promise<string> {
    try {
      this.logger.debug('[AI] Generating email draft with enhanced prompting');

      // Build structured prompt for precise JSON output with better formatting
      const systemInstructions = `Generate a professional email with excellent formatting and readability. Return ONLY the JSON structure with no additional text.`;

      const jsonFormat = `
OUTPUT FORMAT (return ONLY this JSON structure):
{
  "to": "recipient@example.com",
  "cc": "optional-cc@example.com",
  "bcc": "optional-bcc@example.com", 
  "subject": "Clear, compelling subject line",
  "body": "Professional email body with proper formatting, line breaks, and spacing for optimal readability."
}`;

      const contentRequirements = `
EMAIL FORMATTING REQUIREMENTS:
- Use double line breaks (\\n\\n) between paragraphs for clear separation
- Use single line breaks (\\n) within lists and structured content
- Create proper sections with clear headers when appropriate
- Use bullet points with proper spacing: "• Item description"
- Include proper greeting, well-structured body, and professional closing
- Write email in first person as if the user is sending it directly
- Use personalized signature with user's name when available
- NO markdown formatting (no **bold**, *italic*, etc.)
- Use plain text with proper spacing and structure only
- Include cc and bcc fields ONLY if CC or BCC recipients are mentioned in the request
- If no CC or BCC recipients mentioned, omit those fields entirely from JSON
- Extract email addresses exactly as written in the user request`;

      // Determine content source and build task specification
      let taskSpecification = '';
      let actualContent = '';
      
      if (context) {
        const contentSources = [
          'Actual content to include in email:',
          'Content to include:',
          'actualContent',
          'latestResult'
        ];
        
        for (const source of contentSources) {
          if (context.includes(source)) {
            const contentMatch = context.match(new RegExp(`${source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*:\\s*([\\s\\S]+?)(?:\\n\\n|$)`));
            if (contentMatch) {
              actualContent = contentMatch[1].trim();
              break;
            }
          }
        }
      }

      if (actualContent) {
        taskSpecification = `
TASK: Create a professional email with excellent formatting based on the user request.
USER REQUEST: ${prompt}
CONTENT TO INCLUDE: ${actualContent}
OBJECTIVE: Present the provided content in a well-formatted, professional email that's easy to read and understand.`;
      } else {
        taskSpecification = `
TASK: Create a professional email with excellent formatting based on the user request.
USER REQUEST: ${prompt}
OBJECTIVE: Generate well-formatted email content that fulfills the communication purpose effectively.`;
      }

      const exampleFormat = `
EXAMPLE WELL-FORMATTED EMAIL BODY:
"Dear John,\\n\\nI hope this message finds you well.\\n\\nHere's the summary you requested:\\n\\n• Priority Items\\n  - Meeting scheduled for tomorrow at 2 PM\\n  - Budget approval needed by Friday\\n\\n• Updates\\n  - Project Alpha is 85% complete\\n  - Team meeting moved to next week\\n\\nPlease let me know if you need any additional information.\\n\\nBest regards,\\n[User Name]"`;

      const finalPrompt = `${systemInstructions}

${taskSpecification}

${contentRequirements}

${exampleFormat}

${jsonFormat}

Generate the email JSON now:`;

      this.logger.debug('[AI] Executing enhanced email generation with formatting');

      const response = await this.openaiService.chat({
        messages: [{ role: 'user', content: finalPrompt }],
        model: 'gpt-4o-mini',
        temperature: 0.7,
        max_tokens: 1000
      });

      const content = response.choices[0]?.message?.content || '';
      this.logger.debug('[AI] Raw email response received:', { contentLength: content.length });
      
      // Parse and validate JSON response
      const emailData = this.parseEmailResponse(content, prompt, actualContent);
      
      return JSON.stringify(emailData);
      
    } catch (error) {
      this.logger.error('[AI] Failed to generate email draft:', error);
      
      // Structured fallback with proper formatting
      const fallbackEmail = this.createStructuredEmailFallback(prompt, context);
      return JSON.stringify(fallbackEmail);
    }
  }

  /** Parse email response with validation */
  private parseEmailResponse(response: string, userRequest: string, actualContent?: string): any {
    try {
      // Extract JSON from response
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('No JSON structure found in response');
      }

      const emailData = JSON.parse(jsonMatch[0]);
      
      // Validate required fields
      if (!emailData.to || !emailData.subject || !emailData.body) {
        throw new Error('Missing required email fields');
      }

      // Ensure plain text formatting in body
      emailData.body = this.ensurePlainTextFormat(emailData.body);

      // Clean up optional fields - remove if empty or invalid
      if (emailData.cc && (!emailData.cc.includes('@') || emailData.cc.includes('optional'))) {
        delete emailData.cc;
      }
      if (emailData.bcc && (!emailData.bcc.includes('@') || emailData.bcc.includes('optional'))) {
        delete emailData.bcc;
      }

      this.logger.debug('[AI] Email successfully parsed and validated:', {
        to: emailData.to,
        cc: emailData.cc || 'none',
        bcc: emailData.bcc || 'none',
        subject: emailData.subject,
        bodyLength: emailData.body.length
      });

      return emailData;

    } catch (parseError) {
      this.logger.warn('[AI] Failed to parse email response, creating fallback:', parseError.message);
      return this.createStructuredEmailFallback(userRequest, actualContent);
    }
  }

  /** Ensure plain text formatting in email body */
  private ensurePlainTextFormat(body: string): string {
    if (!body) return 'Professional email content based on your request.';
    
    return body
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1') 
      .replace(/#{1,6}\s*/g, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^\s*[-*+]\s+/gm, '• ')
      .replace(/^\s*\d+\.\s+/gm, '')
      .trim();
  }

  /** Create structured email fallback with CC/BCC support */
  private createStructuredEmailFallback(userRequest: string, actualContent?: string): any {
    // Extract all email addresses from request
    const emailMatches = userRequest.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g);
    const recipient = emailMatches ? emailMatches[0] : 'recipient@example.com';
    
    // Extract CC and BCC if mentioned
    let cc = null;
    let bcc = null;
    
    const ccMatch = userRequest.match(/(?:cc|copy|carbon copy)[^@]*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    if (ccMatch) {
      cc = ccMatch[1];
    }
    
    const bccMatch = userRequest.match(/(?:bcc|blind copy|blind carbon copy)[^@]*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    if (bccMatch) {
      bcc = bccMatch[1];
    }
    
    // If multiple emails but no CC/BCC specified, treat second email as CC
    if (emailMatches && emailMatches.length > 1 && !cc && !bcc) {
      cc = emailMatches[1];
    }
    
    // Create subject based on request content
    let subject = 'Information from Alfred';
    if (userRequest.toLowerCase().includes('summary')) {
      subject = 'Summary from Alfred';
    } else if (userRequest.toLowerCase().includes('document')) {
      subject = 'Document from Alfred';
    } else if (actualContent && actualContent.includes('Document')) {
      subject = 'Document Content from Alfred';
    }
    
    // Create well-formatted body with proper spacing
    let body = `Dear Colleague,\n\nI hope this message finds you well.\n\n`;
    
    if (actualContent) {
      // Format the actual content with proper line breaks
      const formattedContent = this.formatContentForEmail(actualContent);
      body += `Here is the information you requested:\n\n${formattedContent}\n\n`;
    } else {
      body += `I've processed your request regarding: "${userRequest}"\n\n`;
      body += `The information has been prepared and is ready for your review.\n\n`;
    }
    
    body += `Please let me know if you need any additional information or assistance.\n\n`;
    body += `Best regards,\n[User Name]`;

    const emailData: any = {
      to: recipient,
      subject: subject,
      body: body
    };
    
    // Only add CC/BCC if they exist
    if (cc) {
      emailData.cc = cc;
    }
    if (bcc) {
      emailData.bcc = bcc;
    }

    return emailData;
  }

  /** Format content for email with proper spacing and structure */
  private formatContentForEmail(content: string): string {
    if (!content) return '';
    
    return content
      // First, normalize line breaks
      .replace(/\r\n/g, '\n')              // Windows line endings to Unix
      .replace(/\r/g, '\n')                // Old Mac line endings to Unix
      .replace(/\n{4,}/g, '\n\n\n')        // Max 3 consecutive newlines
      
      // Handle headers with proper spacing
      .replace(/^#{3}\s*(.+)$/gm, '\n$1:\n')        // ### Header becomes "Header:\n"
      .replace(/^#{2}\s*(.+)$/gm, '\n\n$1:\n')      // ## Header becomes "\n\nHeader:\n"
      .replace(/^#{1}\s*(.+)$/gm, '\n\n$1:\n\n')    // # Header becomes "\n\nHeader:\n\n"
      
      // Handle bullet points with proper indentation
      .replace(/^\s*[-*+•]\s+/gm, '• ')     // Normalize bullet points
      .replace(/^• /gm, '\n• ')             // Add line break before bullets
      .replace(/\n• (.+)/g, '\n• $1')       // Ensure proper bullet spacing
      
      // Handle numbered lists
      .replace(/^\s*(\d+)\.\s+/gm, '\n$1. ') // Normalize numbered lists
      
      // Handle paragraphs - add spacing between sentences that start new topics
      .replace(/\.\s+([A-Z][^.]*(?:is|are|was|were|will|should|must|can|may)\s)/g, '.\n\n$1')
      .replace(/:\s*([A-Z])/g, ':\n$1')     // Add line break after colons
      
      // Clean up markdown formatting for plain text email
      .replace(/\*\*([^*]+)\*\*/g, '$1')    // Remove **bold**
      .replace(/\*([^*]+)\*/g, '$1')        // Remove *italic*
      .replace(/`([^`]+)`/g, '"$1"')        // Convert `code` to "quotes"
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Remove [links](url), keep text
      
      // Final cleanup
      .replace(/\n{3,}/g, '\n\n')           // Normalize to max 2 consecutive newlines
      .replace(/^\s+/gm, '')                // Remove leading spaces on lines
      .replace(/\s+$/gm, '')                // Remove trailing spaces on lines
      .replace(/^\n+/, '')                  // Remove leading newlines
      .replace(/\n+$/, '')                  // Remove trailing newlines
      .trim();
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
      .replace(/^\s*\d+\.\s+/gm, '')      // Remove numbered list markers
      .trim();
  }

  async generateCalendarEvent(prompt: string, context?: string): Promise<string> {
    try {
      this.logger.debug('[AI] Generating calendar event - OPTIMIZED');
      
      // Enhanced cache for calendar events
      const cacheKey = this.createCacheKey(`calendar-${prompt}`, context);
      const cachedResponse = await this.cacheService.getAIResponse(cacheKey);
      if (cachedResponse) {
        this.logger.debug('[AI] Using cached calendar event - FAST');
        return cachedResponse;
      }

      const response = await this.openaiService.chat({
        messages: [
          { role: 'system', content: this.calendarPrompt },
          { role: 'user', content: prompt }
        ],
        model: 'gpt-4o-mini',
        temperature: 0.1, // Lower temperature for consistent calendar parsing
        max_tokens: 150   // Reduced from 200 for speed
      });

      const content = response.choices?.[0]?.message?.content || '';
      this.logger.debug('[AI] Generated calendar event - OPTIMIZED:', { contentLength: content.length });
      
      // Cache calendar events for longer due to time-sensitive nature
      await this.cacheService.setAIResponse(cacheKey, content);
      
      return content;
    } catch (error) {
      this.logger.error('[AI] Failed to generate calendar event:', error);
      throw error;
    }
  }

  async generateResponse(prompt: string, context?: string): Promise<string> {
    try {
      this.logger.debug('[AI] Generating chat response');

      const messages = [
        { role: 'system', content: this.chatPrompt }
      ];

      if (context) {
        // Add context as separate message for better handling
        messages.push({ role: 'user', content: `Context: ${context}` });
      }

      messages.push({ role: 'user', content: prompt });

      const response = await this.openaiService.chat({
        messages,
        model: 'gpt-4o-mini',
        temperature: 0.7,
        max_tokens: 150
      });

      const content = response.choices?.[0]?.message?.content || 'I apologize, but I seem to be having trouble responding at the moment.';
      this.logger.debug('[AI] Generated chat response:', { contentLength: content.length });
      
      return content;
    } catch (error) {
      this.logger.error('[AI] Failed to generate response:', error);
      throw error;
    }
  }

  async generateEmbedding(text: string): Promise<number[]> {
    return this.openaiService.generateEmbedding(text);
  }

  async generateEmailSummary(emailTexts: string, context?: string): Promise<string> {
    try {
      const prompt = `
You are Alfred, a professional AI assistant. Please provide a concise summary of these emails:

${emailTexts}

Please organize the summary by:
1. **Priority/Urgent Items** (if any)
2. **Key Topics** (group similar emails)
3. **Action Items** (if any emails require response or action)
4. **General Updates** (informational emails)

Keep the summary clear and actionable, highlighting what needs immediate attention.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 1000,
        temperature: 0.7,
      });

      return response.choices[0]?.message?.content || 'Could not generate email summary.';
    } catch (error) {
      this.logger.error('[AI] Failed to generate email summary:', error);
      throw error;
    }
  }

  async generateDocumentContent(prompt: string, context?: string): Promise<{ title: string; content: string }> {
    try {
      this.logger.debug('[AI] Generating document content with optimized prompting');

      // SIMPLIFIED: Extract user request and context
      const userRequest = prompt;
      const hasActualContent = context && (
        context.includes('Actual content to base document on:') ||
        context.includes('CONTENT FROM PREVIOUS STEP:') ||
        context.includes('actualContent')
      );

      // OPTIMIZED: Streamlined prompt for actual content generation
      let contentPrompt = '';
      let titlePrompt = '';
      
      if (hasActualContent) {
        // User provided specific content - expand it intelligently
        titlePrompt = `Create a professional title for this content:\n${context}`;
        contentPrompt = `Create a well-structured document based on this content:

${context}

Structure it with:
- Professional formatting
- Clear sections and headings
- Actionable information
- Business-appropriate tone

Generate the document content:`;
      } else {
        // Generate content based on user request
        titlePrompt = `Create a professional document title for: ${userRequest}`;
        contentPrompt = `Create a professional document about: ${userRequest}

Generate comprehensive content with:
- Clear structure and headings
- Practical information
- Professional business tone
- Actionable insights

Write the document content:`;
      }

      this.logger.debug('[AI] Generating title and content with simplified approach');

      // Generate title and content efficiently
      const [titleResponse, contentResponse] = await Promise.all([
        this.openaiService.chat({
          messages: [{ role: 'user', content: titlePrompt }],
          model: 'gpt-4o-mini',
          temperature: 0.5,
          max_tokens: 50
        }),
        this.openaiService.chat({
          messages: [{ role: 'user', content: contentPrompt }],
          model: 'gpt-4o-mini',
          temperature: 0.6,
          max_tokens: 1000
        })
      ]);

      const title = titleResponse.choices[0]?.message?.content?.trim() || 'Professional Document';
      let content = contentResponse.choices[0]?.message?.content?.trim() || '';
      
      // Ensure content has proper structure
      if (content && !content.includes('##')) {
        content = `## Overview\n\n${content}\n\n## Summary\n\nKey information and recommendations for ${title.toLowerCase()}.`;
      }
      
      // Add professional signature without branding
      content += '\n\n---\n*Document created professionally*';

      this.logger.debug('[AI] Generated optimized document content:', { 
        titleLength: title.length,
        contentLength: content.length,
        hasActualContent
      });

      return { title, content };

    } catch (error) {
      this.logger.error('[AI] Document generation failed, using fast fallback:', error);
      
      // FAST FALLBACK: Simple, effective content
      const fallbackTitle = 'Professional Document';
      const fallbackContent = `## Overview

This document provides comprehensive information based on your request.

## Key Information

- Professional analysis and insights
- Practical recommendations
- Clear actionable steps

## Implementation

Steps and guidance for moving forward effectively.

## Conclusion

Summary of key points and next steps.

---
*Document created professionally*`;

      return { title: fallbackTitle, content: fallbackContent };
    }
  }

  /** Enhance HTML formatting with proper structure */
  private enhanceHtmlFormatting(content: string): string {
    if (!content) return '<h1>Document</h1><p>Content will be provided.</p>';
    
    // Ensure proper HTML structure
    let enhancedContent = content
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')  // **bold** to <strong>
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')              // *italic* to <em>
      .replace(/^#{3}\s*(.+)$/gm, '<h3>$1</h3>')          // ### to <h3>
      .replace(/^#{2}\s*(.+)$/gm, '<h2>$1</h2>')          // ## to <h2>
      .replace(/^#{1}\s*(.+)$/gm, '<h1>$1</h1>')          // # to <h1>
      .replace(/^\s*[-*+]\s+(.+)$/gm, '<li>$1</li>')      // - item to <li>
      .replace(/^\s*\d+\.\s+(.+)$/gm, '<li>$1</li>');     // 1. item to <li>

    // Wrap consecutive <li> elements in <ul>
    enhancedContent = enhancedContent.replace(/(<li>.*?<\/li>)(\s*<li>.*?<\/li>)*/gs, (match) => {
      return `<ul>${match}</ul>`;
    });

    // Wrap non-HTML lines in <p> tags
    const lines = enhancedContent.split('\n');
    const processedLines = lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      
      // Skip if already HTML
      if (trimmed.startsWith('<') && (
        trimmed.includes('<h1>') || trimmed.includes('<h2>') || 
        trimmed.includes('<h3>') || trimmed.includes('<ul>') || 
        trimmed.includes('<li>') || trimmed.includes('<p>')
      )) {
        return trimmed;
      }
      
      // Wrap in paragraph tags
      return `<p>${trimmed}</p>`;
    });

    return processedLines.filter(line => line).join('\n');
  }

  /** Enhance HTML formatting with proper fonts */
  private enhanceHtmlFormattingWithFonts(content: string): string {
    if (!content) return this.createDefaultDocumentWithFonts();
    
    // Ensure proper HTML structure with fonts
    let enhancedContent = content
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')  // **bold** to <strong>
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')              // *italic* to <em>
      .replace(/^#{3}\s*(.+)$/gm, '<h3 style="font-family: Onest, sans-serif; margin-top: 24px; margin-bottom: 12px;">$1</h3>')
      .replace(/^#{2}\s*(.+)$/gm, '<h2 style="font-family: Onest, sans-serif; margin-top: 32px; margin-bottom: 16px;">$1</h2>')
      .replace(/^#{1}\s*(.+)$/gm, '<h1 style="font-family: Onest, sans-serif; margin-bottom: 24px;">$1</h1>')
      .replace(/^\s*[-*+]\s+(.+)$/gm, '<li style="font-family: Onest, sans-serif;">$1</li>')
      .replace(/^\s*\d+\.\s+(.+)$/gm, '<li style="font-family: Onest, sans-serif;">$1</li>');

    // Add Onest font to existing HTML elements if not present
    enhancedContent = enhancedContent
      .replace(/<h1(?![^>]*font-family)/g, '<h1 style="font-family: Onest, sans-serif; margin-bottom: 24px;"')
      .replace(/<h2(?![^>]*font-family)/g, '<h2 style="font-family: Onest, sans-serif; margin-top: 32px; margin-bottom: 16px;"')
      .replace(/<h3(?![^>]*font-family)/g, '<h3 style="font-family: Onest, sans-serif; margin-top: 24px; margin-bottom: 12px;"')
      .replace(/<p(?![^>]*font-family)/g, '<p style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;"')
      .replace(/<ul(?![^>]*font-family)/g, '<ul style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;"')
      .replace(/<ol(?![^>]*font-family)/g, '<ol style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;"');

    // Wrap consecutive <li> elements in <ul>
    enhancedContent = enhancedContent.replace(/(<li[^>]*>.*?<\/li>)(\s*<li[^>]*>.*?<\/li>)*/gs, (match) => {
      return `<ul style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;">${match}</ul>`;
    });

    // Wrap non-HTML lines in <p> tags with fonts
    const lines = enhancedContent.split('\n');
    const processedLines = lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      
      // Skip if already HTML
      if (trimmed.startsWith('<') && (
        trimmed.includes('<h1>') || trimmed.includes('<h2>') || 
        trimmed.includes('<h3>') || trimmed.includes('<ul>') || 
        trimmed.includes('<li>') || trimmed.includes('<p>')
      )) {
        return trimmed;
      }
      
      // Wrap in paragraph tags with Onest font
      return `<p style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;">${trimmed}</p>`;
    });

    let finalContent = processedLines.filter(line => line).join('\n');
    
    // Add professional document signature if not present
    if (!finalContent.includes('Document created professionally')) {
      finalContent += '\n<p style="font-family: dm mono, monospace; font-size: 12px; margin-top: 48px; text-align: center; color: #666;">Document created professionally</p>';
    }

    return finalContent;
  }

  /** Create default document with proper fonts */
  private createDefaultDocumentWithFonts(): string {
    return `<h1 style="font-family: Onest, sans-serif; margin-bottom: 24px;">Professional Document</h1>
<p style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;">Content will be provided based on your requirements.</p>
<p style="font-family: dm mono, monospace; font-size: 12px; margin-top: 48px; text-align: center; color: #666;">Document created professionally</p>`;
  }

  /** Create intelligent fallback content based on user request */
  private createIntelligentFallbackContent(userRequest: string, context?: string): string {
    let content = '<h1>Professional Document</h1>\n';
    content += `<p>This document was created in response to your request: "${userRequest}"</p>\n`;
    
    if (context) {
      content += '<h2>Context Information</h2>\n';
      content += `<p>${this.cleanContextForDisplay(context)}</p>\n`;
    }
    
    content += '<h2>Key Points</h2>\n';
    content += '<ul>\n';
    content += '<li>Comprehensive analysis and insights</li>\n';
    content += '<li>Professional presentation and structure</li>\n';
    content += '<li>Actionable recommendations and next steps</li>\n';
    content += '</ul>\n';
    content += '<p>Thank you for using Alfred AI Assistant for your document creation needs.</p>';
    
    return content;
  }

  /** Create intelligent fallback content based on user request with fonts */
  private createIntelligentFallbackContentWithFonts(userRequest: string, context?: string): string {
    let content = '<h1 style="font-family: Onest, sans-serif; margin-bottom: 24px;">Professional Document</h1>\n';
    content += `<p style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;">This document was created in response to your request: "${userRequest}"</p>\n`;
    
    if (context) {
      content += '<h2 style="font-family: Onest, sans-serif; margin-top: 32px; margin-bottom: 16px;">Context Information</h2>\n';
      const cleanedContext = this.cleanContextForDisplay(context);
      content += `<p style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;">${cleanedContext}</p>\n`;
    }
    
    content += '<h2 style="font-family: Onest, sans-serif; margin-top: 32px; margin-bottom: 16px;">Key Points</h2>\n';
    content += '<ul style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;">\n';
    content += '<li>Comprehensive analysis and insights based on your requirements</li>\n';
    content += '<li>Professional presentation and structure following best practices</li>\n';
    content += '<li><span style="font-family: dm mono, monospace;">Actionable recommendations and next steps</span></li>\n';
    content += '<li>Expert-level content tailored to your specific needs</li>\n';
    content += '</ul>\n';
    
    content += '<h2 style="font-family: Onest, sans-serif; margin-top: 32px; margin-bottom: 16px;">Additional Information</h2>\n';
    content += '<p style="font-family: Onest, sans-serif; line-height: 1.6; margin-bottom: 16px;">This document has been prepared with professional standards to ensure high-quality content that meets your specifications.</p>\n';
    
    // Add professional signature  
    content += '<p style="font-family: dm mono, monospace; font-size: 12px; margin-top: 48px; text-align: center; color: #666;">Document created professionally</p>';
    
    return content;
  }

  /** Clean context for display purposes */
  private cleanContextForDisplay(context: string): string {
    return context
      .replace(/Actual content to base document on:\s*/g, '')
      .replace(/CONTENT FROM PREVIOUS STEP:\s*/g, '')
      .replace(/actualContent[^\n]*:\s*/g, '')
      .trim()
      .substring(0, 300) + (context.length > 300 ? '...' : '');
  }

  async generateDocumentUpdate(prompt: string, context?: string): Promise<string> {
    try {
      const aiPrompt = `
You are Alfred, a professional AI assistant. Generate content to add to a Google Document based on this request:

${prompt}

Use the following formatting markers:
- **bold text** for bold formatting
- *italic text* for italic formatting  
- # Heading 1 for main headings
- ## Heading 2 for subheadings
- ### Heading 3 for sub-subheadings
- • Bullet point items (use • for bullets)
- 1. Numbered list items
- Regular paragraph text

Provide clear, well-structured content that can be added to the existing document.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: aiPrompt }],
        max_tokens: 1000,
        temperature: 0.7,
      });

      return response.choices[0]?.message?.content || 'Could not generate document update.';
    } catch (error) {
      this.logger.error('[AI] Failed to generate document update:', error);
      throw error;
    }
  }

  async generateDocumentSummary(documentContent: string, prompt: string, context?: string): Promise<string> {
    try {
      const aiPrompt = `
You are Alfred, a professional AI assistant. Based on this document content and the user's request, provide a helpful response:

User Request: ${prompt}

Document Content:
${documentContent}

Please provide a clear, concise response that addresses the user's request.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: aiPrompt }],
        max_tokens: 1000,
        temperature: 0.7,
      });

      return response.choices[0]?.message?.content || 'Could not analyze document.';
    } catch (error) {
      this.logger.error('[AI] Failed to generate document summary:', error);
      throw error;
    }
  }

  async generateSpreadsheetContent(prompt: string, context?: string): Promise<{ title: string; headers?: string[]; data?: string[][] }> {
    try {
      const aiPrompt = `
You are Alfred, a professional AI assistant. Create a Google Spreadsheet based on this request:

${prompt}

Please provide the response in the following format:
TITLE: [Spreadsheet Title]
HEADERS: [Header1, Header2, Header3, ...]
DATA: 
[Row1Col1, Row1Col2, Row1Col3, ...]
[Row2Col1, Row2Col2, Row2Col3, ...]

Make the spreadsheet well-structured with appropriate headers and sample data.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: aiPrompt }],
        max_tokens: 1500,
        temperature: 0.7,
      });

      const content = response.choices[0]?.message?.content || '';
      const titleMatch = content.match(/TITLE:\s*(.+)/);
      const headersMatch = content.match(/HEADERS:\s*(.+)/);
      const dataMatch = content.match(/DATA:\s*([\s\S]+)/);

      const headers = headersMatch?.[1]?.split(',').map(h => h.trim()) || [];
      const dataLines = dataMatch?.[1]?.trim().split('\n') || [];
      const data = dataLines.map(line => line.replace(/^\[|\]$/g, '').split(',').map(cell => cell.trim()));

      return {
        title: titleMatch?.[1]?.trim() || 'Untitled Spreadsheet',
        headers: headers.length > 0 ? headers : undefined,
        data: data.length > 0 ? data : undefined,
      };
    } catch (error) {
      this.logger.error('[AI] Failed to generate spreadsheet content:', error);
      throw error;
    }
  }

  async generateSpreadsheetData(prompt: string, context?: string): Promise<string[][]> {
    try {
      const aiPrompt = `
You are Alfred, a professional AI assistant. Generate data for a Google Spreadsheet based on this request:

${prompt}

Please provide the response as rows of data in this format:
[Row1Col1, Row1Col2, Row1Col3, ...]
[Row2Col1, Row2Col2, Row2Col3, ...]

Make the data well-structured and appropriate for a spreadsheet.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: aiPrompt }],
        max_tokens: 1000,
        temperature: 0.7,
      });

      const content = response.choices[0]?.message?.content || '';
      const dataLines = content.trim().split('\n');
      const data = dataLines.map(line => line.replace(/^\[|\]$/g, '').split(',').map(cell => cell.trim()));

      return data;
    } catch (error) {
      this.logger.error('[AI] Failed to generate spreadsheet data:', error);
      throw error;
    }
  }

  async generateSpreadsheetSummary(spreadsheetData: string[][], prompt: string, context?: string): Promise<string> {
    try {
      const dataString = spreadsheetData.map(row => row.join(', ')).join('\n');
      
      const aiPrompt = `
You are Alfred, a professional AI assistant. Based on this spreadsheet data and the user's request, provide a helpful analysis:

User Request: ${prompt}

Spreadsheet Data:
${dataString}

Please provide a clear, insightful analysis that addresses the user's request.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: aiPrompt }],
        max_tokens: 1000,
        temperature: 0.7,
      });

      return response.choices[0]?.message?.content || 'Could not analyze spreadsheet data.';
    } catch (error) {
      this.logger.error('[AI] Failed to generate spreadsheet summary:', error);
      throw error;
    }
  }

  async generatePresentationContent(prompt: string, context?: string): Promise<{ title: string; slides?: Array<{ title: string; content: string }> }> {
    try {
      const aiPrompt = `
You are Alfred, a professional AI assistant. Create a Google Presentation based on this request:

${prompt}

Please provide the response in the following format:
TITLE: [Presentation Title]
SLIDE1_TITLE: [Slide 1 Title]
SLIDE1_CONTENT: [Slide 1 Content]
SLIDE2_TITLE: [Slide 2 Title]
SLIDE2_CONTENT: [Slide 2 Content]
...

Make the presentation well-structured with appropriate titles and content for each slide.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: aiPrompt }],
        max_tokens: 1500,
        temperature: 0.7,
      });

      const content = response.choices[0]?.message?.content || '';
      const titleMatch = content.match(/TITLE:\s*(.+)/);
      
      // Extract slides
      const slides = [];
      const slideMatches = content.matchAll(/SLIDE(\d+)_TITLE:\s*(.+)\nSLIDE\1_CONTENT:\s*([\s\S]*?)(?=\nSLIDE\d+_TITLE:|$)/g);
      
      for (const match of slideMatches) {
        slides.push({
          title: match[2].trim(),
          content: match[3].trim(),
        });
      }

      return {
        title: titleMatch?.[1]?.trim() || 'Untitled Presentation',
        slides: slides.length > 0 ? slides : undefined,
      };
    } catch (error) {
      this.logger.error('[AI] Failed to generate presentation content:', error);
      throw error;
    }
  }

  async generateSlideContent(prompt: string, context?: string): Promise<string> {
    try {
      const aiPrompt = `
You are Alfred, a professional AI assistant. Generate content for a slide in a Google Presentation based on this request:

${prompt}

Provide clear, concise content suitable for a presentation slide.
${context ? `\n\nAdditional context: ${context}` : ''}
      `;

      const response = await this.openaiService.chat({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: aiPrompt }],
        max_tokens: 500,
        temperature: 0.7,
      });

      return response.choices[0]?.message?.content || 'Could not generate slide content.';
    } catch (error) {
      this.logger.error('[AI] Failed to generate slide content:', error);
      throw error;
    }
  }
} 