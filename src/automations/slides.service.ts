import { Injectable, Logger } from '@nestjs/common';
import { AIService } from '../ai/ai.service';
import { SlidesService } from '../core/slides/slides.service';

@Injectable()
export class SlidesAutomationService {
  private readonly logger = new Logger(SlidesAutomationService.name);

  constructor(
    private readonly aiService: AIService,
    private readonly slidesService: SlidesService,
  ) {}

  /** Create a new Google Presentation */
  async createPresentation(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      if (!userId) {
        throw new Error('User ID required for creating presentations');
      }

      // Generate presentation content using AI
      const presentationContent = await this.aiService.generatePresentationContent(prompt, context);
      
      // Create presentation
      const result = await this.slidesService.createPresentation(userId, {
        title: presentationContent.title,
      });
      
      // Add initial slides with content if available
      if (presentationContent.slides && presentationContent.slides.length > 0) {
        await this.addSlidesWithContent(userId, result.presentationId, presentationContent.slides);
      }
      
      const presentationUrl = `https://docs.google.com/presentation/d/${result.presentationId}/edit`;
      return JSON.stringify({
        type: 'slides.create',
        success: true,
        data: {
          presentationId: result.presentationId,
          title: presentationContent.title,
          url: presentationUrl
        },
        message: `Google Presentation created successfully, master`
      });
    } catch (error) {
      this.logger.error('[SLIDES] Failed to create presentation:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'slides.create',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      // Check for missing tokens
      if (error.message?.includes('No Google tokens found')) {
        return JSON.stringify({
          type: 'slides.create',
          success: false,
          message: `Google credentials not found, master. Please authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'slides.create',
        success: false,
        message: `Failed to create presentation, master: ${error.message}`
      });
    }
  }

  /** Update an existing Google Presentation */
  async updatePresentation(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      const presentationId = parameters?.presentationId;
      const slideId = parameters?.slideId;
      
      if (!userId) {
        throw new Error('User ID required for updating presentations');
      }
      
      if (!presentationId) {
        return JSON.stringify({
          type: 'slides.update',
          success: false,
          message: `I need the presentation ID to update a Google Presentation, master. Please provide the presentation ID or URL.`
        });
      }

      // Generate new content using AI
      const newContent = await this.aiService.generateSlideContent(prompt, context);
      
      // Update presentation
      await this.slidesService.updatePresentation(userId, presentationId, {
        requests: [{
          insertText: {
            objectId: slideId,
            text: newContent,
            insertionIndex: 0,
          },
        }],
      });
      
      return JSON.stringify({
        type: 'slides.update',
        success: true,
        data: {
          presentationId: presentationId,
          slideId: slideId
        },
        message: `Google Presentation updated successfully, master`
      });
    } catch (error) {
      this.logger.error('[SLIDES] Failed to update presentation:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'slides.update',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'slides.update',
        success: false,
        message: `Failed to update presentation, master: ${error.message}`
      });
    }
  }

  /** Read a Google Presentation */
  async readPresentation(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      const presentationId = parameters?.presentationId;
      
      if (!userId) {
        throw new Error('User ID required for reading presentations');
      }
      
      if (!presentationId) {
        return JSON.stringify({
          type: 'slides.read',
          success: false,
          message: `I need the presentation ID to read a Google Presentation, master. Please provide the presentation ID or URL.`
        });
      }

      // Get presentation info
      const presentation = await this.slidesService.getPresentation(presentationId, userId);
      
      return JSON.stringify({
        type: 'slides.read',
        success: true,
        data: {
          presentationId: presentationId,
          title: presentation.title,
          slideCount: presentation.slideCount
        },
        message: `Google Presentation read successfully, master`
      });
    } catch (error) {
      this.logger.error('[SLIDES] Failed to read presentation:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'slides.read',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'slides.read',
        success: false,
        message: `Failed to read presentation, master: ${error.message}`
      });
    }
  }

  /** Generate a general response for slides-related queries */
  async generateResponse(prompt: string, context?: string): Promise<string> {
    return `I can help you with Google Slides automation, Master Baid:
    
• **Create Presentations**: "Create a presentation about our project results"
• **Update Presentations**: "Update presentation [ID] with new slide content..."
• **Read Presentations**: "Tell me about presentation [ID]"
• **Add Slides**: Generate new slides with specific content

For your request: "${prompt}"

Could you please be more specific about what you'd like me to help you with? For example:
- "Create a presentation about our quarterly results"
- "Update presentation 1ABC2D3E with new project timeline"
- "Tell me about presentation 1ABC2D3E"

How may I assist you with Google Slides, Master Baid?`;
  }

  /** Add slides with formatted content to presentation */
  private async addSlidesWithContent(userId: string, presentationId: string, slides: any[]): Promise<void> {
    try {
      const requests = [];
      
      for (let i = 0; i < slides.length; i++) {
        const slide = slides[i];
        
        // Create slide
        const slideRequest = {
          createSlide: {
            objectId: `slide_${i + 1}`,
            insertionIndex: i + 1,
            slideLayoutReference: {
              predefinedLayout: 'TITLE_AND_BODY',
            },
          },
        };
        
        requests.push(slideRequest);
        
        // Add title if available
        if (slide.title) {
          requests.push({
            insertText: {
              objectId: `slide_${i + 1}`,
              text: slide.title,
              insertionIndex: 0,
            },
          });
        }
        
        // Add content if available
        if (slide.content) {
          const formattedContent = this.formatSlideContent(slide.content);
          requests.push({
            insertText: {
              objectId: `slide_${i + 1}`,
              text: formattedContent,
              insertionIndex: 0,
            },
          });
        }
      }
      
      if (requests.length > 0) {
        await this.slidesService.updatePresentation(userId, presentationId, {
          requests: requests,
        });
      }
    } catch (error) {
      this.logger.warn('[SLIDES] Failed to add slides with content:', error);
    }
  }

  /** Format slide content for better presentation */
  private formatSlideContent(content: string): string {
    // Convert markdown-style formatting to plain text suitable for slides
    let formatted = content
      .replace(/^# (.+)$/gm, '$1') // Remove heading markers
      .replace(/^## (.+)$/gm, '$1')
      .replace(/^### (.+)$/gm, '$1')
      .replace(/\*\*(.+?)\*\*/g, '$1') // Remove bold markers
      .replace(/\*(.+?)\*/g, '$1') // Remove italic markers
      .replace(/^- (.+)$/gm, '• $1') // Convert dashes to bullets
      .replace(/^• • /gm, '  • ') // Indent sub-bullets
      .trim();
    
    // Ensure proper spacing
    formatted = formatted.replace(/\n\n+/g, '\n\n');
    
    return formatted;
  }
} 