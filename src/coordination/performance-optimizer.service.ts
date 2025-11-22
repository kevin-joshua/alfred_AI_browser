import { Injectable, Logger } from '@nestjs/common';
import { CacheService } from '../core/cache/cache.service';

interface WorkflowStep {
  id: string;
  action: string;
  intent: string;
  parameters: any;
  dependencies: string[];
}

interface OptimizedWorkflowResult {
  success: boolean;
  results: { [stepId: string]: any };
  executionTime: number;
  parallelSteps: string[];
  sequentialSteps: string[];
}

@Injectable()
export class PerformanceOptimizerService {
  private readonly logger = new Logger(PerformanceOptimizerService.name);

  constructor(private readonly cacheService: CacheService) {}

  /**
   * Optimize workflow execution by identifying parallel and sequential steps
   */
  async optimizeWorkflow(steps: WorkflowStep[]): Promise<{
    parallelGroups: WorkflowStep[][];
    executionPlan: string;
  }> {
    const startTime = Date.now();
    
    this.logger.debug('[PERFORMANCE] Optimizing workflow with', { stepCount: steps.length });

    // Build dependency graph
    const dependencyGraph = this.buildDependencyGraph(steps);
    
    // Identify parallel groups (steps that can run simultaneously)
    const parallelGroups = this.identifyParallelGroups(steps, dependencyGraph);
    
    // Create execution plan
    const executionPlan = this.createExecutionPlan(parallelGroups);
    
    const optimizationTime = Date.now() - startTime;
    this.logger.debug('[PERFORMANCE] Workflow optimization completed:', {
      originalSteps: steps.length,
      parallelGroups: parallelGroups.length,
      optimizationTime: `${optimizationTime}ms`,
      maxParallelSteps: Math.max(...parallelGroups.map(group => group.length))
    });

    return {
      parallelGroups,
      executionPlan
    };
  }

  /**
   * Build dependency graph to understand step relationships
   */
  private buildDependencyGraph(steps: WorkflowStep[]): Map<string, string[]> {
    const graph = new Map<string, string[]>();
    
    for (const step of steps) {
      graph.set(step.id, step.dependencies || []);
    }
    
    return graph;
  }

  /**
   * Identify groups of steps that can run in parallel
   */
  private identifyParallelGroups(steps: WorkflowStep[], dependencyGraph: Map<string, string[]>): WorkflowStep[][] {
    const parallelGroups: WorkflowStep[][] = [];
    const processed = new Set<string>();
    const remaining = [...steps];

    while (remaining.length > 0) {
      const currentGroup: WorkflowStep[] = [];
      
      // Find steps that can run in parallel (no dependencies on unprocessed steps)
      for (let i = remaining.length - 1; i >= 0; i--) {
        const step = remaining[i];
        const dependencies = dependencyGraph.get(step.id) || [];
        
        // Check if all dependencies are already processed
        const canRunNow = dependencies.every(dep => processed.has(dep));
        
        if (canRunNow) {
          currentGroup.push(step);
          remaining.splice(i, 1);
        }
      }
      
      if (currentGroup.length === 0) {
        // If no steps can run, there might be a circular dependency
        this.logger.error('[PERFORMANCE] Possible circular dependency detected');
        // Add remaining steps to avoid infinite loop
        parallelGroups.push(remaining.splice(0));
        break;
      }
      
      parallelGroups.push(currentGroup);
      
      // Mark current group as processed
      currentGroup.forEach(step => processed.add(step.id));
    }
    
    return parallelGroups;
  }

  /**
   * Create a human-readable execution plan
   */
  private createExecutionPlan(parallelGroups: WorkflowStep[][]): string {
    const plan: string[] = [];
    
    parallelGroups.forEach((group, index) => {
      if (group.length === 1) {
        plan.push(`Phase ${index + 1}: Execute ${group[0].action} (${group[0].id})`);
      } else {
        const actions = group.map(step => `${step.action} (${step.id})`).join(', ');
        plan.push(`Phase ${index + 1}: Execute in parallel: ${actions}`);
      }
    });
    
    return plan.join('\n');
  }

