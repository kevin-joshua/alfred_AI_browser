import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google } from 'googleapis';
import { AuthService } from '../../auth/auth.service';
import { SupabaseService } from '../../supabase/supabase.service';

export interface CalendarEvent {
  summary: string;
  description?: string;
  location?: string;
  start: {
    dateTime: string;
    timeZone?: string;
  };
  end: {
    dateTime: string;
    timeZone?: string;
  };
  attendees?: Array<{ email: string }>;
  reminders?: {
    useDefault: boolean;
    overrides?: Array<{
      method: 'email' | 'popup';
      minutes: number;
    }>;
  };
  conferenceData?: {
    createRequest?: {
      requestId: string;
      conferenceSolutionKey: {
        type: 'hangoutsMeet';
      };
    };
    entryPoints?: Array<{
      entryPointType: 'video' | 'phone';
      uri: string;
    }>;
  };
}

@Injectable()
export class CalendarAPIService {
  private readonly logger = new Logger(CalendarAPIService.name);

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private supabaseService: SupabaseService,
  ) {}

  /**
   * Get authenticated calendar client for specific user
   */
  private async getCalendarClient(userId: string, retryCount = 0): Promise<any> {
    try {
      this.logger.debug('[CALENDAR] Creating authenticated calendar client for user:', { userId });
      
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
      
      // Create Calendar client with user's auth
      const calendar = google.calendar({ version: 'v3', auth: authClient });
      
      this.logger.debug('[CALENDAR] Created authenticated calendar client for user:', { userId });
      return calendar;
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to create calendar client:', error);
      
      // If it's an invalid_grant error and we have a refresh token, try to refresh
      if (error.message?.includes('invalid_grant') && retryCount === 0) {
        this.logger.debug('[CALENDAR] Attempting to refresh tokens due to invalid_grant error');
        
        try {
          const tokens = await this.supabaseService.getUserTokens(userId);
          if (tokens?.refresh_token) {
            const newAccessToken = await this.authService.refreshAccessToken(tokens.refresh_token);
            
            // Update tokens in database
            await this.supabaseService.updateUserTokens(userId, {
              access_token: newAccessToken,
              refresh_token: tokens.refresh_token
            });
            
            this.logger.debug('[CALENDAR] Successfully refreshed tokens, retrying calendar client creation');
            return this.getCalendarClient(userId, retryCount + 1);
          }
        } catch (refreshError) {
          this.logger.error('[CALENDAR] Failed to refresh tokens:', refreshError);
          throw new Error('Authentication failed. Please re-authenticate with Google.');
        }
      }
      
      throw error;
    }
  }

  async createEvent(event: CalendarEvent, userId?: string): Promise<CalendarEvent> {
    if (!userId) {
      throw new Error('User ID is required for calendar operations');
    }

    try {
      this.logger.debug('[CALENDAR] Creating calendar event for user:', { 
        userId, 
        eventSummary: event.summary 
      });

      const calendar = await this.getCalendarClient(userId);
      
      const response = await calendar.events.insert({
        calendarId: 'primary',
        requestBody: event,
        conferenceDataVersion: 1, // Required for Google Meet integration
      });

      this.logger.debug('[CALENDAR] Calendar event created successfully:', { 
        eventId: response.data.id,
        summary: response.data.summary
      });

      return response.data as CalendarEvent;
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to create calendar event:', error);
      
      // Check for authentication errors and provide helpful messages
      if (error.message?.includes('invalid_grant') || error.message?.includes('invalid_token')) {
        throw new Error('Authentication failed. Please re-authenticate with Google.');
      }
      
      if (error.message?.includes('No Google tokens found')) {
        throw new Error('Google credentials not found. Please authenticate with Google first.');
      }
      
      throw error;
    }
  }

  async listEvents(userId: string, options?: any): Promise<any[]> {
    try {
      this.logger.debug('[CALENDAR] Listing calendar events for user:', { userId });

      const calendar = await this.getCalendarClient(userId);
      
      const response = await calendar.events.list({
        calendarId: 'primary',
        ...options,
      });

      this.logger.debug('[CALENDAR] Calendar events retrieved:', { 
        count: response.data.items?.length || 0 
      });

      return response.data.items || [];
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to list calendar events:', error);
      throw error;
    }
  }

  async getEvent(userId: string, eventId: string): Promise<CalendarEvent | null> {
    try {
      this.logger.debug('[CALENDAR] Getting calendar event:', { userId, eventId });

      const calendar = await this.getCalendarClient(userId);
      
      const response = await calendar.events.get({
        calendarId: 'primary',
        eventId: eventId,
      });

      this.logger.debug('[CALENDAR] Calendar event retrieved:', { 
        eventId: response.data.id,
        summary: response.data.summary
      });

      return response.data as CalendarEvent;
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to get calendar event:', error);
      
      if (error.status === 404) {
        return null;
      }
      
      throw error;
    }
  }

  async updateEvent(userId: string, eventId: string, event: Partial<CalendarEvent>): Promise<CalendarEvent> {
    try {
      this.logger.debug('[CALENDAR] Updating calendar event:', { userId, eventId });

      const calendar = await this.getCalendarClient(userId);
      
      const response = await calendar.events.update({
        calendarId: 'primary',
        eventId: eventId,
        requestBody: event,
        conferenceDataVersion: 1, // Required for Google Meet integration
      });

      this.logger.debug('[CALENDAR] Calendar event updated successfully:', { 
        eventId: response.data.id,
        summary: response.data.summary
      });

      return response.data as CalendarEvent;
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to update calendar event:', error);
      throw error;
    }
  }

  async deleteEvent(userId: string, eventId: string): Promise<void> {
    try {
      this.logger.debug('[CALENDAR] Deleting calendar event:', { userId, eventId });

      const calendar = await this.getCalendarClient(userId);
      
      await calendar.events.delete({
        calendarId: 'primary',
        eventId: eventId,
      });

      this.logger.debug('[CALENDAR] Calendar event deleted successfully:', { eventId });
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to delete calendar event:', error);
      throw error;
    }
  }

  async getFreeBusy(userId: string, options: any): Promise<any> {
    try {
      this.logger.debug('[CALENDAR] Getting free/busy information:', { userId });

      const calendar = await this.getCalendarClient(userId);
      
      const response = await calendar.freebusy.query({
        requestBody: {
          timeMin: options.timeMin,
          timeMax: options.timeMax,
          items: options.items || [{ id: 'primary' }],
        },
      });

      this.logger.debug('[CALENDAR] Free/busy information retrieved:', { 
        calendarsCount: Object.keys(response.data.calendars || {}).length 
      });

      return response.data;
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to get free/busy information:', error);
      throw error;
    }
  }

  async findAvailableSlot(duration: number, timeMin?: string, timeMax?: string): Promise<{ start: string; end: string } | null> {
    try {
      this.logger.debug('[CALENDAR] Finding available slot:', { duration, timeMin, timeMax });

      // For now, return a simple available slot
      // In a full implementation, this would check against actual calendar events
      const now = new Date();
      const startTime = new Date(timeMin || now);
      const endTime = new Date(startTime.getTime() + duration * 60 * 1000);

      return {
        start: startTime.toISOString(),
        end: endTime.toISOString(),
      };
    } catch (error) {
      this.logger.error('[CALENDAR] Failed to find available slot:', error);
      throw error;
    }
  }
}