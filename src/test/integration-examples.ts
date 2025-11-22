/**
 * Integration Examples for Alfred v2 Multi-Agent System
 * These examples demonstrate real-world usage scenarios
 */

export const integrationExamples = {
  // Simple single-agent requests
  singleAgent: {
    emailSearch: {
      request: {
        userId: 'user-123',
        message: 'Show me emails from Amazon this week',
        conversationId: 'conv-001'
      },
      expectedResponse: {
        success: true,
        mode: 'single-agent',
        result: {
          emails: [
            {
              id: 'msg-001',
              subject: 'Your Amazon order has shipped',
              from: 'ship-confirm@amazon.com',
              date: '2024-01-15T10:30:00Z',
              snippet: 'Your order #123-456 has been shipped...'
            }
          ],
          count: 1
        }
      }
    },

    calendarCreate: {
      request: {
        userId: 'user-123',
        message: 'Schedule a meeting with John tomorrow at 2 PM',
        conversationId: 'conv-002'
      },
      expectedResponse: {
        success: true,
        mode: 'single-agent',
        confirmationRequired: true,
        confirmationData: {
          message: 'Would you like to create this calendar event?',
          preview: {
            summary: 'Meeting with John',
            startTime: '2024-01-16T14:00:00Z',
            endTime: '2024-01-16T15:00:00Z'
          },
          action: 'confirm_create_event'
        }
      }
    },

    documentCreate: {
      request: {
        userId: 'user-123',
        message: 'Create a document titled "Meeting Notes" with today\'s agenda',
        conversationId: 'conv-003'
      },
      expectedResponse: {
        success: true,
        mode: 'single-agent',
        confirmationRequired: true,
        confirmationData: {
          message: 'Would you like to create this document?',
          preview: {
            title: 'Meeting Notes',
            content: 'Meeting agenda for today...',
            documentId: 'doc-temp-123'
          },
          action: 'confirm_create_doc'
        }
      }
    }
  },

  // Complex multi-agent workflows
  multiAgent: {
    bigBasketWorkflow: {
      request: {
        userId: 'user-123',
        message: 'Check all BigBasket emails from this month, summarize them, put it in a doc, and send it to my dad',
        conversationId: 'conv-004'
      },
      expectedWorkflow: {
        steps: [
          {
            id: 'step-0',
            name: 'Search BigBasket emails',
            agentType: 'email-agent',
            capability: 'email:search'
          },
          {
            id: 'step-1',
            name: 'Summarize emails',
            agentType: 'email-agent',
            capability: 'email:summarize'
          },
          {
            id: 'step-2',
            name: 'Create document with summary',
            agentType: 'docs-agent',
            capability: 'docs:create',
            requiresConfirmation: true
          },
          {
            id: 'step-3',
            name: 'Send email to dad',
            agentType: 'email-agent',
            capability: 'email:send',
            requiresConfirmation: true
          }
        ]
      },
      expectedResponse: {
        success: true,
        mode: 'multi-agent',
        workflowId: 'workflow-abc-123',
        confirmationPending: {
          message: 'Would you like to create this document?',
          preview: {
            title: 'BigBasket Orders Summary - January 2024',
            content: 'Summary of 5 BigBasket orders from this month...'
          }
        }
      }
    },

    calendarDocsIntegration: {
      request: {
        userId: 'user-123',
        message: 'Check my calendar for tomorrow, create a meeting agenda document, and send it to all attendees',
        conversationId: 'conv-005'
      },
      expectedWorkflow: {
        steps: [
          {
            id: 'step-0',
            name: 'List tomorrow\'s calendar events',
            agentType: 'calendar-agent',
            capability: 'calendar:list'
          },
          {
            id: 'step-1',
            name: 'Create meeting agenda document',
            agentType: 'docs-agent',
            capability: 'docs:create',
            requiresConfirmation: true
          },
          {
            id: 'step-2',
            name: 'Send agenda to attendees',
            agentType: 'email-agent',
            capability: 'email:send',
            requiresConfirmation: true
          }
        ]
      }
    },

    dataAnalysisWorkflow: {
      request: {
        userId: 'user-123',
        message: 'Analyze my expense sheet, create a summary presentation, and schedule a meeting to discuss it',
        conversationId: 'conv-006'
      },
      expectedWorkflow: {
        steps: [
          {
            id: 'step-0',
            name: 'Analyze expense spreadsheet',
            agentType: 'sheets-agent',
            capability: 'sheets:analyze'
          },
          {
            id: 'step-1',
            name: 'Create summary presentation',
            agentType: 'slides-agent',
            capability: 'slides:create',
            requiresConfirmation: true
          },
          {
            id: 'step-2',
            name: 'Schedule review meeting',
            agentType: 'calendar-agent',
            capability: 'calendar:create',
            requiresConfirmation: true
          }
        ]
      }
    }
  },

  // Confirmation flow examples
  confirmationFlows: {
    emailConfirmation: {
      request: {
        userId: 'user-123',
        message: 'yes',
        confirmationData: {
          action: 'send_email',
          draftId: 'draft-123',
          to: 'dad@example.com',
          subject: 'BigBasket Summary',
          body: 'Hi Dad, here is the summary of my BigBasket orders...'
        }
      },
      expectedResponse: {
        success: true,
        mode: 'single-agent',
        result: {
          messageId: 'msg-sent-123',
          status: 'sent'
        }
      }
    },

    calendarConfirmation: {
      request: {
        userId: 'user-123',
        message: 'confirm',
        confirmationData: {
          action: 'confirm_create_event',
          summary: 'Team Meeting',
          startTime: '2024-01-20T14:00:00Z',
          endTime: '2024-01-20T15:00:00Z',
          attendees: ['john@example.com', 'sarah@example.com']
        }
      },
      expectedResponse: {
        success: true,
        mode: 'single-agent',
        result: {
          eventId: 'event-123',
          status: 'created'
        }
      }
    },

    documentConfirmation: {
      request: {
        userId: 'user-123',
        message: 'proceed',
        confirmationData: {
          action: 'confirm_create_doc',
          title: 'Meeting Notes',
          content: 'Meeting agenda and notes...'
        }
      },
      expectedResponse: {
        success: true,
        mode: 'single-agent',
        result: {
          documentId: 'doc-123',
          url: 'https://docs.google.com/document/d/doc-123/edit'
        }
      }
    }
  },

  // Error handling examples
  errorHandling: {
    invalidUser: {
      request: {
        userId: 'invalid-user',
        message: 'Send an email',
        conversationId: 'conv-error-001'
      },
      expectedResponse: {
        success: false,
        mode: 'single-agent',
        error: 'User not found'
      }
    },

    emptyMessage: {
      request: {
        userId: 'user-123',
        message: '',
        conversationId: 'conv-error-002'
      },
      expectedResponse: {
        success: false,
        mode: 'single-agent',
        error: 'Message cannot be empty'
      }
    },

    agentFailure: {
      request: {
        userId: 'user-123',
        message: 'Send email to invalid-email-address',
        conversationId: 'conv-error-003'
      },
      expectedResponse: {
        success: false,
        mode: 'single-agent',
        error: 'Invalid email address'
      }
    }
  },

  // Workflow management examples
  workflowManagement: {
    getStatus: {
      request: {
        workflowId: 'workflow-abc-123'
      },
      expectedResponse: {
        workflowId: 'workflow-abc-123',
        status: 'paused',
        currentStep: 'step-2',
        completedSteps: ['step-0', 'step-1'],
        failedSteps: [],
        confirmationPending: {
          stepId: 'step-2',
          message: 'Would you like to create this document?',
          preview: {
            title: 'BigBasket Summary',
            content: 'Summary content...'
          }
        }
      }
    },

    confirmWorkflow: {
      request: {
        workflowId: 'workflow-abc-123',
        confirmed: true,
        userId: 'user-123'
      },
      expectedResponse: {
        response: 'Workflow resumed and continuing execution.'
      }
    },

    cancelWorkflow: {
      request: {
        workflowId: 'workflow-abc-123',
        confirmed: false,
        userId: 'user-123'
      },
      expectedResponse: {
        response: 'Workflow cancelled.'
      }
    }
  }
};

