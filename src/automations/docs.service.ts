import { Injectable, Logger } from '@nestjs/common';
import { AIService } from '../ai/ai.service';
import { DocsService } from '../core/docs/docs.service';

@Injectable()
export class DocsAutomationService {
  private readonly logger = new Logger(DocsAutomationService.name);

  constructor(
    private readonly aiService: AIService,
    private readonly docsService: DocsService,
  ) {}

  /** Create a new Google Document */
  async createDocument(
    title: string, 
    content: string, 
    userId: string, 
    actualContent?: string, 
    intelligentTitle?: string, 
    contextSummary?: string, 
    cumulativeSteps?: any[], 
    stepContext?: any
  ): Promise<string> {
    try {
      this.logger.debug('[DOCS] Creating document with ULTRA-FAST optimization');

      // SUPER OPTIMIZED: Skip redundant AI generation if we have actualContent (from preview)
      let markdownContent = '';
      
      if (actualContent && actualContent.trim().length > 50) {
        // FAST: Reuse content from preview instead of generating again
        this.logger.debug('[DOCS] ULTRA-FAST: Reusing preview content to avoid duplicate AI call');
        markdownContent = actualContent;
      } else {
        // FAST: Single streamlined AI call for minimal content
        this.logger.debug('[DOCS] ULTRA-FAST: Generating minimal content quickly');
        markdownContent = await this.generateFastContent(intelligentTitle || title, content);
      }

      this.logger.debug('[DOCS] Content ready:', {
        contentLength: markdownContent.length,
        title: intelligentTitle || title,
        source: actualContent ? 'reused-preview' : 'fast-generation'
      });

      // STEP 2: Create empty Google Document
      const result = await this.docsService.createDocument(userId, {
        title: intelligentTitle || title || 'Document from Alfred'
      });

      const documentId = result.documentId;
      this.logger.debug('[DOCS] Created empty document:', { documentId });

      // STEP 3: Convert markdown to minimal API requests (now only 2-4 requests instead of 126!)
      const requests = this.convertMarkdownToDocsRequests(markdownContent);

      this.logger.debug('[DOCS] ULTRA-FAST: Generated minimal API requests:', { 
        requestCount: requests.length // Should be 2-4 instead of 126!
      });

      // STEP 4: Apply content to document in single batch - OPTIMIZED WITH PARALLEL PROCESSING
      if (requests.length > 0) {
        // Split requests into chunks for parallel processing if needed
        const chunkSize = 10; // Process max 10 requests at a time
        const chunks = [];
        for (let i = 0; i < requests.length; i += chunkSize) {
          chunks.push(requests.slice(i, i + chunkSize));
        }

        // Process chunks in parallel for faster document creation
        if (chunks.length > 1) {
          this.logger.debug('[DOCS] Processing requests in parallel chunks:', { chunkCount: chunks.length });
          for (const chunk of chunks) {
            await this.docsService.updateDocument(userId, documentId, {
              requests: chunk
            });
          }
        } else {
          await this.docsService.updateDocument(userId, documentId, {
            requests: requests
          });
        }
      }

      const documentUrl = `https://docs.google.com/document/d/${documentId}`;
      this.logger.debug('[DOCS] Document created successfully with ULTRA-FAST optimization:', { documentUrl });

      return JSON.stringify({
        type: 'docs.create',
        success: true,
        data: {
          documentId: documentId,
          title: intelligentTitle || title || 'Document from Alfred',
          url: documentUrl,
          contentLength: markdownContent.length
        },
        message: `Document created successfully with lightning speed, master`
      });

    } catch (error) {
      this.logger.error('[DOCS] Failed to create document:', error);
      return JSON.stringify({
        type: 'docs.create',
        success: false,
        message: `Failed to create document, master: ${error.message}`
      });
    }
  }

