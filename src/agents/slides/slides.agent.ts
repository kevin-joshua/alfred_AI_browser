import { Injectable } from '@nestjs/common';
import { BaseAgent } from '../base/base.agent';
import { AgentCapability, AgentTask, AgentResult } from '../types/agent.types';
import { SlidesService } from '../../core/slides/slides.service';
import { SlidesAutomationService } from '../../automations/slides.service';

@Injectable()
export class SlidesAgent extends BaseAgent {
  constructor(
    private readonly slidesService: SlidesService,
    private readonly slidesAutomation: SlidesAutomationService,
  ) {
    super(
      'slides-agent',
      'Slides Agent',
      'Handles all Google Slides operations',
      [
        AgentCapability.SLIDES_CREATE,
        AgentCapability.SLIDES_UPDATE,
        AgentCapability.SLIDES_READ,
      ]
    );
  }

  protected async performTask(task: AgentTask): Promise<AgentResult> {
    try {
      switch (task.type) {
        case AgentCapability.SLIDES_CREATE:
          return await this.createPresentation(task);
        
        case AgentCapability.SLIDES_UPDATE:
          return await this.updatePresentation(task);
        
        case AgentCapability.SLIDES_READ:
          return await this.readPresentation(task);
        
        default:
          return this.createErrorResult(task.id, `Unsupported slides operation: ${task.type}`);
      }
    } catch (error) {
      this.logger.error(`Error in SlidesAgent:`, error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  private async createPresentation(task: AgentTask): Promise<AgentResult> {
    const { title, slides } = task.input;
    const { userId } = task.context;

    const presentation = await this.slidesService.createPresentation(userId, {
      title: title || 'Untitled Presentation',
    });

    // Add slides if provided
    if (slides && slides.length > 0) {
      for (let i = 0; i < slides.length; i++) {
        const slide = slides[i];
        
        if (i === 0) {
          // Update the first slide that's created by default
          await this.updateSlideContent(userId, presentation.presentationId, 
            presentation.slides[0].objectId, slide);
        } else {
          // Create new slides
          const newSlide = await this.slidesService.createSlide(userId, presentation.presentationId);
          await this.updateSlideContent(userId, presentation.presentationId, 
            newSlide.objectId, slide);
        }
      }
    }

    const preview = {
      presentationId: presentation.presentationId,
      title: presentation.title,
      url: `https://docs.google.com/presentation/d/${presentation.presentationId}/edit`,
      slideCount: slides ? slides.length : 1,
    };

    return this.createSuccessResult(
      task.id,
      { presentation, preview },
      undefined,
      {
        message: 'Would you like to create this presentation?',
        preview,
        action: 'confirm_create_slides',
      }
    );
  }

  private async updatePresentation(task: AgentTask): Promise<AgentResult> {
    const { presentationId, updates } = task.input;
    const { userId } = task.context;

    const presentation = await this.slidesService.getPresentation(userId, presentationId);
    
    // Handle different types of updates
    if (updates.title) {
      await this.slidesService.updatePresentation(userId, presentationId, {
        requests: [{
          updatePresentationProperties: {
            presentationProperties: {
              title: updates.title,
            },
            fields: 'title',
          },
        }],
      });
    }

    if (updates.slides) {
      for (const slideUpdate of updates.slides) {
        await this.updateSlideContent(userId, presentationId, slideUpdate.slideId, slideUpdate);
      }
    }

    const preview = {
      presentationId,
      title: updates.title || presentation.title,
      url: `https://docs.google.com/presentation/d/${presentationId}/edit`,
      updatedSlides: updates.slides ? updates.slides.length : 0,
    };

    return this.createSuccessResult(
      task.id,
      { presentation, preview },
      undefined,
      {
        message: 'Would you like to update this presentation?',
        preview,
        action: 'confirm_update_slides',
      }
    );
  }

  private async readPresentation(task: AgentTask): Promise<AgentResult> {
    const { presentationId } = task.input;
    const { userId } = task.context;

    const presentation = await this.slidesService.getPresentation(userId, presentationId);
    
    const slides = presentation.slides.map((slide: any) => ({
      slideId: slide.objectId,
      title: this.extractSlideTitle(slide),
      content: this.extractSlideContent(slide),
    }));

    return this.createSuccessResult(task.id, {
      presentationId,
      title: presentation.title,
      slides,
      slideCount: slides.length,
      url: `https://docs.google.com/presentation/d/${presentationId}/edit`,
    });
  }

  private async updateSlideContent(
    userId: string,
    presentationId: string,
    slideId: string,
    slideData: any
  ): Promise<void> {
    const requests: any[] = [];

    if (slideData.title) {
      requests.push({
        insertText: {
          objectId: slideId,
          text: slideData.title,
          insertionIndex: 0,
        },
      });
    }

    if (slideData.content) {
      requests.push({
        insertText: {
          objectId: slideId,
          text: slideData.content,
          insertionIndex: slideData.title ? slideData.title.length : 0,
        },
      });
    }

    if (requests.length > 0) {
      await this.slidesService.updatePresentation(userId, presentationId, { requests });
    }
  }

  private extractSlideTitle(slide: any): string {
    const titleElement = slide.pageElements?.find((element: any) => 
      element.shape?.placeholder?.type === 'TITLE'
    );
    
    if (titleElement?.shape?.text?.textElements) {
      return titleElement.shape.text.textElements
        .map((elem: any) => elem.textRun?.content || '')
        .join('')
        .trim();
    }
    
    return '';
  }

  private extractSlideContent(slide: any): string {
    const contentElements = slide.pageElements?.filter((element: any) => 
      element.shape?.placeholder?.type === 'BODY' || 
      element.shape?.placeholder?.type === 'SUBTITLE'
    );
    
    if (contentElements && contentElements.length > 0) {
      return contentElements
        .map((element: any) => {
          if (element.shape?.text?.textElements) {
            return element.shape.text.textElements
              .map((elem: any) => elem.textRun?.content || '')
              .join('')
              .trim();
          }
          return '';
        })
        .filter(text => text.length > 0)
        .join('\n\n');
    }
    
    return '';
  }
}