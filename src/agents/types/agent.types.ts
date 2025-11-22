export enum AgentStatus {
  IDLE = 'idle',
  BUSY = 'busy',
  ERROR = 'error',
  OFFLINE = 'offline',
}

export enum AgentCapability {
  // Email capabilities
  EMAIL_SEND = 'email:send',
  EMAIL_DRAFT = 'email:draft',
  EMAIL_READ = 'email:read',
  EMAIL_SEARCH = 'email:search',
  EMAIL_SUMMARIZE = 'email:summarize',
  EMAIL_REPLY = 'email:reply',
  EMAIL_FORWARD = 'email:forward',
  
  // Calendar capabilities
  CALENDAR_CREATE = 'calendar:create',
  CALENDAR_UPDATE = 'calendar:update',
  CALENDAR_DELETE = 'calendar:delete',
  CALENDAR_LIST = 'calendar:list',
  CALENDAR_FIND_TIME = 'calendar:find_time',
  
  // Docs capabilities
  DOCS_CREATE = 'docs:create',
  DOCS_UPDATE = 'docs:update',
  DOCS_READ = 'docs:read',
  DOCS_EXPORT = 'docs:export',
  
  // Sheets capabilities
  SHEETS_CREATE = 'sheets:create',
  SHEETS_UPDATE = 'sheets:update',
  SHEETS_READ = 'sheets:read',
  SHEETS_ANALYZE = 'sheets:analyze',
  
  // Slides capabilities
  SLIDES_CREATE = 'slides:create',
  SLIDES_UPDATE = 'slides:update',
  SLIDES_READ = 'slides:read',
  
  // General capabilities
  SUMMARIZE = 'general:summarize',
  PLAN = 'general:plan',
  CONFIRM = 'general:confirm',
}

export interface AgentContext {
  userId: string;
  conversationId?: string;
  stepId?: string;
  workflowId?: string;
  previousMessages?: any[];
  sharedState?: Record<string, any>;
  availableContext?: {
    emailData: any[];
    summaries: any[];
    documents: any[];
    previousActions: any[];
  };
}

export interface AgentTask {
  id: string;
  type: AgentCapability;
  input: any;
  context: AgentContext;
  priority?: number;
  dependencies?: string[];
  requiresConfirmation?: boolean;
}

export interface AgentResult {
  taskId: string;
  agentId: string;
  success: boolean;
  output?: any;
  error?: string;
  nextTasks?: AgentTask[];
  confirmationRequired?: {
    message: string;
    preview: any;
    action: string;
  };
}

export interface Agent {
  id: string;
  name: string;
  description: string;
  capabilities: AgentCapability[];
  status: AgentStatus;
  
  initialize(): Promise<void>;
  canHandle(task: AgentTask): boolean;
  execute(task: AgentTask): Promise<AgentResult>;
  shutdown(): Promise<void>;
}