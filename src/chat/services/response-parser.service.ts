import { Injectable, Logger } from '@nestjs/common';
import { EmailDto, CalendarEventDto, ChatResponseDto } from '../dto/chat.dto';

@Injectable()
export class ResponseParserService {
  private readonly logger = new Logger(ResponseParserService.name);

  parseResponse(response: string, userInfo?: { lastName: string }): ChatResponseDto {
    this.logger.debug('[PARSER] Parsing response for structured data');
    
    try {
      // First, try to detect if this is a JSON response from automation services
      const structuredData = this.detectStructuredData(response, userInfo);
      if (structuredData) {
        return structuredData;
      }

      // If no structured data, return as plain response with default type and intent
      return { 
        response,
        type: 'response.general',
        intent: 'Providing general response or information',
        action: 'general_response',
        success: true
      };
    } catch (error) {
      this.logger.error('[PARSER] Error parsing response:', error);
      return { 
        response,
        type: 'response.error',
        intent: 'Error handling and fallback response',
        action: 'error_response',
        success: false
      };
    }
  }

  private detectStructuredData(response: string, userInfo?: { lastName: string }): ChatResponseDto | null {
    try {
      const masterTitle = userInfo ? `Master ${userInfo.lastName}` : "Master";
      
      // Check if the response is a JSON string (from services)
      if (this.isJsonString(response)) {
        const jsonData = JSON.parse(response);
        
        // PRIORITY 1: Check if it's a structured response with type and intent
        if (jsonData.type && jsonData.intent) {
          this.logger.debug('[PARSER] Detected structured response with type and intent:', {
            type: jsonData.type,
            intent: jsonData.intent,
            action: jsonData.action
          });
          
          // Handle different response types
          const baseResponse: ChatResponseDto = {
            response: jsonData.message || jsonData.response || response,
            type: jsonData.type,
            intent: jsonData.intent,
            action: jsonData.action,
            success: jsonData.success
          };

          // Add specific data based on action type
          if (jsonData.data) {
            // Handle nested data structures
            if (jsonData.data.to && jsonData.data.subject && jsonData.data.body) {
              baseResponse.email = jsonData.data;
            } else if (jsonData.data.summary && jsonData.data.start) {
              baseResponse.calendar = jsonData.data;
            } else {
              baseResponse.data = jsonData.data;
            }
          }

          return baseResponse;
        }
        
        // PRIORITY 2: Legacy support - Check if it's an email object with new type/intent
        if (jsonData.to && jsonData.subject && jsonData.body) {
          this.logger.debug('[PARSER] Detected email JSON response');
          return {
            response: `I've drafted an email for you, ${masterTitle}. Please review and let me know if you'd like me to send it.`,
            type: jsonData.type || 'email.draft',
            intent: jsonData.intent || 'Creating email draft for review',
            action: jsonData.action || 'email_drafted',
            success: jsonData.success !== false,
            email: {
              to: jsonData.to,
              subject: jsonData.subject,
              body: jsonData.body,
              cc: jsonData.cc,
              bcc: jsonData.bcc
            }
          };
        }
        
        // PRIORITY 3: Legacy support - Check if it's a calendar object
        if (jsonData.summary && (jsonData.start || jsonData.startTime)) {
          this.logger.debug('[PARSER] Detected calendar JSON response');
          return {
            response: `I've drafted a calendar event for you, ${masterTitle}. Please review and let me know if you'd like me to create it.`,
            type: 'calendar.draft',
            intent: 'Creating calendar event draft for review',
            action: 'calendar_drafted',
            success: true,
            calendar: {
              summary: jsonData.summary,
              start: {
                dateTime: jsonData.start?.dateTime || jsonData.startTime,
                timeZone: jsonData.start?.timeZone || jsonData.timeZone || 'UTC'
              },
              end: {
                dateTime: jsonData.end?.dateTime || jsonData.endTime,
                timeZone: jsonData.end?.timeZone || jsonData.timeZone || 'UTC'
              },
              description: jsonData.description,
              location: jsonData.location,
              attendees: jsonData.attendees
            }
          };
        }
      }

      // Try to parse embedded JSON in text response
      const embeddedJson = this.extractEmbeddedJson(response, userInfo);
      if (embeddedJson) {
        return embeddedJson;
      }

      // Fallback to text parsing for legacy formats
      const textParsed = this.parseTextFormats(response, userInfo);
      if (textParsed) {
        return textParsed;
      }

      return null;
    } catch (error) {
      this.logger.debug('[PARSER] No structured data detected:', error);
      return null;
    }
  }

  private isJsonString(str: string): boolean {
    try {
      const trimmed = str.trim();
      return (trimmed.startsWith('{') && trimmed.endsWith('}')) || 
             (trimmed.startsWith('[') && trimmed.endsWith(']'));
    } catch {
      return false;
    }
  }

