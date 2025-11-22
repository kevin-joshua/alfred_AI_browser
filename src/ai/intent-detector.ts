import { Injectable, Logger } from '@nestjs/common';
import { OpenAIService } from '../core/openai/openai.service';
import { Intent, IntentType } from '../interfaces/intent.interface';
import * as fs from 'fs';
import * as path from 'path';

export interface WorkflowAnalysis {
  actionCount: number;
  workflow: WorkflowStep[];
  requiresConfirmation: string[];
  canExecuteDirectly: string[];
  isSingleAction: boolean;
}

export interface WorkflowStep {
  id: string;
  action: string;
  intent: string;
  parameters: any;
  dependencies: string[];
}

@Injectable()
export class IntentDetectorService {
  private readonly logger = new Logger(IntentDetectorService.name);
  private readonly prompt: string;

  constructor(private readonly openaiService: OpenAIService) {
    this.prompt = this.loadPrompt('intent');
  }

  private loadPrompt(name: string): string {
    const promptPath = path.join(__dirname, 'prompts', `${name}.txt`);
    if (fs.existsSync(promptPath)) {
      return fs.readFileSync(promptPath, 'utf-8');
    }
    // Fallback default prompt
    return `You are a workflow analyzer. Analyze user messages and extract workflow steps.`;
  }

  /**
   * NEW OPTIMIZED METHOD: Single AI call that replaces:
   * - detectIntent()
   * - detectMultipleActions() 
   * - breakDownIntoSteps()
   */
  async analyzeWorkflow(userInput: string): Promise<WorkflowAnalysis> {
    this.logger.debug('[INTENT] Analyzing workflow:', { messageLength: userInput.length });
    
    try {
      const response = await this.openaiService.chat({
        messages: [
          { role: 'system', content: this.prompt },
          { role: 'user', content: userInput }
        ],
        model: 'gpt-4o-mini',
        temperature: 0.05, // Even lower temperature for consistent results
        max_tokens: 500 // Reduced from 800 for faster processing
      });

      const content = response.choices?.[0]?.message?.content;
      if (!content) {
        return this.createFallbackWorkflow(userInput);
      }

      try {
        // Extract JSON from response
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          throw new Error('No JSON found in response');
        }

        const parsed = JSON.parse(jsonMatch[0]);
        
        this.logger.debug('[INTENT] Parsed workflow:', {
          actionCount: parsed.actionCount,
          workflowSteps: parsed.workflow?.length || 0,
          requiresConfirmation: parsed.requiresConfirmation?.length || 0
        });

        return {
          actionCount: parsed.actionCount || 1,
          workflow: parsed.workflow || [],
          requiresConfirmation: parsed.requiresConfirmation || [],
          canExecuteDirectly: parsed.canExecuteDirectly || [],
          isSingleAction: (parsed.actionCount || 1) === 1
        };

      } catch (parseError) {
        this.logger.error('[INTENT] Failed to parse workflow analysis:', parseError);
        this.logger.debug('[INTENT] Raw response:', content);
        return this.createFallbackWorkflow(userInput);
      }

    } catch (error) {
      this.logger.error('[INTENT] Workflow analysis failed:', error);
      return this.createFallbackWorkflow(userInput);
    }
  }

  /**
   * LEGACY METHOD: Kept for backward compatibility
   * Now internally uses the new optimized workflow analysis
   */
  async detectIntent(userInput: string, options?: { promptVariant?: string }): Promise<Intent> {
    const workflow = await this.analyzeWorkflow(userInput);
    
    // Convert workflow to legacy Intent format
    if (workflow.workflow.length > 0) {
      const firstStep = workflow.workflow[0];
      return {
        type: this.mapActionToIntentType(firstStep.action),
        confidence: 0.8,
        parameters: firstStep.parameters || {},
        originalInput: userInput,
        rawIntent: firstStep.action,
      };
    }

    // Fallback for unknown intent
    return {
      type: 'CHAT',
      confidence: 0.5,
      parameters: {},
      originalInput: userInput,
    };
  }

  /**
   * LEGACY METHOD: Validates if an intent is valid and actionable
   * Used by IntentService for backward compatibility
   */
  async validateIntent(intent: Intent): Promise<boolean> {
    try {
      // Basic validation checks
      if (!intent || !intent.type) {
        return false;
      }

      // Check if confidence is reasonable (above 0.3)
      if (intent.confidence && intent.confidence < 0.3) {
        return false;
      }

      // Validate that the intent type is one we can handle
      const validIntentTypes = [
        'EMAIL', 'CALENDAR', 'DOCS', 'SHEETS', 'SLIDES', 'CHAT'
      ];
      
      if (!validIntentTypes.includes(intent.type)) {
        return false;
      }

      // All checks passed
      return true;
    } catch (error) {
      this.logger.error('[INTENT] Intent validation failed:', error);
      return false;
    }
  }

  private createFallbackWorkflow(userInput: string): WorkflowAnalysis {
    this.logger.warn('[INTENT] Creating fallback workflow for:', userInput);
    
    return {
      actionCount: 1,
      workflow: [{
        id: 'step_1',
        action: 'chat',
        intent: 'general_chat',
        parameters: { originalMessage: userInput },
        dependencies: []
      }],
      requiresConfirmation: [],
      canExecuteDirectly: ['chat'],
      isSingleAction: true
    };
  }

  private mapActionToIntentType(action: string): IntentType {
    if (action.startsWith('email.')) return 'EMAIL';
    if (action.startsWith('calendar.')) return 'CALENDAR';
    if (action.startsWith('docs.')) return 'DOCS';
    if (action.startsWith('sheets.')) return 'SHEETS';
    if (action.startsWith('slides.')) return 'SLIDES';
    return 'CHAT';
  }
} 