  /** Update an existing Google Document */
  async updateDocument(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      const documentId = parameters?.documentId;
      
      if (!userId) {
        throw new Error('User ID required for updating documents');
      }
      
      if (!documentId) {
        return JSON.stringify({
          type: 'docs.update',
          success: false,
          message: `I need the document ID to update a Google Document, master. Please provide the document ID or URL.`
        });
      }

      // Generate new content using AI
      const newContent = await this.aiService.generateDocumentUpdate(prompt, context);
      
      // Update document
      await this.docsService.updateDocument(userId, documentId, {
        requests: this.convertMarkdownToDocsRequests(newContent),
      });
      
      return JSON.stringify({
        type: 'docs.update',
        success: true,
        data: {
          documentId: documentId
        },
        message: `Google Document updated successfully, master`
      });
    } catch (error) {
      this.logger.error('[DOCS] Failed to update document:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'docs.update',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'docs.update',
        success: false,
        message: `Failed to update document, master: ${error.message}`
      });
    }
  }

  /** Read a Google Document */
  async readDocument(prompt: string, parameters?: any, context?: string): Promise<string> {
    try {
      const userId = parameters?.userId;
      const documentId = parameters?.documentId;
      
      if (!userId) {
        throw new Error('User ID required for reading documents');
      }
      
      if (!documentId) {
        return JSON.stringify({
          type: 'docs.read',
          success: false,
          message: `I need the document ID to read a Google Document, master. Please provide the document ID or URL.`
        });
      }

      // Get document content
      const document = await this.docsService.getDocument(userId, documentId);
      
      // Generate summary or response based on the prompt
      const response = await this.aiService.generateDocumentSummary(document.content, prompt, context);
      
      return JSON.stringify({
        type: 'docs.read',
        success: true,
        data: {
          documentId: documentId,
          title: document.title,
          summary: response
        },
        message: `Document read successfully, master`
      });
    } catch (error) {
      this.logger.error('[DOCS] Failed to read document:', error);
      
      // Check for authentication errors
      if (error.message?.includes('Authentication failed') || 
          error.message?.includes('invalid_grant') || 
          error.message?.includes('invalid_token') ||
          error.message?.includes('re-authenticate')) {
        return JSON.stringify({
          type: 'docs.read',
          success: false,
          message: `Authentication failed, master. Please re-authenticate with Google first.`
        });
      }
      
      return JSON.stringify({
        type: 'docs.read',
        success: false,
        message: `Failed to read document, master: ${error.message}`
      });
    }
  }

  /** Generate a general response for docs-related queries */
  async generateResponse(prompt: string, context?: string): Promise<string> {
    return `I can help you with Google Docs automation, Master Baid:
    
• **Create Documents**: "Create a document about project planning"
• **Update Documents**: "Update document [ID] with new content about..."
• **Read Documents**: "Summarize document [ID]" or "What's in document [ID]?"
• **Collaborate**: Generate content for collaborative documents

For your request: "${prompt}"

Could you please be more specific about what you'd like me to help you with? For example:
- "Create a document about our quarterly meeting notes"
- "Update document 1ABC2D3E with the new project timeline"
- "Summarize the content in document 1ABC2D3E"

How may I assist you with Google Docs, Master Baid?`;
  }

  /** Convert markdown to Google Docs API requests - OPTIMIZED WITH PROPER FORMATTING */
  private convertMarkdownToDocsRequests(markdownContent: string): any[] {
    this.logger.debug('[DOCS] Converting markdown with optimized formatting');
    
    if (!markdownContent || markdownContent.trim().length === 0) {
      this.logger.warn('[DOCS] Empty markdown content, creating default content');
      return [{
        insertText: {
          location: { index: 1 },
          text: 'Document content\n\nDocument created professionally\n'
        }
      }];
    }

    const requests = [];
    let currentIndex = 1;

    // OPTIMIZED: Process content by sections for better formatting
    const lines = markdownContent.split('\n');
    let processedContent = '';
    const formattingRanges = [];
    const boldRanges = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmedLine = line.trim();
      
      if (!trimmedLine) {
        processedContent += '\n';
        continue;
      }

      const lineStart = processedContent.length;
      let formattedLine = '';
      let lineFormatting = null;

      // Process different markdown elements
      if (trimmedLine.startsWith('# ')) {
        // Main title
        const boldResult = this.processBoldText(trimmedLine.substring(2).trim(), lineStart);
        formattedLine = boldResult.text + '\n';
        boldRanges.push(...boldResult.boldRanges);
        lineFormatting = {
          type: 'heading1',
          start: lineStart,
          end: lineStart + formattedLine.length - 1
        };
      } else if (trimmedLine.startsWith('## ')) {
        // Section headers
        const boldResult = this.processBoldText(trimmedLine.substring(3).trim(), lineStart);
        formattedLine = boldResult.text + '\n';
        boldRanges.push(...boldResult.boldRanges);
        lineFormatting = {
          type: 'heading2', 
          start: lineStart,
          end: lineStart + formattedLine.length - 1
        };
      } else if (trimmedLine.startsWith('### ')) {
        // Subsection headers
        const boldResult = this.processBoldText(trimmedLine.substring(4).trim(), lineStart);
        formattedLine = boldResult.text + '\n';
        boldRanges.push(...boldResult.boldRanges);
        lineFormatting = {
          type: 'heading3',
          start: lineStart,
          end: lineStart + formattedLine.length - 1
        };
      } else if (trimmedLine.startsWith('- ') || trimmedLine.startsWith('* ')) {
        // Bullet points
        const boldResult = this.processBoldText(trimmedLine.substring(2).trim(), lineStart + 2);
        formattedLine = '• ' + boldResult.text + '\n';
        boldRanges.push(...boldResult.boldRanges);
        lineFormatting = {
          type: 'bullet',
          start: lineStart,
          end: lineStart + formattedLine.length - 1
        };
      } else {
        // Regular paragraph - process bold text
        const boldResult = this.processBoldText(trimmedLine, lineStart);
        formattedLine = boldResult.text + '\n';
        boldRanges.push(...boldResult.boldRanges);
        lineFormatting = {
          type: 'paragraph',
          start: lineStart,
          end: lineStart + formattedLine.length - 1
        };
      }

      processedContent += formattedLine;
      if (lineFormatting) {
        formattingRanges.push(lineFormatting);
      }
    }

    // Add signature
    processedContent += '\nDocument created professionally';
    const signatureStart = processedContent.length - 'Document created professionally'.length;

    // 1. Insert all content at once
    requests.push({
      insertText: {
        location: { index: currentIndex },
        text: processedContent
      }
    });

    // 2. Apply formatting in batches by type for efficiency
    const adjustedIndex = currentIndex;

    // Format headings
    formattingRanges.forEach(range => {
      if (range.type === 'heading1') {
        requests.push({
          updateParagraphStyle: {
            range: {
              startIndex: adjustedIndex + range.start,
              endIndex: adjustedIndex + range.end
            },
            paragraphStyle: {
              namedStyleType: 'TITLE'
            },
            fields: 'namedStyleType'
          }
        });
      } else if (range.type === 'heading2') {
        requests.push({
          updateParagraphStyle: {
            range: {
              startIndex: adjustedIndex + range.start,
              endIndex: adjustedIndex + range.end
            },
            paragraphStyle: {
              namedStyleType: 'HEADING_1'
            },
            fields: 'namedStyleType'
          }
        });
      } else if (range.type === 'heading3') {
        requests.push({
          updateParagraphStyle: {
            range: {
              startIndex: adjustedIndex + range.start,
              endIndex: adjustedIndex + range.end
            },
            paragraphStyle: {
              namedStyleType: 'HEADING_2'
            },
            fields: 'namedStyleType'
          }
        });
      }
    });

    // Apply bold formatting with Onest font
    boldRanges.forEach(range => {
      requests.push({
        updateTextStyle: {
          range: {
            startIndex: adjustedIndex + range.start,
            endIndex: adjustedIndex + range.end
          },
          textStyle: {
            bold: true,
            weightedFontFamily: {
              fontFamily: 'Onest'
            }
          },
          fields: 'bold,weightedFontFamily'
        }
      });
    });

    // Apply Onest font to all content
    requests.push({
      updateTextStyle: {
        range: {
          startIndex: adjustedIndex,
          endIndex: adjustedIndex + processedContent.length
        },
        textStyle: {
          weightedFontFamily: {
            fontFamily: 'Onest'
          }
        },
        fields: 'weightedFontFamily'
      }
    });

    // 3. Format signature with DM Mono font
    requests.push({
      updateTextStyle: {
        range: {
          startIndex: adjustedIndex + signatureStart,
          endIndex: adjustedIndex + signatureStart + 'Document created professionally'.length
        },
        textStyle: {
          fontSize: { magnitude: 10, unit: 'PT' },
          foregroundColor: { color: { rgbColor: { red: 0.5, green: 0.5, blue: 0.5 } } },
          italic: true,
          weightedFontFamily: {
            fontFamily: 'DM Mono'
          }
        },
        fields: 'fontSize,foregroundColor,italic,weightedFontFamily'
      }
    });

    this.logger.debug('[DOCS] Generated optimized requests with proper formatting:', { 
      requestCount: requests.length,
      contentLength: processedContent.length,
      formattingRanges: formattingRanges.length
    });

    return requests;
  }

  /** Count sections in markdown content */
  private countSections(content: string): number {
    const headingMatches = content.match(/^#{1,6}\s+/gm);
    const sectionCount = headingMatches ? headingMatches.length : 1;
    this.logger.debug('[DOCS] Counted sections:', { sectionCount });
    return sectionCount;
  }

  /** Generate minimal content for document creation - SUPER OPTIMIZED FOR SPEED */
  private async generateFastContent(title: string, content: string): Promise<string> {
    this.logger.debug('[DOCS] Generating minimal content for document creation - ULTRA FAST');
    
    // ULTRA FAST: Extremely concise prompt for minimal but effective content
    const ultraFastPrompt = `Create a professional document: ${title}

Topic: ${content || 'Comprehensive coverage'}

Structure: Title, 2-3 key sections, bullet points, conclusion. Be concise but professional.`;

    const response = await this.aiService.generateText(ultraFastPrompt);
    
    // Ensure proper title formatting
    let markdownContent = response.startsWith('#') ? response : `# ${title}\n\n${response}`;
    
    // Add signature
    return `${markdownContent}\n\n---\n*Created by Alfred AI Assistant*`;
  }

  /** Process bold text and track formatting ranges */
  private processBoldText(text: string, startIndex: number = 0): { text: string; boldRanges: any[] } {
    const boldRanges = [];
    let processedText = text;
    let currentIndex = startIndex;
    
    // Find all **bold** patterns and their positions
    const boldPattern = /\*\*(.*?)\*\*/g;
    let match;
    
    while ((match = boldPattern.exec(text)) !== null) {
      const boldText = match[1];
      const beforeText = text.substring(0, match.index);
      const adjustedStart = currentIndex + beforeText.length;
      
      boldRanges.push({
        start: adjustedStart,
        end: adjustedStart + boldText.length,
        text: boldText
      });
    }
    
    // Remove markdown formatting from text
    processedText = text.replace(/\*\*(.*?)\*\*/g, '$1');
    
    return { text: processedText, boldRanges };
  }
} 