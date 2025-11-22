import { Injectable, Logger } from '@nestjs/common';
import { Agent, AgentCapability, AgentTask } from '../types/agent.types';

@Injectable()
export class AgentRegistry {
  private readonly logger = new Logger(AgentRegistry.name);
  private agents = new Map<string, Agent>();
  private capabilityMap = new Map<AgentCapability, string[]>();

  registerAgent(agent: Agent): void {
    this.logger.log(`Registering agent: ${agent.name} with ID: ${agent.id}`);
    this.agents.set(agent.id, agent);
    
    // Update capability map
    for (const capability of agent.capabilities) {
      const agentIds = this.capabilityMap.get(capability) || [];
      agentIds.push(agent.id);
      this.capabilityMap.set(capability, agentIds);
    }
  }

  unregisterAgent(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) return;

    this.logger.log(`Unregistering agent: ${agent.name}`);
    this.agents.delete(agentId);
    
    // Update capability map
    for (const capability of agent.capabilities) {
      const agentIds = this.capabilityMap.get(capability) || [];
      const filtered = agentIds.filter(id => id !== agentId);
      if (filtered.length > 0) {
        this.capabilityMap.set(capability, filtered);
      } else {
        this.capabilityMap.delete(capability);
      }
    }
  }

  getAgent(agentId: string): Agent | undefined {
    return this.agents.get(agentId);
  }

  getAllAgents(): Agent[] {
    return Array.from(this.agents.values());
  }

  findAgentsByCapability(capability: AgentCapability): Agent[] {
    const agentIds = this.capabilityMap.get(capability) || [];
    return agentIds
      .map(id => this.agents.get(id))
      .filter(agent => agent !== undefined) as Agent[];
  }

  findAgentForTask(task: AgentTask): Agent | undefined {
    const agents = this.findAgentsByCapability(task.type);
    
    if (agents.length === 0) {
      this.logger.warn(`No agents found for capability: ${task.type}`);
      return undefined;
    }

    // For now, return the first available agent
    // In future, we can add more sophisticated selection logic
    // (e.g., based on agent load, performance, etc.)
    const availableAgents = agents.filter(agent => agent.status === 'idle');
    
    if (availableAgents.length > 0) {
      return availableAgents[0];
    }
    
    // If no idle agents, return any agent
    return agents[0];
  }

  async initializeAllAgents(): Promise<void> {
    this.logger.log('Initializing all registered agents');
    const promises = Array.from(this.agents.values()).map(agent => 
      agent.initialize().catch(error => {
        this.logger.error(`Failed to initialize agent ${agent.name}:`, error);
      })
    );
    await Promise.all(promises);
  }

  async shutdownAllAgents(): Promise<void> {
    this.logger.log('Shutting down all registered agents');
    const promises = Array.from(this.agents.values()).map(agent => 
      agent.shutdown().catch(error => {
        this.logger.error(`Failed to shutdown agent ${agent.name}:`, error);
      })
    );
    await Promise.all(promises);
  }

  getCapabilities(): AgentCapability[] {
    return Array.from(this.capabilityMap.keys());
  }

  getAgentsByStatus(status: string): Agent[] {
    return Array.from(this.agents.values()).filter(agent => agent.status === status);
  }
}