// Test scenarios for different complexity levels
export const testScenarios = {
  simple: [
    'Show me emails from this week',
    'Create a calendar event for tomorrow',
    'Make a new document',
    'List my meetings today'
  ],

  medium: [
    'Find all emails from Amazon and summarize them',
    'Create a meeting agenda for tomorrow\'s standup',
    'Analyze my expense spreadsheet data',
    'Schedule a follow-up meeting with the team'
  ],

  complex: [
    'Check BigBasket emails, summarize them, create a doc, and send to dad',
    'Review calendar, create agenda, email to attendees',
    'Analyze expenses, create presentation, schedule review meeting',
    'Find project emails, create status report, send to stakeholders'
  ],

  veryComplex: [
    'Search for all emails about Project Alpha from last month, create a comprehensive status report in a document, generate a presentation with key metrics, schedule a review meeting with all stakeholders, and send the documents to the team before the meeting',
    'Find all customer feedback emails from this quarter, categorize them by sentiment, create a summary report, generate charts in a spreadsheet, create a presentation with insights, and schedule a meeting with the product team to discuss improvements'
  ]
};

// Response time expectations for different complexity levels
export const performanceExpectations = {
  simple: {
    maxResponseTime: 2000, // 2 seconds
    expectedAgents: 1,
    expectedSteps: 1
  },
  medium: {
    maxResponseTime: 5000, // 5 seconds
    expectedAgents: 1,
    expectedSteps: 2
  },
  complex: {
    maxResponseTime: 15000, // 15 seconds
    expectedAgents: 2-3,
    expectedSteps: 3-4
  },
  veryComplex: {
    maxResponseTime: 30000, // 30 seconds
    expectedAgents: 3-5,
    expectedSteps: 5-8
  }
};