import { Injectable } from '@nestjs/common';
import { BaseAgent } from '../base/base.agent';
import { AgentCapability, AgentTask, AgentResult } from '../types/agent.types';
import { DocsService } from '../../core/docs/docs.service';
import { DocsAutomationService } from '../../automations/docs.service';
import { EnhancedContextService } from '../../core/context/enhanced-context.service';

@Injectable()
export class DocsAgent extends BaseAgent {
  constructor(
    private readonly docsService: DocsService,
    private readonly docsAutomation: DocsAutomationService,
    private readonly enhancedContextService: EnhancedContextService,
  ) {
    super(
      'docs-agent',
      'Docs Agent',
      'Handles all Google Docs operations',
      [
        AgentCapability.DOCS_CREATE,
        AgentCapability.DOCS_UPDATE,
        AgentCapability.DOCS_READ,
        AgentCapability.DOCS_EXPORT,
      ]
    );
  }

  protected async performTask(task: AgentTask): Promise<AgentResult> {
    try {
      switch (task.type) {
        case AgentCapability.DOCS_CREATE:
          return await this.createDocument(task);
        
        case AgentCapability.DOCS_UPDATE:
          return await this.updateDocument(task);
        
        case AgentCapability.DOCS_READ:
          return await this.readDocument(task);
        
        case AgentCapability.DOCS_EXPORT:
          return await this.exportDocument(task);
        
        default:
          return this.createErrorResult(task.id, `Unsupported docs operation: ${task.type}`);
      }
    } catch (error) {
      this.logger.error(`Error in DocsAgent:`, error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  private async createDocument(task: AgentTask): Promise<AgentResult> {
    const { title, content, folderId, topic, useContextFrom, isConfirmation } = task.input;
    const { userId, availableContext } = task.context;

    this.logger.debug('[DOCS-AGENT] Creating document with enhanced context:', {
      hasTitle: !!title,
      hasContent: !!content,
      topic,
      useContextFrom,
      hasAvailableContext: !!availableContext,
      emailDataCount: availableContext?.emailData?.length || 0,
      summariesCount: availableContext?.summaries?.length || 0,
      isConfirmation: !!isConfirmation
    });

    try {
      // Enhanced content generation using available context
      let documentContent = content;
      let documentTitle = title || 'Untitled Document';

      // If no content provided, generate from available context
      if (!documentContent && availableContext) {
        const contextContent = await this.buildDocumentFromContext(availableContext, topic);
        documentContent = contextContent.content;
        if (!title && contextContent.suggestedTitle) {
          documentTitle = contextContent.suggestedTitle;
        }
      }

      // If this is NOT a confirmation, just return a preview
      if (!isConfirmation) {
        const previewResult = {
          preview: {
            title: documentTitle,
            content: documentContent || '',
            createdFromContext: !content && !!availableContext,
            contextSources: this.getContextSources(availableContext)
          }
        };

        return this.createSuccessResult(
          task.id,
          previewResult,
          undefined,
          {
            message: 'Would you like to create this document?',
            preview: previewResult.preview,
            action: 'confirm_create_doc',
          }
        );
      }

      // This is a confirmation - actually create the document
      const doc = await this.docsService.createDocument(userId, {
        title: documentTitle,
      });

      // Add content if available
      if (documentContent) {
        await this.docsService.updateDocument(userId, doc.documentId, {
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: documentContent,
              },
            },
          ],
        });
      }

      // Move to folder if specified
      if (folderId) {
        this.logger.warn('moveToFolder functionality not implemented yet');
      }

      const result = {
        document: doc,
        preview: {
          documentId: doc.documentId,
          title: documentTitle,
          content: documentContent || '',
          url: `https://docs.google.com/document/d/${doc.documentId}/edit`,
          createdFromContext: !content && !!availableContext,
          contextSources: this.getContextSources(availableContext)
        }
      };

      // Store document creation result in enhanced context
      const referencedContexts = this.extractReferencedContextIds(availableContext);
      await this.enhancedContextService.storeAgentResult(
        task.context.stepId || task.id,
        task.context.workflowId,
        userId,
        'DocsAgent',
        result,
        referencedContexts
      );

      return this.createSuccessResult(
        task.id,
        result
      );
    } catch (error) {
      this.logger.error('[DOCS-AGENT] Error creating document:', error);
      return this.createErrorResult(task.id, error.message);
    }
  }