  /**
   * Execute workflow steps with optimized parallel processing
   */
  async executeOptimizedWorkflow(
    parallelGroups: WorkflowStep[][],
    stepExecutor: (step: WorkflowStep) => Promise<any>
  ): Promise<OptimizedWorkflowResult> {
    const startTime = Date.now();
    const results: { [stepId: string]: any } = {};
    const parallelSteps: string[] = [];
    const sequentialSteps: string[] = [];

    try {
      for (const group of parallelGroups) {
        if (group.length === 1) {
          // Sequential execution
          const step = group[0];
          sequentialSteps.push(step.id);
          this.logger.debug('[PERFORMANCE] Executing sequential step:', { stepId: step.id, action: step.action });
          
          const result = await stepExecutor(step);
          results[step.id] = result;
        } else {
          // Parallel execution
          const groupIds = group.map(s => s.id);
          parallelSteps.push(...groupIds);
          this.logger.debug('[PERFORMANCE] Executing parallel group:', { 
            stepIds: groupIds, 
            actions: group.map(s => s.action) 
          });
          
          const promises = group.map(async (step) => {
            const result = await stepExecutor(step);
            return { stepId: step.id, result };
          });
          
          const groupResults = await Promise.all(promises);
          groupResults.forEach(({ stepId, result }) => {
            results[stepId] = result;
          });
        }
      }

      const executionTime = Date.now() - startTime;
      this.logger.log('[PERFORMANCE] Optimized workflow completed:', {
        totalSteps: Object.keys(results).length,
        parallelSteps: parallelSteps.length,
        sequentialSteps: sequentialSteps.length,
        executionTime: `${executionTime}ms`
      });

      return {
        success: true,
        results,
        executionTime,
        parallelSteps,
        sequentialSteps
      };

    } catch (error) {
      this.logger.error('[PERFORMANCE] Optimized workflow failed:', error);
      return {
        success: false,
        results,
        executionTime: Date.now() - startTime,
        parallelSteps,
        sequentialSteps
      };
    }
  }

  /**
   * Optimize database operations by batching them
   */
  async optimizeDatabaseOperations(operations: (() => Promise<any>)[]): Promise<any[]> {
    const startTime = Date.now();
    
    this.logger.debug('[PERFORMANCE] Batching database operations:', { count: operations.length });
    
    // Execute all operations in parallel
    const results = await Promise.all(operations);
    
    const executionTime = Date.now() - startTime;
    this.logger.debug('[PERFORMANCE] Database operations completed:', {
      operationCount: operations.length,
      executionTime: `${executionTime}ms`
    });
    
    return results;
  }

  /**
   * Optimize AI calls by batching similar requests
   */
  async optimizeAICalls(calls: { key: string; call: () => Promise<any> }[]): Promise<{ [key: string]: any }> {
    const startTime = Date.now();
    const results: { [key: string]: any } = {};
    
    this.logger.debug('[PERFORMANCE] Optimizing AI calls:', { count: calls.length });
    
    // Group calls by similarity (for potential caching)
    const batches = this.groupAICallsByType(calls);
    
    for (const batch of batches) {
      // Execute batch in parallel
      const promises = batch.map(async ({ key, call }) => {
        const result = await call();
        return { key, result };
      });
      
      const batchResults = await Promise.all(promises);
      batchResults.forEach(({ key, result }) => {
        results[key] = result;
      });
    }
    
    const executionTime = Date.now() - startTime;
    this.logger.debug('[PERFORMANCE] AI calls completed:', {
      totalCalls: calls.length,
      batchCount: batches.length,
      executionTime: `${executionTime}ms`
    });
    
    return results;
  }

  /**
   * Group AI calls by type for better batching
   */
  private groupAICallsByType(calls: { key: string; call: () => Promise<any> }[]): { key: string; call: () => Promise<any> }[][] {
    // Simple batching - group by key patterns
    const batches: { key: string; call: () => Promise<any> }[][] = [];
    const batchSize = 5; // Max 5 calls per batch
    
    for (let i = 0; i < calls.length; i += batchSize) {
      batches.push(calls.slice(i, i + batchSize));
    }
    
    return batches;
  }

  /**
   * Get performance metrics for monitoring
   */
  getPerformanceMetrics(): any {
    return {
      cacheStats: this.cacheService.getCacheStats(),
      timestamp: new Date().toISOString(),
      optimizerStatus: 'active'
    };
  }
} 