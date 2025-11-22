import { Injectable, Logger } from '@nestjs/common';
import { AIService } from '../ai/ai.service';
import { CalendarAPIService, CalendarEvent } from '../core/calendar/calendar.service';
import { SupabaseService } from '../supabase/supabase.service';
import { DateTime } from 'luxon';

@Injectable()
export class CalendarService {
  private readonly logger = new Logger(CalendarService.name);

  constructor(
    private readonly aiService: AIService,
    private readonly calendarApi: CalendarAPIService,
    private readonly supabaseService: SupabaseService,
  ) {}

  /** Create a new calendar event with enhanced Google Meet detection */
  async createEvent(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      this.logger.debug('[CALENDAR] Creating enhanced calendar event:', {
        prompt: prompt.substring(0, 100),
        includeMeet: parameters?.includeMeet,
        attendeeCount: parameters?.attendees?.length || 0,
        userId: parameters?.userId
      });

      // Enhanced detection for Google Meet requirement
      // const shouldIncludeMeet = this.shouldCreateWithMeet(prompt, parameters);
      const shouldIncludeMeet = true;
      
      if (shouldIncludeMeet) {
        this.logger.debug('[CALENDAR] Auto-detected Google Meet requirement, creating meeting');
        await this.createMeeting(prompt, parameters, context);
      }
      this.logger.log('[CALENDAR] Parameters:', parameters);
      // Enhanced event details generation with more context
      const enhancedPrompt = await this.buildEnhancedEventPrompt(prompt, parameters, context);
      const eventDetails = await this.aiService.generateCalendarEvent(enhancedPrompt, context);
      this.logger.debug('[CALENDAR] AI event details:', eventDetails); // <-- Add this line
      const parsedEvent = this.parseEventDetails(eventDetails);
      
      // Add enhanced metadata to the event
      const enhancedEvent = await this.enhanceEventWithMetadata(parsedEvent, parameters, prompt);
      
      const event = await this.calendarApi.createEvent(enhancedEvent, parameters?.userId);
      
      // Enhanced response with more details
      const response = {
        type: 'calendar.create',
        success: true,
        data: {
          eventId: (event as any).id,
          summary: enhancedEvent.summary,
          startTime: enhancedEvent.start.dateTime,
          endTime: enhancedEvent.end.dateTime,
          location: enhancedEvent.location,
          attendees: enhancedEvent.attendees?.map(a => a.email) || [],
          description: enhancedEvent.description,
          url: `https://calendar.google.com/calendar/event?eid=${(event as any).id}`,
          meetingType: this.determineMeetingType(prompt),
          duration: this.calculateDuration(enhancedEvent.start.dateTime, enhancedEvent.end.dateTime)
        },
        message: `Calendar event "${enhancedEvent.summary}" created successfully, master. ${enhancedEvent.attendees?.length > 0 ? `Invitations sent to ${enhancedEvent.attendees.length} attendee${enhancedEvent.attendees.length > 1 ? 's' : ''}.` : ''}`
      };

      this.logger.debug('[CALENDAR] Enhanced calendar event created:', {
        eventId: (event as any).id,
        summary: enhancedEvent.summary,
        attendeeCount: enhancedEvent.attendees?.length || 0
      });

      return JSON.stringify(response);
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to create enhanced calendar event:', error);
      
      // Enhanced error handling with specific error types
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token')) {
        return JSON.stringify({
          type: 'calendar.create',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      if (error.message?.includes('No Google tokens found')) {
        return JSON.stringify({
          type: 'calendar.create',
          success: false,
          message: `Google credentials not found, master. Please authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'calendar.create',
        success: false,
        message: `Failed to create calendar event, master: ${error.message}`
      });
    }
  }

  /** Update an existing calendar event */
  async updateEvent(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const eventId = parameters?.eventId || parameters?.id;
      
      if (!eventId) {
        return JSON.stringify({
          type: 'calendar.update',
          success: false,
          message: `I need the event ID to update a calendar event, master. Please provide the event ID and the changes you want to make.`
        });
      }

      const eventDetails = await this.aiService.generateCalendarEvent(prompt, context);
      const parsedEvent = this.parseEventDetails(eventDetails);
      
      const updatedEvent = await this.calendarApi.updateEvent(parameters?.userId, eventId, parsedEvent);
      
      return JSON.stringify({
        type: 'calendar.update',
        success: true,
        data: {
          eventId: eventId,
          summary: parsedEvent.summary,
          startTime: parsedEvent.start?.dateTime,
          endTime: parsedEvent.end?.dateTime
        },
        message: `Calendar event updated successfully, master`
      });
    } catch (error) {
      return JSON.stringify({
        type: 'calendar.update',
        success: false,
        message: `Failed to update calendar event, master: ${error.message}`
      });
    }
  }

  /** Delete a calendar event */
  async deleteEvent(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const eventId = parameters?.eventId || parameters?.id;
      
      if (!eventId) {
        return JSON.stringify({
          type: 'calendar.delete',
          success: false,
          message: `I need the event ID to delete a calendar event, master. Please provide the event ID you want to delete.`
        });
      }

      await this.calendarApi.deleteEvent(parameters?.userId, eventId);
      
      return JSON.stringify({
        type: 'calendar.delete',
        success: true,
        data: {
          eventId: eventId
        },
        message: `Calendar event deleted successfully, master`
      });
    } catch (error) {
      return JSON.stringify({
        type: 'calendar.delete',
        success: false,
        message: `Failed to delete calendar event, master: ${error.message}`
      });
    }
  }

  /** List calendar events */
  async listEvents(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      // Extract time range from parameters or default to next 7 days
      const timeMin = parameters?.timeMin || new Date().toISOString();
      const timeMax = parameters?.timeMax || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const maxResults = parameters?.maxResults || 10;

      const events = await this.calendarApi.listEvents('', {
        timeMin,
        timeMax,
        maxResults,
        orderBy: 'startTime',
      });

      if (events.length === 0) {
        return JSON.stringify({
          type: 'calendar.list',
          success: true,
          data: {
            events: [],
            count: 0
          },
          message: "You have no upcoming events in your calendar, master"
        });
      }

      const eventsList = events.map(event => ({
        summary: event.summary,
        startTime: event.start.dateTime,
        endTime: event.end.dateTime,
        location: event.location
      }));

      return JSON.stringify({
        type: 'calendar.list',
        success: true,
        data: {
          events: eventsList,
          count: events.length
        },
        message: `Found ${events.length} upcoming events in your calendar, master`
      });
    } catch (error) {
      return JSON.stringify({
        type: 'calendar.list',
        success: false,
        message: `Failed to retrieve calendar events, master: ${error.message}`
      });
    }
  }

  async findAvailableSlot(prompt: string): Promise<{ start: string; end: string } | null> {
    // Extract duration and preferences from the prompt using AI
    const duration = 60; // Default 1 hour - in a real app, parse this from AI response
    return this.calendarApi.findAvailableSlot(duration);
  }

  /** Find available time slots for scheduling */
  async findAvailableTime(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      // Extract duration from the prompt or use default
      const duration = parameters?.duration || 60; // Default 1 hour
      const slot = await this.calendarApi.findAvailableSlot(duration);
      
      if (!slot) {
        return JSON.stringify({
          type: 'calendar.find_time',
          success: false,
          message: "I couldn't find any available time slots in your calendar, master. You might want to check your calendar directly or specify a different time range."
        });
      }
      
      return JSON.stringify({
        type: 'calendar.find_time',
        success: true,
        data: {
          startTime: slot.start,
          endTime: slot.end,
          duration: duration
        },
        message: `Found an available time slot for ${duration} minutes, master`
      });
    } catch (error) {
      return JSON.stringify({
        type: 'calendar.find_time',
        success: false,
        message: `Failed to find available time slots, master: ${error.message}`
      });
    }
  }

  /** Generate a general response for calendar-related queries */
  async generateResponse(prompt: string, context?: string): Promise<string> {
    // For calendar-related queries that don't fit specific actions, provide helpful guidance
    return `I can help you with calendar-related tasks such as:
    
- Creating new calendar events and meetings
- Scheduling appointments
- Managing your calendar
- Finding available time slots
- Updating or deleting existing events

For your request: "${prompt}"

Could you please be more specific about what you'd like me to help you with? For example:
- "Schedule a meeting with John tomorrow at 2 PM"
- "Create a calendar event for the team meeting next Friday"
- "Show me my schedule for next week"
- "Find an available time slot for a 1-hour meeting"

How may I assist you with your calendar needs?`;
  }

  /** Create a Google Meet meeting */
  async createMeeting(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      if (!userId) {
        throw new Error('User ID required for creating Google Meet meetings');
      }

      const eventDetails = await this.aiService.generateCalendarEvent(prompt, context);
      this.logger.debug('[CALENDAR] AI event details:', eventDetails); // <-- Add this line
      const parsedEvent = this.parseEventDetails(eventDetails);
      
      // Add enhanced metadata to the event
      const enhancedEvent = await this.enhanceEventWithMetadata(parsedEvent, parameters, prompt);
      
      // Add Google Meet conference details
      const meetingEvent: CalendarEvent = {
        ...enhancedEvent,
        conferenceData: {
          createRequest: {
            requestId: this.generateRequestId(),
            conferenceSolutionKey: {
              type: 'hangoutsMeet' as const
            }
          }
        }
      };

      const event = await this.calendarApi.createEvent(meetingEvent, userId);
      
      // Extract Meet link from the created event
      const meetLink = event.conferenceData?.entryPoints?.find(ep => ep.entryPointType === 'video')?.uri;
      
      if (meetLink) {
        return JSON.stringify({
          type: 'calendar.meet.create',
          success: true,
          data: {
            eventId: (event as any).id,
            summary: enhancedEvent.summary,
            startTime: enhancedEvent.start.dateTime,
            endTime: enhancedEvent.end.dateTime,
            meetLink: meetLink
          },
          message: `Google Meet meeting created successfully, master`
        });
      } else {
        return JSON.stringify({
          type: 'calendar.meet.create',
          success: true,
          data: {
            eventId: (event as any).id,
            summary: enhancedEvent.summary,
            startTime: enhancedEvent.start.dateTime,
            endTime: enhancedEvent.end.dateTime
          },
          message: `Calendar event created successfully, master, but there was an issue generating the Google Meet link`
        });
      }
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to create Google Meet meeting:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'calendar.meet.create',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      // Check for missing tokens
      if (error.message?.includes('No Google tokens found')) {
        return JSON.stringify({
          type: 'calendar.meet.create',
          success: false,
          message: `Google credentials not found, master. Please authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'calendar.meet.create',
        success: false,
        message: `Failed to create Google Meet meeting, master: ${error.message}`
      });
    }
  }

  /** Schedule a meeting with Google Meet link */
  async scheduleMeetingWithMeet(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      if (!userId) {
        throw new Error('User ID required for scheduling meetings');
      }

      const eventDetails = await this.aiService.generateCalendarEvent(prompt, context);
      const parsedEvent = this.parseEventDetails(eventDetails);
      
      // Add enhanced metadata to the event
      const enhancedEvent = await this.enhanceEventWithMetadata(parsedEvent, parameters, prompt);
      
      // Add Google Meet conference details
      const meetingEvent: CalendarEvent = {
        ...enhancedEvent,
        conferenceData: {
          createRequest: {
            requestId: this.generateRequestId(),
            conferenceSolutionKey: {
              type: 'hangoutsMeet' as const
            }
          }
        }
      };

      const event = await this.calendarApi.createEvent(meetingEvent, userId);
      
      // Extract Meet link from the created event
      const meetLink = event.conferenceData?.entryPoints?.find(ep => ep.entryPointType === 'video')?.uri;
      
      if (meetLink) {
        return JSON.stringify({
          type: 'calendar.meet.schedule',
          success: true,
          data: {
            eventId: (event as any).id,
            summary: enhancedEvent.summary,
            startTime: enhancedEvent.start.dateTime,
            endTime: enhancedEvent.end.dateTime,
            meetLink: meetLink,
            attendees: enhancedEvent.attendees?.map(a => a.email) || []
          },
          message: `Meeting scheduled successfully with Google Meet link, master`
        });
      } else {
        return JSON.stringify({
          type: 'calendar.meet.schedule',
          success: true,
          data: {
            eventId: (event as any).id,
            summary: enhancedEvent.summary,
            startTime: enhancedEvent.start.dateTime,
            endTime: enhancedEvent.end.dateTime,
            attendees: enhancedEvent.attendees?.map(a => a.email) || []
          },
          message: `Meeting scheduled successfully, master, but there was an issue generating the Google Meet link`
        });
      }
    } catch (error) {
      // this.logger.error('[CALENDAR] Failed to schedule meeting with Meet:', error); // Original code had this line commented out
      return JSON.stringify({
        type: 'calendar.meet.schedule',
        success: false,
        message: `Failed to schedule meeting, master: ${error.message}`
      });
    }
  }

  /** Get meeting details including Meet link */
  async getMeetingDetails(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      const eventId = parameters?.eventId || parameters?.id;
      
      if (!userId || !eventId) {
        return JSON.stringify({
          type: 'calendar.meet.details',
          success: false,
          message: `I need both your user ID and the event ID to retrieve meeting details, master`
        });
      }

      const event = await this.calendarApi.getEvent(userId, eventId);
      
      if (!event) {
        return JSON.stringify({
          type: 'calendar.meet.details',
          success: false,
          message: `I couldn't find a meeting with ID: ${eventId}, master. Please check the event ID and try again.`
        });
      }

      const meetLink = event.conferenceData?.entryPoints?.find(ep => ep.entryPointType === 'video')?.uri;
      
      return JSON.stringify({
        type: 'calendar.meet.details',
        success: true,
        data: {
          eventId: eventId,
          summary: event.summary,
          startTime: event.start.dateTime,
          endTime: event.end.dateTime,
          location: event.location,
          meetLink: meetLink,
          attendees: event.attendees.map(a => a.email) || [],
          description: event.description
        },
        message: `Meeting details retrieved successfully, master`
      });
    } catch (error) {
      // this.logger.error('[CALENDAR] Failed to get meeting details:', error); // Original code had this line commented out
      return JSON.stringify({
        type: 'calendar.meet.details',
        success: false,
        message: `Failed to retrieve meeting details, master: ${error.message}`
      });
    }
  }