  /**
   * Build document content from available context (emails, summaries, etc.)
   */
  private async buildDocumentFromContext(availableContext: any, topic?: string): Promise<{ content: string; suggestedTitle: string }> {
    try {
      const sections: string[] = [];
      let suggestedTitle = 'Document Summary';

      // Add title and introduction
      if (topic) {
        suggestedTitle = `${topic} Summary`;
        sections.push(`# ${suggestedTitle}`);
        sections.push(`\nThis document provides a comprehensive overview of ${topic} based on recent communications and analysis.\n`);
      } else {
        sections.push('# Communication Summary');
        sections.push('\nThis document provides a comprehensive overview based on recent communications and analysis.\n');
      }

      // Add email search results if available
      if (availableContext.emailData?.length > 0) {
        sections.push('## Email Analysis');
        for (const emailData of availableContext.emailData.slice(0, 2)) { // Latest 2 searches
          sections.push(`\n### Search: "${emailData.query}"`);
          sections.push(`**Found:** ${emailData.emailCount} emails\n`);
          
          if (emailData.fullSummary) {
            sections.push('**Summary:**');
            sections.push(emailData.fullSummary);
            sections.push('');
          }

          if (emailData.insights && emailData.insights.length > 0) {
            sections.push('**Key Insights:**');
            emailData.insights.forEach((insight: string, index: number) => {
              sections.push(`${index + 1}. ${insight}`);
            });
            sections.push('');
          }

          // Add sample email details
          if (emailData.emails && emailData.emails.length > 0) {
            sections.push('**Recent Communications:**');
            emailData.emails.slice(0, 3).forEach((email: any, index: number) => {
              const subject = email.metadata?.subject || 'No Subject';
              const from = email.metadata?.from || 'Unknown';
              const date = email.metadata?.date || 'Unknown';
              sections.push(`${index + 1}. **${subject}** (from ${from}, ${date})`);
            });
            sections.push('');
          }
        }
      }

      // Add email summaries if available
      if (availableContext.summaries?.length > 0) {
        sections.push('## Detailed Email Summaries');
        availableContext.summaries.forEach((summary: any, index: number) => {
          sections.push(`\n### Summary ${index + 1} (${summary.emailCount} emails)`);
          sections.push(summary.fullSummary);
          sections.push('');
        });
      }

      // Add action items and decisions if found
      const actionItems = this.extractActionItemsFromContext(availableContext);
      if (actionItems.length > 0) {
        sections.push('## Action Items');
        actionItems.forEach((item: string, index: number) => {
          sections.push(`${index + 1}. ${item}`);
        });
        sections.push('');
      }

      // Add timestamp and source information
      sections.push('---');
      sections.push(`\n*Document generated on ${new Date().toLocaleString()}*`);
      sections.push(`*Sources: ${this.getContextSources(availableContext).join(', ')}*`);

      return {
        content: sections.join('\n'),
        suggestedTitle
      };
    } catch (error) {
      this.logger.error('[DOCS-AGENT] Error building document from context:', error);
      return {
        content: 'Error generating document content from context.',
        suggestedTitle: 'Document Summary'
      };
    }
  }

  private extractActionItemsFromContext(availableContext: any): string[] {
    const actionItems: string[] = [];
    
    // Extract from email insights
    if (availableContext.emailData) {
      for (const emailData of availableContext.emailData) {
        if (emailData.insights) {
          for (const insight of emailData.insights) {
            if (insight.toLowerCase().includes('action') || insight.toLowerCase().includes('todo') || insight.toLowerCase().includes('need to')) {
              actionItems.push(insight);
            }
          }
        }
      }
    }

    // Extract from summaries
    if (availableContext.summaries) {
      for (const summary of availableContext.summaries) {
        const summaryText = summary.fullSummary.toLowerCase();
        if (summaryText.includes('action') || summaryText.includes('todo') || summaryText.includes('need to')) {
          // Extract action-related sentences
          const sentences = summary.fullSummary.split(/[.!?]+/);
          for (const sentence of sentences) {
            if (sentence.toLowerCase().includes('action') || sentence.toLowerCase().includes('todo') || sentence.toLowerCase().includes('need to')) {
              actionItems.push(sentence.trim());
            }
          }
        }
      }
    }

    return [...new Set(actionItems)].slice(0, 10); // Remove duplicates and limit to 10
  }

