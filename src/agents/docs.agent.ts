import { Agent } from './agent.service';
import { DocsAutomationService } from '../automations/docs.service';
import { OpenAIService } from '../core/openai/openai.service';

export class DocsAgent implements Agent {
  name = 'Docs Agent';
  type = 'document';
  capabilities = ['create document', 'update document', 'read document'];

  constructor(
    private docsService: DocsAutomationService,
    private openaiService: OpenAIService,
  ) {}

  async generatePreview(message: string, actionDetail: any): Promise<any> {
    try {
      // Extract title and content for preview (not actually creating document)
      const title = actionDetail?.title || 'Document Preview';
      const content = actionDetail?.content || message || 'Document content will be generated';
      
      return {
        type: 'document',
        preview: { title, content: content.substring(0, 200) + '...' },
        content: { title, content },
        message: 'Document prepared. Please review and confirm to create.',
      };
    } catch (error) {
      return {
        type: 'document',
        error: error.message,
        message: 'Failed to generate document preview.',
      };
    }
  }

  async execute(userId: string, message: string, actionDetail: any): Promise<any> {
    try {
      const title = actionDetail?.title || 'New Document';
      const content = actionDetail?.content || message || 'Document content';
      
      const result = await this.docsService.createDocument(
        title,
        content,
        userId
      );
      
      return {
        type: 'document',
        success: true,
        output: result,
        message: result,
      };
    } catch (error) {
      return {
        type: 'document',
        success: false,
        error: error.message,
        message: 'Failed to create document.',
      };
    }
  }
}