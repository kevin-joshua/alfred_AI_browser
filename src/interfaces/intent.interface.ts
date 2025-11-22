export type IntentType =
  | 'CHAT'
  | 'EMAIL'
  | 'EMAIL.SEND'
  | 'EMAIL.DRAFT'
  | 'EMAIL.REPLY'
  | 'EMAIL.FORWARD'
  | 'EMAIL.SUMMARIZE'
  | 'EMAIL.QUERY'
  | 'EMAIL.SEARCH'
  | 'CALENDAR'
  | 'CALENDAR.CREATE'
  | 'CALENDAR.UPDATE'
  | 'CALENDAR.DELETE'
  | 'CALENDAR.LIST'
  | 'CALENDAR.FIND_TIME'
  | 'CALENDAR.MEET'
  | 'CALENDAR.MEET.CREATE'
  | 'CALENDAR.MEET.SCHEDULE'
  | 'CALENDAR.MEET.DETAILS'
  | 'DOCS'
  | 'DOCS.CREATE'
  | 'DOCS.UPDATE'
  | 'DOCS.READ'
  | 'SHEETS'
  | 'SHEETS.CREATE'
  | 'SHEETS.UPDATE'
  | 'SHEETS.READ'
  | 'SLIDES'
  | 'SLIDES.CREATE'
  | 'SLIDES.UPDATE'
  | 'SLIDES.READ'
  | 'UNKNOWN';

export interface Intent {
  type: IntentType;
  confidence: number;
  parameters: Record<string, any>;
  originalInput: string;
  rawIntent?: string;
}

export interface IntentValidationResult {
  isValid: boolean;
  missingParameters?: string[];
  message?: string;
} 