import { Injectable, Logger } from '@nestjs/common';
import { createClient } from '@supabase/supabase-js';
import { v4 as uuidv4 } from 'uuid';

export interface WorkflowStep {
  id?: string;
  action: string;
  type: string;
  description?: string;
  requiresConfirmation?: boolean;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  result?: any;
  dependencies?: string[];
  content?: any;
}

export interface Workflow {
  id?: string;
  userId: string;
  message: string;
  mode: 'single-agent' | 'multi-agent';
  steps: WorkflowStep[];
  status?: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  createdAt?: Date;
  updatedAt?: Date;
}

@Injectable()
export class WorkflowStorageService {
  private readonly logger = new Logger(WorkflowStorageService.name);
  private supabase;

  constructor() {
    this.supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_KEY,
    );
  }

  async createWorkflow(workflow: Workflow): Promise<string> {
    try {
      const workflowId = uuidv4();
      
      // Store workflow in database
      const { error } = await this.supabase
        .from('workflows')
        .insert({
          id: workflowId,
          user_id: workflow.userId,
          message: workflow.message,
          mode: workflow.mode,
          steps: workflow.steps,
          status: 'pending',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });

      if (error) {
        this.logger.error('Error creating workflow:', error);
        throw new Error('Failed to create workflow');
      }

      // Also store in cache for quick access
      await this.cacheWorkflow(workflowId, workflow);

      return workflowId;
    } catch (error) {
      this.logger.error('Error in createWorkflow:', error);
      throw error;
    }
  }

  async getWorkflow(workflowId: string): Promise<Workflow | null> {
    try {
      // Try cache first
      const cached = await this.getCachedWorkflow(workflowId);
      if (cached) return cached;

      // Fetch from database
      const { data, error } = await this.supabase
        .from('workflows')
        .select('*')
        .eq('id', workflowId)
        .single();

      if (error || !data) {
        this.logger.error('Workflow not found:', workflowId);
        return null;
      }

      const workflow: Workflow = {
        id: data.id,
        userId: data.user_id,
        message: data.message,
        mode: data.mode,
        steps: data.steps,
        status: data.status,
        createdAt: new Date(data.created_at),
        updatedAt: new Date(data.updated_at),
      };

      // Cache for future access
      await this.cacheWorkflow(workflowId, workflow);

      return workflow;
    } catch (error) {
      this.logger.error('Error getting workflow:', error);
      return null;
    }
  }

  async updateWorkflowStatus(
    workflowId: string,
    status: 'pending' | 'in_progress' | 'completed' | 'cancelled',
  ): Promise<void> {
    try {
      const { error } = await this.supabase
        .from('workflows')
        .update({
          status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', workflowId);

      if (error) {
        this.logger.error('Error updating workflow status:', error);
        throw new Error('Failed to update workflow status');
      }

      // Update cache
      const workflow = await this.getWorkflow(workflowId);
      if (workflow) {
        workflow.status = status;
        await this.cacheWorkflow(workflowId, workflow);
      }
    } catch (error) {
      this.logger.error('Error in updateWorkflowStatus:', error);
      throw error;
    }
  }

  async updateStepStatus(
    workflowId: string,
    stepIndex: number,
    status: 'pending' | 'in_progress' | 'completed' | 'failed',
    result?: any,
  ): Promise<void> {
    try {
      const workflow = await this.getWorkflow(workflowId);
      if (!workflow) {
        throw new Error('Workflow not found');
      }

      // Update step
      workflow.steps[stepIndex].status = status;
      if (result) {
        workflow.steps[stepIndex].result = result;
      }

      // Update in database
      const { error } = await this.supabase
        .from('workflows')
        .update({
          steps: workflow.steps,
          updated_at: new Date().toISOString(),
        })
        .eq('id', workflowId);

      if (error) {
        this.logger.error('Error updating step status:', error);
        throw new Error('Failed to update step status');
      }

      // Update cache
      await this.cacheWorkflow(workflowId, workflow);
    } catch (error) {
      this.logger.error('Error in updateStepStatus:', error);
      throw error;
    }
  }

  async getActiveWorkflowsForUser(userId: string): Promise<Workflow[]> {
    try {
      const { data, error } = await this.supabase
        .from('workflows')
        .select('*')
        .eq('user_id', userId)
        .in('status', ['pending', 'in_progress'])
        .order('created_at', { ascending: false })
        .limit(10);

      if (error) {
        this.logger.error('Error getting active workflows:', error);
        return [];
      }

      return data.map(d => ({
        id: d.id,
        userId: d.user_id,
        message: d.message,
        mode: d.mode,
        steps: d.steps,
        status: d.status,
        createdAt: new Date(d.created_at),
        updatedAt: new Date(d.updated_at),
      }));
    } catch (error) {
      this.logger.error('Error in getActiveWorkflowsForUser:', error);
      return [];
    }
  }

  // Cache management methods
  private cacheKey(workflowId: string): string {
    return `workflow:${workflowId}`;
  }

  private async cacheWorkflow(workflowId: string, workflow: Workflow): Promise<void> {
    // In-memory cache implementation
    // In production, use Redis or similar
    global[this.cacheKey(workflowId)] = workflow;
    
    // Set expiration (15 minutes)
    setTimeout(() => {
      delete global[this.cacheKey(workflowId)];
    }, 15 * 60 * 1000);
  }

  private async getCachedWorkflow(workflowId: string): Promise<Workflow | null> {
    return global[this.cacheKey(workflowId)] || null;
  }

  // Database schema creation (run once)
  async createSchema(): Promise<void> {
    try {
      const { error } = await this.supabase.rpc('create_workflows_table', {
        sql: `
          CREATE TABLE IF NOT EXISTS workflows (
            id UUID PRIMARY KEY,
            user_id TEXT NOT NULL,
            message TEXT NOT NULL,
            mode TEXT NOT NULL,
            steps JSONB NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            INDEX idx_user_status (user_id, status),
            INDEX idx_created (created_at)
          );
        `,
      });

      if (error) {
        this.logger.error('Error creating schema:', error);
      }
    } catch (error) {
      this.logger.error('Error in createSchema:', error);
    }
  }
}