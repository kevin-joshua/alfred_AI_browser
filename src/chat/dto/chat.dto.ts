import { IsString, IsNotEmpty, IsEmail, IsOptional, IsUUID, ValidateIf, IsBoolean } from 'class-validator';
import { Transform } from 'class-transformer';

export class ChatRequestDto {
  @ValidateIf(o => !o.userId)
  @IsString()
  @IsEmail()
  @Transform(({ value }) => value?.toLowerCase?.())
  email?: string;

  @ValidateIf(o => !o.email)
  @IsString()
  @IsUUID()
  userId?: string;

  @IsString()
  @IsNotEmpty()
  message: string;

  @IsString()
  @IsOptional()
  conversationId?: string;

  @IsOptional()
  confirmationData?: any;

  @IsBoolean()
  @IsOptional()
  requiresConfirmation?: boolean;
}

export class EmailDto {
  @IsString()
  @IsNotEmpty()
  to: string;

  @IsString()
  @IsNotEmpty()
  subject: string;

  @IsString()
  @IsNotEmpty()
  body: string;

  @IsString({ each: true })
  @IsOptional()
  cc?: string[];

  @IsString({ each: true })
  @IsOptional()
  bcc?: string[];
}

export class CalendarEventDto {
  @IsString()
  @IsNotEmpty()
  summary: string;

  @IsNotEmpty()
  start: {
    dateTime: string;
    timeZone: string;
  };

  @IsNotEmpty()
  end: {
    dateTime: string;
    timeZone: string;
  };

  @IsString()
  @IsOptional()
  description?: string;

  @IsString()
  @IsOptional()
  location?: string;

  @IsOptional()
  attendees?: { email: string }[];
}

export class ChatResponseDto {
  response: string;
  preview?: any;
  confirmationRequired?: boolean;
  confirmationData?: any;
  workflowId?: string;
  stepId?: string;
  stepIndex?: number;
  totalSteps?: number;
  messageType?: string;
  isStepCompletion?: boolean;
  isWorkflowComplete?: boolean;
  
  // Legacy fields for backward compatibility (required by existing code)
  type?: string;
  intent?: string;
  action?: string;
  success?: boolean;
  email?: any;
  calendar?: any;
  emails?: any[];
  document?: any;
  data?: any;
  updated?: boolean;
  stepFailed?: boolean;
  
  // New fields for enhanced workflow management
  workflowMessageType?: 'persistent' | 'disappearing' | 'status' | 'step_completion';
  disappearAfterMs?: number;
  workflowLinks?: Array<{
    url: string;
    title: string;
    type: 'document' | 'spreadsheet' | 'presentation' | 'other';
    description?: string;
  }>;
}

// Alternative DTO for backward compatibility with original backend
export class ChatDto {
  @IsString()
  @IsNotEmpty()
  message!: string;

  @IsUUID()
  @IsOptional()
  userId?: string;

  @IsEmail()
  @IsOptional()
  email?: string;
} 