  private getContextSources(availableContext: any): string[] {
    const sources: string[] = [];
    
    if (availableContext?.emailData?.length > 0) {
      sources.push(`${availableContext.emailData.length} email search(es)`);
    }
    if (availableContext?.summaries?.length > 0) {
      sources.push(`${availableContext.summaries.length} email summarie(s)`);
    }
    if (availableContext?.previousActions?.length > 0) {
      sources.push(`${availableContext.previousActions.length} previous action(s)`);
    }

    return sources.length > 0 ? sources : ['Context data'];
  }

  private extractReferencedContextIds(availableContext: any): string[] {
    const contextIds: string[] = [];
    
    if (availableContext?.emailData) {
      contextIds.push(...availableContext.emailData.map((ed: any) => ed.contextId).filter(Boolean));
    }
    if (availableContext?.summaries) {
      contextIds.push(...availableContext.summaries.map((s: any) => s.contextId).filter(Boolean));
    }
    
    return contextIds;
  }

  private async updateDocument(task: AgentTask): Promise<AgentResult> {
    const { documentId, content, appendContent, replaceText } = task.input;
    const { userId } = task.context;

    const requests: any[] = [];

    if (content) {
      // Replace entire content
      requests.push({
        deleteContentRange: {
          range: {
            startIndex: 1,
            endIndex: await this.getDocumentLength(userId, documentId),
          },
        },
      });
      requests.push({
        insertText: {
          location: { index: 1 },
          text: content,
        },
      });
    } else if (appendContent) {
      // Append to end
      const length = await this.getDocumentLength(userId, documentId);
      requests.push({
        insertText: {
          location: { index: length - 1 },
          text: '\n' + appendContent,
        },
      });
    } else if (replaceText) {
      // Find and replace
      const { find, replace } = replaceText;
      requests.push({
        replaceAllText: {
          containsText: {
            text: find,
            matchCase: false,
          },
          replaceText: replace,
        },
      });
    }

    if (requests.length === 0) {
      return this.createErrorResult(task.id, 'No update operation specified');
    }

    const result = await this.docsService.updateDocument(userId, documentId, { requests });
    
    const preview = {
      documentId,
      updates: requests.length,
      url: `https://docs.google.com/document/d/${documentId}/edit`,
    };

    return this.createSuccessResult(
      task.id,
      { result, preview },
      undefined,
      {
        message: 'Would you like to update this document?',
        preview,
        action: 'confirm_update_doc',
      }
    );
  }

  private async readDocument(task: AgentTask): Promise<AgentResult> {
    const { documentId } = task.input;
    const { userId } = task.context;

    const doc = await this.docsService.getDocument(userId, documentId);
    
    // Extract text content
    const content = this.extractTextFromDocument(doc);
    
    return this.createSuccessResult(task.id, {
      documentId: doc.documentId,
      title: doc.title,
      content,
      url: `https://docs.google.com/document/d/${doc.documentId}/edit`,
      revisionId: doc.revisionId,
    });
  }

  private async exportDocument(task: AgentTask): Promise<AgentResult> {
    const { documentId, format = 'pdf' } = task.input;
    const { userId } = task.context;

    const mimeTypes: Record<string, string> = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      rtf: 'application/rtf',
      txt: 'text/plain',
      html: 'text/html',
      epub: 'application/epub+zip',
    };

    const mimeType = mimeTypes[format.toLowerCase()];
    if (!mimeType) {
      return this.createErrorResult(task.id, `Unsupported export format: ${format}`);
    }

    const exportData = await this.docsService.exportDocument(userId, documentId, mimeType);
    
    // For text-based formats, we can include a preview
    let preview;
    if (format === 'txt' || format === 'html') {
      preview = exportData.toString().substring(0, 500) + '...';
    }

    return this.createSuccessResult(task.id, {
      documentId,
      format,
      mimeType,
      data: exportData,
      preview,
    });
  }

  private async getDocumentLength(userId: string, documentId: string): Promise<number> {
    const doc = await this.docsService.getDocument(userId, documentId);
    return doc.body?.content?.reduce((length: number, element: any) => {
      if (element.endIndex) {
        return Math.max(length, element.endIndex);
      }
      return length;
    }, 1) || 1;
  }

  private extractTextFromDocument(doc: any): string {
    const elements = doc.body?.content || [];
    let text = '';

    for (const element of elements) {
      if (element.paragraph) {
        for (const textRun of element.paragraph.elements || []) {
          if (textRun.textRun?.content) {
            text += textRun.textRun.content;
          }
        }
      }
    }

    return text;
  }
}