  private extractEmbeddedJson(response: string, userInfo?: { lastName: string }): ChatResponseDto | null {
    try {
      const masterTitle = userInfo ? `Master ${userInfo.lastName}` : "Master";
      
      // Look for JSON embedded in text
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;

      const jsonData = JSON.parse(jsonMatch[0]);
      
      // Check if it's an email JSON response
      if (jsonData.to && jsonData.subject && jsonData.body) {
        return {
          response: `I've drafted an email for you, ${masterTitle}. Please review and let me know if you'd like me to send it.`,
          email: {
            to: jsonData.to,
            subject: jsonData.subject,
            body: jsonData.body,
            cc: jsonData.cc,
            bcc: jsonData.bcc
          }
        };
      }

      // Check if it's a calendar JSON response
      if (jsonData.summary && (jsonData.start || jsonData.startTime)) {
        return {
          response: `I've drafted a calendar event for you, ${masterTitle}. Please review and let me know if you'd like me to create it.`,
          calendar: {
            summary: jsonData.summary,
            start: {
              dateTime: jsonData.start?.dateTime || jsonData.startTime,
              timeZone: jsonData.start?.timeZone || jsonData.timeZone || 'UTC'
            },
            end: {
              dateTime: jsonData.end?.dateTime || jsonData.endTime,
              timeZone: jsonData.end?.timeZone || jsonData.timeZone || 'UTC'
            },
            description: jsonData.description,
            location: jsonData.location,
            attendees: jsonData.attendees
          }
        };
      }

      return null;
    } catch (error) {
      this.logger.debug('[PARSER] Failed to parse embedded JSON:', error);
      return null;
    }
  }

  private parseTextFormats(response: string, userInfo?: { lastName: string }): ChatResponseDto | null {
    const masterTitle = userInfo ? `Master ${userInfo.lastName}` : "Master";
    const result: ChatResponseDto = { response };

    // Try to parse email from text format
    const email = this.parseEmailFromText(response);
    if (email) {
      result.email = email;
      result.response = `I've drafted an email for you, ${masterTitle}. Please review and let me know if you'd like me to send it.`;
      return result;
    }

    // Try to parse calendar from text format
    const calendar = this.parseCalendarFromText(response);
    if (calendar) {
      result.calendar = calendar;
      result.response = `I've drafted a calendar event for you, ${masterTitle}. Please review and let me know if you'd like me to create it.`;
      return result;
    }

    return null;
  }

  private parseEmailFromText(response: string): EmailDto | null {
    if (!response.includes('To:') && !response.includes('Subject:')) {
      return null;
    }

    try {
      const lines = response.split('\n');
      const email: Partial<EmailDto> = {};
      let isBody = false;
      const bodyLines: string[] = [];

      for (const line of lines) {
        if (line.toLowerCase().startsWith('to:')) {
          email.to = line.substring(3).trim();
        } else if (line.toLowerCase().startsWith('subject:')) {
          email.subject = line.substring(8).trim();
        } else if (line.toLowerCase().startsWith('cc:')) {
          email.cc = line.substring(3).trim().split(',').map(e => e.trim());
        } else if (line.toLowerCase().startsWith('bcc:')) {
          email.bcc = line.substring(4).trim().split(',').map(e => e.trim());
        } else {
          if (line.trim() === '' && !isBody) {
            isBody = true;
          } else if (isBody) {
            bodyLines.push(line);
          }
        }
      }

      if (email.to && email.subject) {
        email.body = bodyLines.join('\n').trim();
        return email as EmailDto;
      }
    } catch (error) {
      this.logger.error('[PARSER] Error parsing email from text:', error);
    }

    return null;
  }

  private parseCalendarFromText(response: string): CalendarEventDto | null {
    if (!response.includes('Title:') && !response.includes('Start:') && !response.includes('Summary:')) {
      return null;
    }

    try {
      const lines = response.split('\n');
      const event: Partial<CalendarEventDto> = {
        start: { timeZone: 'UTC', dateTime: '' },
        end: { timeZone: 'UTC', dateTime: '' }
      };

      for (const line of lines) {
        if (line.toLowerCase().startsWith('title:') || line.toLowerCase().startsWith('summary:')) {
          event.summary = line.substring(line.indexOf(':') + 1).trim();
        } else if (line.toLowerCase().startsWith('start:')) {
          event.start!.dateTime = new Date(line.substring(6).trim()).toISOString();
        } else if (line.toLowerCase().startsWith('end:')) {
          event.end!.dateTime = new Date(line.substring(4).trim()).toISOString();
        } else if (line.toLowerCase().startsWith('description:')) {
          event.description = line.substring(12).trim();
        } else if (line.toLowerCase().startsWith('location:')) {
          event.location = line.substring(9).trim();
        } else if (line.toLowerCase().startsWith('attendees:')) {
          event.attendees = line
            .substring(10)
            .trim()
            .split(',')
            .map(email => ({ email: email.trim() }));
        }
      }

      if (event.summary && event.start!.dateTime && event.end!.dateTime) {
        return event as CalendarEventDto;
      }
    } catch (error) {
      this.logger.error('[PARSER] Error parsing calendar from text:', error);
    }

    return null;
  }
} 