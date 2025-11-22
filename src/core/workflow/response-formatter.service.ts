import { Injectable } from '@nestjs/common';

export interface FormattedResponse {
  success: boolean;
  type?: 'email' | 'document' | 'spreadsheet' | 'presentation' | 'calendar' | 'chat';
  response?: string;
  result?: {
    output: string;
    action?: string;
    data?: any;
  };
  confirmationRequired?: boolean;
  confirmationData?: any;
  preview?: any;
  workflowId?: string;
  mode?: 'single-agent' | 'multi-agent';
  error?: string;
}

@Injectable()
export class ResponseFormatterService {
  formatResponse(data: any): FormattedResponse {
    // Ensure consistent response format
    const response: FormattedResponse = {
      success: data.success ?? true,
    };

    // Add type if present
    if (data.type) {
      response.type = data.type;
    }

    // Format response message
    if (data.response) {
      response.response = this.cleanMessage(data.response);
    }

    // Format result
    if (data.result) {
      response.result = {
        output: this.cleanMessage(data.result.output || data.result),
        action: data.result.action,
        data: data.result.data,
      };
    }

    // Handle confirmation
    if (data.confirmationRequired) {
      response.confirmationRequired = true;
      response.confirmationData = this.formatConfirmationData(data.confirmationData);
      response.preview = data.preview || this.generatePreview(data.confirmationData);
    }

    // Add workflow info
    if (data.workflowId) {
      response.workflowId = data.workflowId;
    }

    if (data.mode) {
      response.mode = data.mode;
    }

    // Handle errors
    if (!data.success && data.error) {
      response.error = data.error;
    }

    return response;
  }

  private cleanMessage(message: string): string {
    if (!message) return '';

    // Remove duplicate content
    const lines = message.split('\n');
    const uniqueLines = [];
    const seen = new Set();

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        uniqueLines.push(line);
      }
    }

    return uniqueLines.join('\n').trim();
  }

  private formatConfirmationData(data: any): any {
    if (!data) return null;

    return {
      workflowId: data.workflowId,
      stepId: data.stepId,
      action: data.action,
      stepNumber: data.stepNumber,
      totalSteps: data.totalSteps,
      content: data.content,
      preview: data.preview,
    };
  }

  private generatePreview(confirmationData: any): any {
    if (!confirmationData) return null;

    const preview: any = {
      type: confirmationData.type || this.inferType(confirmationData.action),
      action: this.formatAction(confirmationData.action),
    };

    // Add type-specific preview details
    switch (preview.type) {
      case 'document':
        preview.details = {
          title: confirmationData.content?.title || 'New Document',
          content: confirmationData.content?.content || 'Document content will be generated',
        };
        preview.confirmMessage = `Create document "${preview.details.title}"?`;
        break;

      case 'email':
        preview.details = {
          to: confirmationData.content?.to || confirmationData.content?.recipient,
          subject: confirmationData.content?.subject || 'Email',
          body: this.truncateText(confirmationData.content?.body || '', 200),
        };
        preview.confirmMessage = `Send email to ${preview.details.to}?`;
        break;

      case 'calendar':
        preview.details = {
          title: confirmationData.content?.title || confirmationData.content?.summary,
          date: confirmationData.content?.date || confirmationData.content?.start,
          duration: confirmationData.content?.duration || '1 hour',
          attendees: confirmationData.content?.attendees,
        };
        preview.confirmMessage = `Create calendar event "${preview.details.title}"?`;
        break;

      case 'spreadsheet':
        preview.details = {
          title: confirmationData.content?.title || 'New Spreadsheet',
          sheets: confirmationData.content?.sheets || ['Sheet1'],
          data: confirmationData.content?.data,
        };
        preview.confirmMessage = `Create spreadsheet "${preview.details.title}"?`;
        break;

      case 'presentation':
        preview.details = {
          title: confirmationData.content?.title || 'New Presentation',
          slides: confirmationData.content?.slides?.length || 1,
          theme: confirmationData.content?.theme || 'default',
        };
        preview.confirmMessage = `Create presentation "${preview.details.title}"?`;
        break;

      default:
        preview.details = confirmationData.content;
        preview.confirmMessage = `Perform ${preview.action}?`;
    }

    return preview;
  }

  private inferType(action: string): string {
    if (!action) return 'chat';

    const actionLower = action.toLowerCase();
    
    if (actionLower.includes('email') || actionLower.includes('mail')) {
      return 'email';
    }
    if (actionLower.includes('doc') || actionLower.includes('document')) {
      return 'document';
    }
    if (actionLower.includes('calendar') || actionLower.includes('event') || actionLower.includes('meeting')) {
      return 'calendar';
    }
    if (actionLower.includes('sheet') || actionLower.includes('spreadsheet')) {
      return 'spreadsheet';
    }
    if (actionLower.includes('slide') || actionLower.includes('presentation')) {
      return 'presentation';
    }

    return 'chat';
  }

  private formatAction(action: string): string {
    if (!action) return 'Perform action';

    // Convert snake_case or camelCase to readable format
    return action
      .replace(/_/g, ' ')
      .replace(/([A-Z])/g, ' $1')
      .trim()
      .split(' ')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');
  }

  private truncateText(text: string, maxLength: number): string {
    if (!text || text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '...';
  }

  formatError(error: any): FormattedResponse {
    return {
      success: false,
      response: 'I apologize, but I encountered an issue processing your request. Please try again.',
      error: error.message || 'Unknown error occurred',
    };
  }

  formatEmailSummary(emails: any[]): string {
    if (!emails || emails.length === 0) {
      return 'No emails found matching your criteria.';
    }

    const summary = emails.map((email, index) => {
      return `${index + 1}. **${email.subject || 'No Subject'}**
   From: ${email.from}
   Date: ${email.date}
   ${email.snippet || ''}`;
    }).join('\n\n');

    return `Found ${emails.length} email${emails.length > 1 ? 's' : ''}:\n\n${summary}`;
  }

  formatDocumentCreated(doc: any): string {
    return `Document "${doc.title}" has been created successfully.\n\nDocument ID: ${doc.id}\nYou can view it at: ${doc.url}`;
  }

  formatCalendarEventCreated(event: any): string {
    return `Calendar event "${event.summary}" has been created for ${event.start}.\n\nEvent ID: ${event.id}`;
  }

  formatWorkflowComplete(steps: any[]): string {
    const summary = steps.map((step, index) => {
      return `✓ Step ${index + 1}: ${step.action} - ${step.status}`;
    }).join('\n');

    return `Workflow completed successfully!\n\n${summary}`;
  }
}