import { Injectable } from '@nestjs/common';
import { BaseAgent } from '../base/base.agent';
import { AgentCapability, AgentTask, AgentResult } from '../types/agent.types';
import { CalendarAPIService as CalendarService } from '../../core/calendar/calendar.service';
import { CalendarService as CalendarAutomationService } from '../../automations/calendar.service';

@Injectable()
export class CalendarAgent extends BaseAgent {
  constructor(
    private readonly calendarService: CalendarService,
    private readonly calendarAutomation: CalendarAutomationService,
  ) {
    super(
      'calendar-agent',
      'Calendar Agent',
      'Handles all calendar-related operations',
      [
        AgentCapability.CALENDAR_CREATE,
        AgentCapability.CALENDAR_UPDATE,
        AgentCapability.CALENDAR_DELETE,
        AgentCapability.CALENDAR_LIST,
        AgentCapability.CALENDAR_FIND_TIME,
      ]
    );
  }

  protected async performTask(task: AgentTask): Promise<AgentResult> {
    try {
      switch (task.type) {
        case AgentCapability.CALENDAR_CREATE:
          return await this.createEvent(task);
        
        case AgentCapability.CALENDAR_UPDATE:
          return await this.updateEvent(task);
        
        case AgentCapability.CALENDAR_DELETE:
          return await this.deleteEvent(task);
        
        case AgentCapability.CALENDAR_LIST:
          return await this.listEvents(task);
        
        case AgentCapability.CALENDAR_FIND_TIME:
          return await this.findAvailableTime(task);
        
        default:
          return this.createErrorResult(task.id, `Unsupported calendar operation: ${task.type}`);
      }
    } catch (error) {
      this.logger.error(`Error in CalendarAgent:`, error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  private async createEvent(task: AgentTask): Promise<AgentResult> {
    const { summary, description, startTime, endTime, attendees, location } = task.input;
    const { userId } = task.context;

    const eventData = {
      summary,
      description,
      start: {
        dateTime: startTime,
        timeZone: 'Asia/Kolkata', // Should be configurable
      },
      end: {
        dateTime: endTime,
        timeZone: 'Asia/Kolkata',
      },
      attendees: attendees?.map((email: string) => ({ email })),
      location,
    };

    const preview = {
      summary,
      description,
      startTime: new Date(startTime).toLocaleString(),
      endTime: new Date(endTime).toLocaleString(),
      attendees,
      location,
    };

    return this.createSuccessResult(
      task.id,
      { eventData, preview },
      undefined,
      {
        message: 'Would you like to create this calendar event?',
        preview,
        action: 'confirm_create_event',
      }
    );
  }

  private async updateEvent(task: AgentTask): Promise<AgentResult> {
    const { eventId, updates } = task.input;
    const { userId } = task.context;

    // Get existing event
    const existingEvent = await this.calendarService.getEvent(userId, eventId);
    
    // Merge updates
    const updatedEvent = {
      ...existingEvent,
      ...updates,
      start: updates.startTime ? {
        dateTime: updates.startTime,
        timeZone: existingEvent.start.timeZone || 'America/Los_Angeles',
      } : existingEvent.start,
      end: updates.endTime ? {
        dateTime: updates.endTime,
        timeZone: existingEvent.end.timeZone || 'America/Los_Angeles',
      } : existingEvent.end,
    };

    const preview = {
      eventId,
      original: {
        summary: existingEvent.summary,
        start: existingEvent.start.dateTime,
        end: existingEvent.end.dateTime,
      },
      updated: {
        summary: updatedEvent.summary,
        start: updatedEvent.start.dateTime,
        end: updatedEvent.end.dateTime,
      },
    };

    return this.createSuccessResult(
      task.id,
      { updatedEvent, preview },
      undefined,
      {
        message: 'Would you like to update this calendar event?',
        preview,
        action: 'confirm_update_event',
      }
    );
  }

  private async deleteEvent(task: AgentTask): Promise<AgentResult> {
    const { eventId } = task.input;
    const { userId } = task.context;

    // Get event details for confirmation
    const event = await this.calendarService.getEvent(userId, eventId);
    
    const preview = {
      eventId,
      summary: event.summary,
      start: event.start.dateTime,
      end: event.end.dateTime,
    };

    return this.createSuccessResult(
      task.id,
      { event, preview },
      undefined,
      {
        message: 'Would you like to delete this calendar event?',
        preview,
        action: 'confirm_delete_event',
      }
    );
  }

  private async listEvents(task: AgentTask): Promise<AgentResult> {
    const { timeMin, timeMax, maxResults = 10 } = task.input;
    const { userId } = task.context;

    const events = await this.calendarService.listEvents(userId, {
      timeMin: timeMin || new Date().toISOString(),
      timeMax: timeMax || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      maxResults,
      singleEvents: true,
      orderBy: 'startTime',
    });

    const formattedEvents = events.map((event: any) => ({
      id: event.id,
      summary: event.summary,
      start: event.start?.dateTime || event.start?.date,
      end: event.end?.dateTime || event.end?.date,
      location: event.location,
      attendees: event.attendees?.map((a: any) => a.email),
    }));

    return this.createSuccessResult(task.id, { 
      events: formattedEvents,
      count: formattedEvents.length 
    });
  }

  private async findAvailableTime(task: AgentTask): Promise<AgentResult> {
    const { duration, timeMin, timeMax, attendees } = task.input;
    const { userId } = task.context;

    // Get busy times for the user
    const freeBusy = await this.calendarService.getFreeBusy(userId, {
      timeMin: timeMin || new Date().toISOString(),
      timeMax: timeMax || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      items: [{ id: 'primary' }, ...(attendees || []).map((email: string) => ({ id: email }))],
    });

    // Find available slots
    const availableSlots = this.findAvailableSlots(
      freeBusy,
      duration || 60, // Default 60 minutes
      new Date(timeMin || Date.now()),
      new Date(timeMax || Date.now() + 7 * 24 * 60 * 60 * 1000)
    );

    return this.createSuccessResult(task.id, { 
      availableSlots,
      duration,
      searchRange: { timeMin, timeMax },
    });
  }

  private findAvailableSlots(
    freeBusy: any,
    durationMinutes: number,
    startDate: Date,
    endDate: Date
  ): any[] {
    const slots: any[] = [];
    const busyPeriods: any[] = [];

    // Collect all busy periods
    Object.values(freeBusy.calendars).forEach((calendar: any) => {
      if (calendar.busy) {
        busyPeriods.push(...calendar.busy);
      }
    });

    // Sort busy periods by start time
    busyPeriods.sort((a, b) => 
      new Date(a.start).getTime() - new Date(b.start).getTime()
    );

    // Find gaps between busy periods
    let currentTime = startDate;
    
    for (const busy of busyPeriods) {
      const busyStart = new Date(busy.start);
      const busyEnd = new Date(busy.end);
      
      // Check if there's a gap before this busy period
      const gapMinutes = (busyStart.getTime() - currentTime.getTime()) / (1000 * 60);
      
      if (gapMinutes >= durationMinutes) {
        slots.push({
          start: currentTime.toISOString(),
          end: new Date(currentTime.getTime() + durationMinutes * 60 * 1000).toISOString(),
          duration: durationMinutes,
        });
      }
      
      // Move current time to end of busy period
      currentTime = busyEnd > currentTime ? busyEnd : currentTime;
    }
    
    // Check if there's time after the last busy period
    const finalGapMinutes = (endDate.getTime() - currentTime.getTime()) / (1000 * 60);
    if (finalGapMinutes >= durationMinutes) {
      slots.push({
        start: currentTime.toISOString(),
        end: new Date(currentTime.getTime() + durationMinutes * 60 * 1000).toISOString(),
        duration: durationMinutes,
      });
    }
    
    return slots.slice(0, 5); // Return top 5 slots
  }
}