import Fastify from "fastify";
import sensible from "@fastify/sensible";
import rateLimit from "@fastify/rate-limit";
import crypto from "node:crypto";
import { isDomainValidationError } from "../domain/errors.js";
import type { DatabasePool } from "../infrastructure/db.js";
import { createPool } from "../infrastructure/db.js";
import { createLogger, type AppLogger } from "../infrastructure/logger.js";
import { Metrics } from "../infrastructure/metrics.js";
import { GlobalPolicyRepository, PreferencesRepository } from "../infrastructure/repositories.js";
import { RegionalPolicyCache } from "../infrastructure/regionalPolicyCache.js";
import { AlertService } from "../application/alertService.js";
import { EvaluateService } from "../application/evaluateService.js";
import { PreferencesService } from "../application/preferencesService.js";
import {
  evaluateSchema,
  getPreferencesSchema,
  healthSchema,
  metricsSchema,
  refreshPoliciesSchema,
  registerOpenApi,
  updatePreferencesSchema
} from "./openapi.js";
import { requireUserId, validatedEvaluationInput, validatedPreferencesUpdate } from "./validation.js";
import { loadHttpConfig } from "./config.js";
import { registerApiKeyAuth } from "./auth.js";

export interface AppDependencies {
  pool?: DatabasePool;
  logger?: AppLogger;
}

export interface BuiltApp {
  app: ReturnType<typeof Fastify>;
  policyCache: RegionalPolicyCache;
  metrics: Metrics;
  pool: DatabasePool;
}

export const buildApp = async (dependencies: AppDependencies = {}): Promise<BuiltApp> => {
  const logger = dependencies.logger ?? createLogger();
  const ownsPool = !dependencies.pool;
  const pool = dependencies.pool ?? createPool();
  const httpConfig = loadHttpConfig();
  const metrics = new Metrics();
  const preferencesRepository = new PreferencesRepository(pool);
  const policyRepository = new GlobalPolicyRepository(pool);
  const policyCache = new RegionalPolicyCache(policyRepository, logger);
  const alerts = new AlertService(logger, metrics);
  const preferencesService = new PreferencesService(preferencesRepository, logger, metrics, alerts);
  const evaluateService = new EvaluateService(
    preferencesService,
    preferencesRepository,
    policyRepository,
    policyCache,
    logger,
    metrics,
    alerts
  );

  const app = Fastify({
    loggerInstance: logger,
    genReqId: (request) => String(request.headers["x-request-id"] ?? crypto.randomUUID())
  });

  await app.register(sensible);
  await app.register(rateLimit, {
    global: false
  });
  await registerOpenApi(app);
  await registerApiKeyAuth(app, httpConfig.apiKey);

  app.get("/health", { schema: healthSchema }, async () => ({ status: "ok" }));

  app.get("/users/:id/preferences", { schema: getPreferencesSchema }, async (request) => {
    const userId = requireUserId(request.params);
    return preferencesService.getUserPreferences(userId);
  });

  app.post("/users/:id/preferences", { schema: updatePreferencesSchema }, async (request, reply) => {
    try {
      const userId = requireUserId(request.params);
      const command = validatedPreferencesUpdate(request.body);
      return await preferencesService.updateUserPreferences(userId, command, request.id);
    } catch (error) {
      if (isDomainValidationError(error)) {
        return reply.badRequest(error.message);
      }
      throw error;
    }
  });

  app.post(
    "/evaluate",
    {
      schema: evaluateSchema,
      config: {
        rateLimit: {
          max: httpConfig.evaluateRateLimitMax,
          timeWindow: httpConfig.evaluateRateLimitWindow
        }
      }
    },
    async (request, reply) => {
      try {
        const input = validatedEvaluationInput(request.body);
        return await evaluateService.evaluate(input, request.id);
      } catch (error) {
        if (isDomainValidationError(error)) {
          return reply.badRequest(error.message);
        }
        throw error;
      }
    }
  );

  app.post("/admin/policies/refresh", { schema: refreshPoliciesSchema }, async (_request, reply) => {
    try {
      await policyCache.refresh();
      metrics.recordPolicyCacheRefresh("success");
      return { status: "ok" };
    } catch (error) {
      metrics.recordPolicyCacheRefresh("failure");
      logger.error({
        event: "regional_policy_cache.refresh.failed",
        error: error instanceof Error ? error.message : String(error)
      });
      return reply.internalServerError("failed to refresh policy cache");
    }
  });

  app.get("/metrics", { schema: metricsSchema }, async (_request, reply) => {
    reply.header("Content-Type", metrics.registry.contentType);
    return metrics.registry.metrics();
  });

  app.addHook("onClose", async () => {
    if (ownsPool) {
      await pool.end();
    }
  });

  policyCache
    .warmup()
    .then(() => metrics.recordPolicyCacheRefresh("success"))
    .catch((error) => {
      metrics.recordPolicyCacheRefresh("failure");
      logger.error({
        event: "regional_policy_cache.warmup.failed",
        error: error instanceof Error ? error.message : String(error)
      });
    });

  return { app, policyCache, metrics, pool };
};
