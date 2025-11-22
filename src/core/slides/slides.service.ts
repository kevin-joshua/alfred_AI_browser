import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google } from 'googleapis';
import { AuthService } from '../../auth/auth.service';
import { SupabaseService } from '../../supabase/supabase.service';

export interface PresentationContent {
  title: string;
  slides?: Array<{
    title: string;
    content: string;
  }>;
}

@Injectable()
export class SlidesService {
  private readonly logger = new Logger(SlidesService.name);

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private supabaseService: SupabaseService,
  ) {}

  private async getSlidesClient(userId: string): Promise<any> {
    try {
      const tokens = await this.supabaseService.getUserTokens(userId);
      
      if (!tokens) {
        throw new Error('No Google tokens found for user. Please re-authenticate.');
      }

      const authClient = this.authService.getAuthenticatedClient(tokens);
      const slides = google.slides({ version: 'v1', auth: authClient });
      
      return slides;
    } catch (error) {
      this.logger.error('[SLIDES] Failed to create Slides client:', error);
      throw error;
    }
  }

  async createPresentation(userId: string, presentationData: { title: string }): Promise<{ presentationId: string; title: string; slides: Array<{ objectId: string }> }> {
    try {
      const slides = await this.getSlidesClient(userId);
      
      const response = await slides.presentations.create({
        requestBody: {
          title: presentationData.title,
        },
      });
      
      return {
        presentationId: response.data.presentationId,
        title: response.data.title,
        slides: response.data.slides || [],
      };
    } catch (error) {
      this.logger.error('[SLIDES] Failed to create presentation:', error);
      throw error;
    }
  }

  async updatePresentation(userId: string, presentationId: string, updateData: { requests: any[] }): Promise<any> {
    try {
      const slides = await this.getSlidesClient(userId);
      
      const response = await slides.presentations.batchUpdate({
        presentationId: presentationId,
        requestBody: {
          requests: updateData.requests,
        },
      });
      
      return response.data;
    } catch (error) {
      this.logger.error('[SLIDES] Failed to update presentation:', error);
      throw error;
    }
  }

  async getPresentation(userId: string, presentationId: string): Promise<{ title: string; slideCount: number; slides: Array<any> }> {
    try {
      const slides = await this.getSlidesClient(userId);
      
      const response = await slides.presentations.get({
        presentationId: presentationId,
      });
      
      return {
        title: response.data.title,
        slideCount: response.data.slides?.length || 0,
        slides: response.data.slides || [],
      };
    } catch (error) {
      this.logger.error('[SLIDES] Failed to get presentation:', error);
      throw error;
    }
  }

  async createSlide(userId: string, presentationId: string): Promise<{ objectId: string }> {
    try {
      const slides = await this.getSlidesClient(userId);
      
      const response = await slides.presentations.batchUpdate({
        presentationId: presentationId,
        requestBody: {
          requests: [{
            createSlide: {
              objectId: 'slide-' + Date.now(),
              insertionIndex: 1,
            },
          }],
        },
      });
      
      return {
        objectId: response.data.replies[0].createSlide.objectId,
      };
    } catch (error) {
      this.logger.error('[SLIDES] Failed to create slide:', error);
      throw error;
    }
  }
}