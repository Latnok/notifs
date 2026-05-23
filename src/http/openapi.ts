import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import { channels, notificationTypes } from "../domain/types.js";

const notificationTypeSchema = {
  type: "string",
  enum: notificationTypes
} as const;

const channelSchema = {
  type: "string",
  enum: channels
} as const;

const preferenceSchema = {
  type: "object",
  required: ["notificationType", "channel", "enabled"],
  properties: {
    notificationType: notificationTypeSchema,
    channel: channelSchema,
    enabled: { type: "boolean" }
  },
  additionalProperties: false
} as const;

const preferenceInputSchema = {
  type: "object",
  required: ["notificationType", "channel", "enabled"],
  properties: {
    notificationType: notificationTypeSchema,
    channel: channelSchema,
    enabled: { type: "boolean" }
  },
  additionalProperties: false,
  allOf: [
    {
      if: {
        properties: {
          notificationType: { enum: ["transactional_email", "marketing_email"] }
        }
      },
      then: {
        properties: {
          channel: { const: "email" }
        }
      }
    },
    {
      if: {
        properties: {
          notificationType: { enum: ["transactional_push", "marketing_push"] }
        }
      },
      then: {
        properties: {
          channel: { const: "push" }
        }
      }
    }
  ]
} as const;

const quietHoursSchema = {
  type: "object",
  required: ["enabled", "startLocalTime", "endLocalTime", "timezone"],
  properties: {
    enabled: { type: "boolean" },
    startLocalTime: {
      type: "string",
      pattern: "^([01]\\d|2[0-3]):([0-5]\\d)$",
      examples: ["22:00"]
    },
    endLocalTime: {
      type: "string",
      pattern: "^([01]\\d|2[0-3]):([0-5]\\d)$",
      examples: ["08:00"]
    },
    timezone: {
      type: "string",
      examples: ["Asia/Saigon", "Europe/Berlin"]
    }
  },
  additionalProperties: false
} as const;

const errorSchema = {
  type: "object",
  properties: {
    statusCode: { type: "number" },
    error: { type: "string" },
    message: { type: "string" }
  }
} as const;

const rateLimitErrorSchema = {
  type: "object",
  properties: {
    statusCode: { type: "number", enum: [429] },
    error: { type: "string" },
    message: { type: "string" }
  }
} as const;

export const registerOpenApi = async (app: FastifyInstance<any, any, any, any>): Promise<void> => {
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Notification Preferences Service",
        description:
          "REST API for notification preferences, quiet hours, regional policies and send evaluation decisions.",
        version: "1.0.0"
      },
      tags: [
        { name: "Preferences", description: "User notification preferences and quiet hours" },
        { name: "Evaluation", description: "Notification send decision checks" },
        { name: "Admin", description: "Operational endpoints" },
        { name: "System", description: "Health and metrics endpoints" }
      ],
      components: {
        securitySchemes: {
          ApiKeyAuth: {
            type: "apiKey",
            in: "header",
            name: "x-api-key"
          }
        }
      },
      security: [{ ApiKeyAuth: [] }]
    }
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: true
    }
  });
};

export const healthSchema = {
  tags: ["System"],
  summary: "Health check",
  security: [],
  response: {
    200: {
      type: "object",
      required: ["status"],
      properties: {
        status: { type: "string", enum: ["ok"] }
      }
    }
  }
} as const;

export const getPreferencesSchema = {
  tags: ["Preferences"],
  summary: "Get effective user preferences",
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string", minLength: 1, examples: ["user-1"] }
    }
  },
  response: {
    200: {
      type: "object",
      required: ["userId", "preferences"],
      properties: {
        userId: { type: "string" },
        preferences: {
          type: "array",
          items: preferenceSchema
        },
        quietHours: {
          anyOf: [quietHoursSchema, { type: "null" }]
        }
      }
    }
  }
} as const;

export const updatePreferencesSchema = {
  tags: ["Preferences"],
  summary: "Set user preferences and quiet hours",
  description: "Idempotent update. The request sets final enabled values instead of toggling state.",
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string", minLength: 1, examples: ["user-1"] }
    }
  },
  body: {
    type: "object",
    properties: {
      preferences: {
        type: "array",
        items: preferenceInputSchema
      },
      quietHours: quietHoursSchema
    },
    additionalProperties: false,
    anyOf: [{ required: ["preferences"] }, { required: ["quietHours"] }],
    examples: [
      {
        preferences: [{ notificationType: "marketing_email", channel: "email", enabled: false }],
        quietHours: {
          enabled: true,
          startLocalTime: "22:00",
          endLocalTime: "08:00",
          timezone: "Asia/Saigon"
        }
      }
    ]
  },
  response: {
    200: getPreferencesSchema.response[200],
    400: errorSchema
  }
} as const;

export const evaluateSchema = {
  tags: ["Evaluation"],
  summary: "Evaluate if a notification can be sent",
  body: {
    type: "object",
    required: ["userId", "notificationType", "channel", "region", "datetime"],
    properties: {
      userId: { type: "string", minLength: 1, examples: ["user-1"] },
      notificationType: notificationTypeSchema,
      channel: channelSchema,
      region: { type: "string", minLength: 1, examples: ["EU"] },
      datetime: {
        type: "string",
        format: "date-time",
        examples: ["2026-05-21T21:30:00Z"]
      }
    },
    additionalProperties: false,
    allOf: [
      {
        if: {
          properties: {
            notificationType: { enum: ["transactional_email", "marketing_email"] }
          }
        },
        then: {
          properties: {
            channel: { const: "email" }
          }
        }
      },
      {
        if: {
          properties: {
            notificationType: { enum: ["transactional_push", "marketing_push"] }
          }
        },
        then: {
          properties: {
            channel: { const: "push" }
          }
        }
      }
    ]
  },
  response: {
    200: {
      type: "object",
      required: ["decision", "reason", "policySource"],
      properties: {
        decision: { type: "string", enum: ["allow", "deny"] },
        reason: {
          type: "string",
          examples: ["blocked_by_global_policy", "allowed_by_default"]
        },
        policySource: { type: "string", enum: ["cache", "database", "none"] }
      }
    },
    400: errorSchema,
    429: rateLimitErrorSchema
  }
} as const;

export const refreshPoliciesSchema = {
  tags: ["Admin"],
  summary: "Refresh regional policy cache",
  response: {
    200: {
      type: "object",
      required: ["status"],
      properties: {
        status: { type: "string", enum: ["ok"] }
      }
    },
    500: errorSchema
  }
} as const;

export const metricsSchema = {
  tags: ["System"],
  summary: "Prometheus metrics",
  response: {
    200: {
      type: "string",
      description: "Prometheus text exposition format"
    }
  }
} as const;