  /** Generate a unique request ID for Google Meet conference creation */
  private generateRequestId(): string {
    return `alfred-meet-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  private parseEventDetails(aiResponse: string): CalendarEvent {
    // This is a simplified parser - in a real app, you'd want more sophisticated parsing
    const lines = aiResponse.split('\n');
    const event: Partial<CalendarEvent> = {
      reminders: { useDefault: true },
    };

    for (const line of lines) {
      if (line.toLowerCase().startsWith('title:') || line.toLowerCase().startsWith('summary:')) {
        event.summary = line.substring(line.indexOf(':') + 1).trim();
      } else if (line.toLowerCase().startsWith('description:')) {
        event.description = line.substring(12).trim();
      } else if (line.toLowerCase().startsWith('location:')) {
        const loc = line.substring(9).trim();
        if (loc && !/\[insert.*address.*here\]/i.test(loc)) {
          event.location = loc;
        } else {
          event.location = 'Virtual Meeting';
        }
      } else if (line.toLowerCase().startsWith('start:')) {
        const startTimeStr = line.substring(6).trim();
        // const startDateTime = this.parseDateTime(startTimeStr);
        this.logger.debug('[CALENDAR] Start time:', startTimeStr);
        // const startDateTime = new Date(startTimeStr);
        event.start = {
          dateTime: startTimeStr,
          timeZone: 'UTC',
        };
      } else if (line.toLowerCase().startsWith('end:')) {
        const endTimeStr = line.substring(4).trim();
        // const endDateTime = this.parseDateTime(endTimeStr);
        // const endDateTime = new Date(endTimeStr);
        event.end = {
          dateTime: endTimeStr,
          timeZone: 'UTC',
        };
      } else if (line.toLowerCase().startsWith('attendees:')) {
        const rawAttendees = line.substring(10).trim().split(',');
        // Only include valid, non-placeholder emails
        const validAttendees = rawAttendees
          .map(email => email.trim())
          .filter(email => email && !/\[insert.*email.*here\]/i.test(email) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email));
        if (validAttendees.length > 0) {
          event.attendees = validAttendees.map(email => ({ email }));
        }
        // If no valid attendees, do not set event.attendees (let enhanceEventWithMetadata handle it)
      }
    }
    // If location is still missing, default to 'Virtual Meeting'
    if (!event.location) {
      event.location = 'Virtual Meeting';
    }

    // Ensure required fields are present
    if (!event.summary || !event.start || !event.end) {
      throw new Error(`Missing required calendar event fields. AI response: ${JSON.stringify(aiResponse)} Parsed: ${JSON.stringify(event)}`);
    }

    return event as CalendarEvent;
  }

  /**
   * Parse date/time string with proper timezone handling
   */
  // private parseDateTime(dateTimeStr: string): Date {
  //   try {
  //     // Clean and normalize the date string
  //     const cleanedStr = dateTimeStr.trim();
      
  //     // Handle various date formats
  //     let parsedDate: Date;
  //     // If the string contains an explicit timezone (Z or +hh:mm or -hh:mm), parse as-is
  //     if (/T\d{2}:\d{2}(:\d{2})?(\.\d+)?([+-]\d{2}:?\d{2}|Z)$/i.test(cleanedStr)) {
  //       parsedDate = new Date(cleanedStr);
  //     } else {
  //       // For other formats, assume IST timezone
  //       // Convert formats like "2024-01-15 14:30" to proper IST date
  //       const datePattern = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
  //       const match = cleanedStr.match(datePattern);
        
  //       if (match) {
  //         const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
  //         // Create a Date object as if the time is in IST
  //         const istDate = new Date(
  //           parseInt(year),
  //           parseInt(month) - 1,
  //           parseInt(day),
  //           parseInt(hour),
  //           parseInt(minute),
  //           parseInt(second)
  //         );
  //         // IST offset in minutes: +5:30 = 330
  //         const istOffsetMinutes = 330;
  //         // Convert IST to UTC by subtracting the offset
  //         const utcTime = istDate.getTime() - istOffsetMinutes * 60 * 1000;
  //         parsedDate = new Date(utcTime);
  //       } else {
  //         // Fallback to basic Date constructor
  //         parsedDate = new Date(cleanedStr);
  //       }
  //     }
      
  //     // Validate the parsed date
  //     if (isNaN(parsedDate.getTime())) {
  //       throw new Error(`Invalid date format: ${dateTimeStr}`);
  //     }
      
  //     this.logger.debug('[CALENDAR] Parsed date/time:', {
  //       original: dateTimeStr,
  //       parsed: parsedDate.toISOString(),
  //       timezone: 'Asia/Kolkata'
  //     });
      
  //     return parsedDate;
  //   } catch (error) {
  //     this.logger.error('[CALENDAR] Date parsing error:', error);
  //     // Fallback to current time if parsing fails
  //     return new Date();
  //   }
  // }

  
  /**
   * Determine if Google Meet should be automatically included
   */
  private shouldCreateWithMeet(prompt: string, parameters?: any): boolean {
    // Explicit request for Google Meet
    if (parameters?.includeMeet === true) return true;
    
    const lowerPrompt = prompt.toLowerCase();
    
    // Explicit mentions of video conferencing
    const meetKeywords = ['meet', 'video', 'virtual', 'online', 'zoom', 'conference call', 'video call', 'remote'];
    if (meetKeywords.some(keyword => lowerPrompt.includes(keyword))) return true;
    
    // Multiple attendees usually need video conferencing
    if (parameters?.attendees && parameters.attendees.length > 1) return true;
    
    // Certain meeting types typically need video
    const virtualMeetingTypes = ['interview', 'demo', 'presentation', 'training', 'workshop', 'standup', 'review'];
    if (virtualMeetingTypes.some(type => lowerPrompt.includes(type))) return true;
    
    return false; // Default to true for enhanced user experience
  }

  /**
   * Build enhanced prompt for better AI event generation
   */


  private async generateResolveDate(userDate: string): Promise<string> {
    this.logger.log('[Generate Resolve Date] Generating resolved date:', userDate);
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

private async buildEnhancedEventPrompt(prompt: string, parameters?: any, context?: string): Promise<string> {
  const now = DateTime.now().setZone('Asia/Kolkata').toISO(); // current time in IST

  parameters.date = await this.generateResolveDate(parameters.date);
  this.logger.log('[Build Enhanced Event Prompt] Resolved date:', parameters.date);

  const enhancedPrompt = `You are a time-aware calendar assistant.


---

Create a comprehensive calendar event with the following details:

Primary Request: ${prompt}

Additional Context:
${context ? `- Context: ${context}` : ''}
${parameters?.title ? `- Preferred Title: ${parameters.title}` : ''}
${parameters?.date ? `- Preferred Date: ${parameters.date}` : ''}
${parameters?.time ? `- Preferred Time: ${parameters.time}` : ''}
${parameters?.duration ? `- Duration: ${parameters.duration}` : ''}
${parameters?.location ? `- Location: ${parameters.location}` : ''}
${parameters?.attendees ? `- Attendees: ${Array.isArray(parameters.attendees) ? parameters.attendees.join(', ') : parameters.attendees}` : ''}
${parameters?.description ? `- Additional Notes: ${parameters.description}` : ''}

Please generate a professional calendar event with:
1. Clear, descriptive title
2. Appropriately resolved date and time (relative → absolute)
3. Realistic duration based on meeting type
4. Professional description with agenda if applicable
5. Proper location information
6. Smart reminder settings

Format the response with clear sections for each field.
`;

  return enhancedPrompt;
}


  /**
   * Enhance event with additional metadata and smart defaults
   */
  private async enhanceEventWithMetadata(parsedEvent: CalendarEvent, parameters?: any, originalPrompt?: string): Promise<CalendarEvent> {
    const enhanced: CalendarEvent = {
      ...parsedEvent,
      // Ensure we have smart reminders
      reminders: parsedEvent.reminders || this.generateSmartReminders(originalPrompt, parameters),
    };

    // Add enhanced description with context
   
      enhanced.description = await this.generateEnhancedDescription(enhanced, originalPrompt, parameters);
    

    // Ensure we have a location
    if (!enhanced.location || enhanced.location === 'TBD') {
      enhanced.location = this.suggestLocation(originalPrompt, parameters);
    }

    // Add timezone if not specified - use IST by default
    if (!enhanced.start.timeZone) {
      enhanced.start.timeZone = parameters?.timezone || 'Asia/Kolkata';
    }

    // Add creator as attendee if not already present
    if (parameters?.userId) {
      try {
        const userInfo = await this.supabaseService.getUserById(parameters.userId);
        this.logger.debug('[CALENDAR] User info:', userInfo);
        // if (userInfo?.email) {
        //   let attendees = enhanced.attendees || [];
        //   // Filter out invalid or empty emails
        //   attendees = attendees.filter(a => a.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email));
        //   const isCreatorAlreadyAttendee = attendees.some(attendee => attendee.email === userInfo.email);
        //   if (!isCreatorAlreadyAttendee) {
        //     attendees = [...attendees, { email: userInfo.email }];
        //   }
        //   // If attendees is still empty (i.e., no valid attendees were specified), set to self only
        //   if (attendees.length === 0) {
        //     attendees = [{ email: userInfo.email }];
        //   }
        //   enhanced.attendees = attendees;
        // }
        this.logger.debug('[CALENDAR] Enhanced attendees:', enhanced.attendees);
        if(enhanced.attendees === undefined){
          enhanced.attendees = [{ email: userInfo.email }];
        }
        this.logger.debug('[CALENDAR] Enhanced attendees:', enhanced.attendees);
      } catch (error) {
        this.logger.error('[CALENDAR] Failed to add creator as attendee:', error);
      }
    }

    return enhanced;
  }

  /**
   * Generate smart reminders based on meeting type and context
   */
  private generateSmartReminders(prompt?: string, parameters?: any): any {
    const lowerPrompt = (prompt || '').toLowerCase();
    const attendeeCount = parameters?.attendees?.length || 0;
    
    // High-priority meetings get more reminders
    if (lowerPrompt.includes('urgent') || lowerPrompt.includes('important') || lowerPrompt.includes('critical')) {
      return {
        useDefault: false,
        overrides: [
          { method: 'email', minutes: 1440 }, // 1 day before
          { method: 'popup', minutes: 60 },   // 1 hour before
          { method: 'popup', minutes: 15 }    // 15 minutes before
        ]
      };
    }
    
    // Large meetings need advance notice
    if (attendeeCount > 5) {
      return {
        useDefault: false,
        overrides: [
          { method: 'email', minutes: 60 },   // 1 hour before
          { method: 'popup', minutes: 15 }    // 15 minutes before
        ]
      };
    }
    
    // Quick meetings need minimal reminders
    if (lowerPrompt.includes('quick') || lowerPrompt.includes('brief') || lowerPrompt.includes('standup')) {
      return {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 5 }     // 5 minutes before
        ]
      };
    }
    
    // Default reminders
    return {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 15 }      // 15 minutes before
      ]
    };
  }

  /**
   * Generate enhanced description with context and agenda
   */
  private async generateEnhancedDescription(event: CalendarEvent, originalPrompt: string, parameters?: any): Promise<string>   {
    let description = event.description || `Meeting: ${event.summary}`;
    
    // Add context from original request
    if (originalPrompt.length > 20) {
      description += `\n\nContext: ${originalPrompt}`;
    }
    

    const prompt = `
    You are an intelligent AI assistant specialized in preparing for meetings.
Given a meeting title and any available context (such as a description, objectives, invite list, or prior messages), your role is to generate:

1. A clear, structured meeting agenda, and
2. Preparation notes that help participants arrive informed and ready.

Your agenda must:

Reflect the intent or likely goals of the meeting.

Be logically structured (e.g., introductions, discussion points, decisions, wrap-up).

Be concise, time-aware (allocate estimated durations), and prioritized.

Your preparation notes should:

Highlight what attendees need to review, bring, or think about in advance.

Mention background context if available (e.g., related documents, recent decisions).

Include bullet points or sections like: “To Review Before Meeting”, “Suggested Questions”, or “Key Context”.

If the title is vague or lacks detail, infer the most likely purpose based on wording and context. Ask for clarification only if absolutely necessary.

If there are missing items (e.g., unclear objectives, prep gaps), do not ask clarifying questions, just create the agenda and description based on the original prompt.

You are not just a summarizer — you are a strategic assistant. Help the user walk into every meeting informed, focused, and ready to contribute.

`;
    
    // Add suggested agenda based on meeting type
    // const agenda = this.generateMeetingAgenda(originalPrompt);
    // if (agenda.length > 0) {
    //   description += `\n\nSuggested Agenda:\n${agenda.map(item => `• ${item}`).join('\n')}`;
    // }
    

    // // Add preparation notes if relevant
    // const prep = this.generatePreparationNotes(originalPrompt);
    // if (prep.length > 0) {
    //   description += `\n\nPreparation:\n${prep.map(item => `• ${item}`).join('\n')}`;
    // }
    description = await this.aiService.generateText(prompt, originalPrompt);
    description += `\n\n[Created by Alfred AI Assistant]`;
    this.logger.debug('[CALENDAR] Enhanced description:', description);

    return description;
  }

  /**
   * Suggest appropriate location based on context
   */
  private suggestLocation(prompt?: string, parameters?: any): string {
    if (!prompt) return 'Location TBD';
    
    const lowerPrompt = prompt.toLowerCase();
    
    // Check if this is a Google Meet meeting
    const isMeetMeeting = this.shouldCreateWithMeet(prompt, parameters);
    if (isMeetMeeting) {
      return 'Google Meet link will be generated once the event is created';
    }
    
    // Physical location hints
    if (lowerPrompt.includes('office') || lowerPrompt.includes('conference room')) {
      return 'Conference Room (TBD)';
    }
    
    if (lowerPrompt.includes('lunch') || lowerPrompt.includes('coffee')) {
      return 'Restaurant/Cafe (TBD)';
    }
    
    // Default to virtual for multi-person meetings
    if (parameters?.attendees && parameters.attendees.length > 1) {
      return 'Virtual Meeting';
    }
    
    return 'Location TBD';
  }

  /**
   * Generate meeting agenda based on type
   */
  private generateMeetingAgenda(prompt: string): string[] {
    const lowerPrompt = prompt.toLowerCase();
    const agenda: string[] = [];
    
    if (lowerPrompt.includes('standup') || lowerPrompt.includes('daily')) {
      agenda.push('What did you work on yesterday?', 'What will you work on today?', 'Any blockers?');
    } else if (lowerPrompt.includes('review')) {
      agenda.push('Review objectives', 'Discuss current status', 'Identify action items');
    } else if (lowerPrompt.includes('planning')) {
      agenda.push('Define goals', 'Discuss timeline', 'Assign responsibilities');
    } else if (lowerPrompt.includes('demo') || lowerPrompt.includes('presentation')) {
      agenda.push('Introduction', 'Main presentation/demo', 'Q&A session');
    } else if (lowerPrompt.includes('interview')) {
      agenda.push('Introductions', 'Background discussion', 'Technical questions', 'Company overview');
    } else if (lowerPrompt.includes('1:1') || lowerPrompt.includes('one on one')) {
      agenda.push('Check-in and updates', 'Goals and progress', 'Support and feedback');
    }
    
    return agenda;
  }

  /**
   * Generate preparation notes based on meeting type
   */
  private generatePreparationNotes(prompt: string): string[] {
    const lowerPrompt = prompt.toLowerCase();
    const notes: string[] = [];
    
    if (lowerPrompt.includes('demo') || lowerPrompt.includes('presentation')) {
      notes.push('Test demo environment', 'Prepare presentation materials', 'Review key talking points');
    } else if (lowerPrompt.includes('interview')) {
      notes.push('Review candidate information', 'Prepare interview questions', 'Set up interview space');
    } else if (lowerPrompt.includes('review')) {
      notes.push('Gather relevant metrics', 'Review previous action items', 'Prepare status updates');
    }
    
    return notes;
  }

  /**
   * Determine meeting type from prompt
   */
  private determineMeetingType(prompt: string): string {
    const lowerPrompt = prompt.toLowerCase();
    
    if (lowerPrompt.includes('standup')) return 'Daily Standup';
    if (lowerPrompt.includes('1:1')) return 'One-on-One';
    if (lowerPrompt.includes('interview')) return 'Interview';
    if (lowerPrompt.includes('demo')) return 'Demo/Presentation';
    if (lowerPrompt.includes('review')) return 'Review Meeting';
    if (lowerPrompt.includes('planning')) return 'Planning Session';
    if (lowerPrompt.includes('training')) return 'Training';
    if (lowerPrompt.includes('workshop')) return 'Workshop';
    
    return 'General Meeting';
  }

  /**
   * Calculate meeting duration in human-readable format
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
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours} hour${hours > 1 ? 's' : ''}`;
      }
    } catch {
      return 'Duration TBD';
    }
  }

  // private convertISTtoUTC(istTimeString: string): string {
  //   return DateTime.fromISO(istTimeString, { zone: 'Asia/Kolkata' }) // parse in IST
  //     .toUTC()                                                       // convert to UTC
  //     .toISO();                                                      // return ISO string
  // }
} 