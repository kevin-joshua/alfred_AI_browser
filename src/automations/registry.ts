import { Injectable } from '@nestjs/common';
import { EmailService } from './email.service';
import { CalendarService } from './calendar.service';
import { ChatService } from './chat.service';
import { DocsAutomationService } from './docs.service';
import { SheetsAutomationService } from './sheets.service';
import { SlidesAutomationService } from './slides.service';
import { IntentType } from '../interfaces/intent.interface';

@Injectable()
export class AutomationRegistry {
  private emailService: EmailService;
  private calendarService: CalendarService;
  private chatService: ChatService;
  private docsService: DocsAutomationService;
  private sheetsService: SheetsAutomationService;
  private slidesService: SlidesAutomationService;

  constructor(
    emailService: EmailService,
    calendarService: CalendarService,
    chatService: ChatService,
    docsService: DocsAutomationService,
    sheetsService: SheetsAutomationService,
    slidesService: SlidesAutomationService,
  ) {
    this.emailService = emailService;
    this.calendarService = calendarService;
    this.chatService = chatService;
    this.docsService = docsService;
    this.sheetsService = sheetsService;
    this.slidesService = slidesService;
  }

  // Public getter methods for accessing services
  getEmailService(): EmailService {
    return this.emailService;
  }

  getCalendarService(): CalendarService {
    return this.calendarService;
  }

  getChatService(): ChatService {
    return this.chatService;
  }

  getDocsService(): DocsAutomationService {
    return this.docsService;
  }

  getSheetsService(): SheetsAutomationService {
    return this.sheetsService;
  }

  getSlidesService(): SlidesAutomationService {
    return this.slidesService;
  }

  getHandler(intentType: IntentType): { service: any; method: string } {
    switch (intentType) {
      // Email intents
      case 'EMAIL':
      case 'EMAIL.SEND':
        return {
          service: this.emailService,
          method: 'sendDirectEmail',
        };
      case 'EMAIL.DRAFT':
        return {
          service: this.emailService,
          method: 'draftEmail',
        };
      case 'EMAIL.REPLY':
        return {
          service: this.emailService,
          method: 'replyEmail',
        };
      case 'EMAIL.FORWARD':
        return {
          service: this.emailService,
          method: 'forwardEmail',
        };
      case 'EMAIL.SUMMARIZE':
        return {
          service: this.emailService,
          method: 'summarizeEmails',
        };
      case 'EMAIL.QUERY':
      case 'EMAIL.SEARCH':
        return {
          service: this.emailService,
          method: 'queryEmails',
        };
      
      // Calendar intents
      case 'CALENDAR':
      case 'CALENDAR.CREATE':
        return {
          service: this.calendarService,
          method: 'createEvent',
        };
      case 'CALENDAR.UPDATE':
        return {
          service: this.calendarService,
          method: 'updateEvent',
        };
      case 'CALENDAR.DELETE':
        return {
          service: this.calendarService,
          method: 'deleteEvent',
        };
      case 'CALENDAR.LIST':
        return {
          service: this.calendarService,
          method: 'listEvents',
        };
      case 'CALENDAR.FIND_TIME':
        return {
          service: this.calendarService,
          method: 'findAvailableTime',
        };
      case 'CALENDAR.MEET':
      case 'CALENDAR.MEET.CREATE':
        return {
          service: this.calendarService,
          method: 'createMeeting',
        };
      case 'CALENDAR.MEET.SCHEDULE':
        return {
          service: this.calendarService,
          method: 'scheduleMeetingWithMeet',
        };
      case 'CALENDAR.MEET.DETAILS':
        return {
          service: this.calendarService,
          method: 'getMeetingDetails',
        };
      
      // Docs intents
      case 'DOCS':
      case 'DOCS.CREATE':
        return {
          service: this.docsService,
          method: 'createDocument',
        };
      case 'DOCS.UPDATE':
        return {
          service: this.docsService,
          method: 'updateDocument',
        };
      case 'DOCS.READ':
        return {
          service: this.docsService,
          method: 'readDocument',
        };
      
      // Sheets intents
      case 'SHEETS':
      case 'SHEETS.CREATE':
        return {
          service: this.sheetsService,
          method: 'createSpreadsheet',
        };
      case 'SHEETS.UPDATE':
        return {
          service: this.sheetsService,
          method: 'updateSpreadsheet',
        };
      case 'SHEETS.READ':
        return {
          service: this.sheetsService,
          method: 'readSpreadsheet',
        };
      
      // Slides intents
      case 'SLIDES':
      case 'SLIDES.CREATE':
        return {
          service: this.slidesService,
          method: 'createPresentation',
        };
      case 'SLIDES.UPDATE':
        return {
          service: this.slidesService,
          method: 'updatePresentation',
        };
      case 'SLIDES.READ':
        return {
          service: this.slidesService,
          method: 'readPresentation',
        };
      
      // Chat intents
      case 'CHAT':
      case 'UNKNOWN':
      default:
        return {
          service: this.chatService,
          method: 'generateResponse',
        };
    }
  }
} 