import { Controller, Get, Post, Body, Param, Query, Logger } from '@nestjs/common';
import { InboxService } from './inbox.service';

@Controller('inbox')
export class InboxController {
  private readonly logger = new Logger(InboxController.name);

  constructor(private readonly inboxService: InboxService) {}

  @Get('calendar-events/:userId')
  async getUpcomingCalendarEvents(
    @Param('userId') userId: string,
    @Query('days') days: string = '7'
  ) {
    try {
      this.logger.debug(`[INBOX] Getting upcoming calendar events for user ${userId}, days: ${days}`);
      
      const events = await this.inboxService.getUpcomingCalendarEvents(userId, parseInt(days));
      
      return {
        success: true,
        data: {
          events,
          count: events.length,
          timeRange: `${days} days`
        }
      };
    } catch (error) {
      this.logger.error(`[INBOX] Error getting calendar events:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  @Get('unread-emails/:userId')
  async getUnreadEmails(
    @Param('userId') userId: string,
    @Query('maxResults') maxResults: string = '50',
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '20'
  ) {
    try {
      this.logger.debug(`[INBOX] Getting unread emails for user ${userId}, maxResults: ${maxResults}, page: ${page}, limit: ${limit}`);
      
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const maxResultsNum = parseInt(maxResults);
      
      const emails = await this.inboxService.getUnreadEmails(userId, maxResultsNum, pageNum, limitNum);
      
      return {
        success: true,
        data: {
          emails,
          count: emails.length,
          unreadCount: emails.filter(email => email.isUnread).length,
          pagination: {
            page: pageNum,
            limit: limitNum,
            hasMore: emails.length === limitNum
          }
        }
      };
    } catch (error) {
      this.logger.error(`[INBOX] Error getting unread emails:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  @Post('suggest-response')
  async suggestEmailResponse(
    @Body() body: {
      userId: string;
      emailId: string;
      emailContent: string;
      fromAddress: string;
      subject: string;
      userPrompt?: string;
    }
  ) {
    try {
      this.logger.debug(`[INBOX] Generating response suggestions for email ${body.emailId}`);
      
      const suggestions = await this.inboxService.generateResponseSuggestions(
        body.userId,
        body.emailContent,
        body.fromAddress,
        body.subject,
        body.userPrompt
      );
      
      return {
        success: true,
        data: {
          suggestions,
          count: suggestions.length
        }
      };
    } catch (error) {
      this.logger.error(`[INBOX] Error generating response suggestions:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  @Post('send-response')
  async sendEmailResponse(
    @Body() body: {
      userId: string;
      to: string;
      subject: string;
      content: string;
      originalEmailId?: string;
    }
  ) {
    try {
      this.logger.debug(`[INBOX] Sending email response from user ${body.userId} to ${body.to}`);
      
      const result = await this.inboxService.sendEmailResponse(
        body.userId,
        body.to,
        body.subject,
        body.content,
        body.originalEmailId
      );
      
      return {
        success: true,
        data: result
      };
    } catch (error) {
      this.logger.error(`[INBOX] Error sending email response:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  @Get('email-detail/:userId/:emailId')
  async getEmailDetail(
    @Param('userId') userId: string,
    @Param('emailId') emailId: string
  ) {
    try {
      this.logger.debug(`[INBOX] Getting email detail for ${emailId}`);
      
      const emailDetail = await this.inboxService.getEmailDetail(userId, emailId);
      
      return {
        success: true,
        data: emailDetail
      };
    } catch (error) {
      this.logger.error(`[INBOX] Error getting email detail:`, error);
      return {
        success: false,
        error: error.message
      };
    }
  }
}