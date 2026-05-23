import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp, type BuiltApp } from "../src/http/server.js";
import { runMigrationsOnPool } from "../src/infrastructure/migrate.js";
import { PreferencesRepository } from "../src/infrastructure/repositories.js";
import type { AppLogger } from "../src/infrastructure/logger.js";
import type { DatabasePool } from "../src/infrastructure/db.js";

const { Pool } = pg;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeIfDatabase = testDatabaseUrl ? describe : describe.skip;
const testApiKey = "integration-api-key";

const createSilentLogger = () =>
  ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    child: () => createSilentLogger()
  }) as unknown as AppLogger;

describeIfDatabase("HTTP + PostgreSQL integration", () => {
  let pool: pg.Pool;
  let built: BuiltApp;

  beforeAll(async () => {
    process.env.API_KEY = testApiKey;
    process.env.EVALUATE_RATE_LIMIT_MAX = "2";
    process.env.EVALUATE_RATE_LIMIT_WINDOW = "1 minute";
    pool = new Pool({ connectionString: testDatabaseUrl });
    await pool.query("DROP SCHEMA IF EXISTS public CASCADE");
    await pool.query("CREATE SCHEMA public");
    await runMigrationsOnPool(pool);

    built = await buildApp({
      pool,
      logger: createSilentLogger()
    });
    await built.policyCache.refresh();
  });

  afterAll(async () => {
    delete process.env.API_KEY;
    delete process.env.EVALUATE_RATE_LIMIT_MAX;
    delete process.env.EVALUATE_RATE_LIMIT_WINDOW;
    await built?.app.close();
    await pool?.end();
  });

  it("returns seeded defaults through the real HTTP route", async () => {
    const response = await built.app.inject({
      method: "GET",
      url: "/users/integration-new-user/preferences",
      headers: authHeaders()
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      userId: "integration-new-user",
      preferences: expect.arrayContaining([
        { notificationType: "transactional_email", channel: "email", enabled: true },
        { notificationType: "marketing_email", channel: "email", enabled: false },
        { notificationType: "transactional_push", channel: "push", enabled: true },
        { notificationType: "marketing_push", channel: "push", enabled: true }
      ])
    });
  });

  it("updates preferences idempotently over HTTP and leaves one SQL row per preference", async () => {
    const payload = {
      preferences: [{ notificationType: "marketing_email", channel: "email", enabled: false }],
      quietHours: {
        enabled: true,
        startLocalTime: "22:00",
        endLocalTime: "08:00",
        timezone: "Asia/Saigon"
      }
    };

    for (let index = 0; index < 2; index += 1) {
      const response = await built.app.inject({
        method: "POST",
        url: "/users/integration-user/preferences",
        headers: authHeaders(),
        payload
      });

      expect(response.statusCode).toBe(200);
    }

    const preferences = await pool.query(
      `
      SELECT notification_type, channel, enabled, count(*)::int AS row_count
      FROM user_preferences
      WHERE user_id = $1
      GROUP BY notification_type, channel, enabled
      `,
      ["integration-user"]
    );
    const quietHours = await pool.query("SELECT count(*)::int AS row_count FROM user_quiet_hours WHERE user_id = $1", [
      "integration-user"
    ]);

    expect(preferences.rows).toEqual([
      {
        notification_type: "marketing_email",
        channel: "email",
        enabled: false,
        row_count: 1
      }
    ]);
    expect(quietHours.rows[0].row_count).toBe(1);
  });

  it("evaluates through HTTP using PostgreSQL-backed preferences and policy cache", async () => {
    const response = await built.app.inject({
      method: "POST",
      url: "/evaluate",
      headers: authHeaders(),
      payload: {
        userId: "integration-user",
        notificationType: "marketing_email",
        channel: "email",
        region: "EU",
        datetime: "2026-05-21T21:30:00Z"
      }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      decision: "deny",
      reason: "blocked_by_global_policy",
      policySource: "cache"
    });
  });

  it("rejects invalid evaluate type/channel pair through Fastify JSON Schema validation", async () => {
    const response = await built.app.inject({
      method: "POST",
      url: "/evaluate",
      headers: authHeaders(),
      remoteAddress: "10.10.10.10",
      payload: {
        userId: "schema-user",
        notificationType: "marketing_email",
        channel: "push",
        region: "EU",
        datetime: "2026-05-21T21:30:00Z"
      }
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects invalid evaluate datetime through Fastify JSON Schema validation", async () => {
    const response = await built.app.inject({
      method: "POST",
      url: "/evaluate",
      headers: authHeaders(),
      remoteAddress: "10.10.10.11",
      payload: {
        userId: "schema-user",
        notificationType: "marketing_email",
        channel: "email",
        region: "EU",
        datetime: "not-a-date"
      }
    });

    expect(response.statusCode).toBe(400);
  });

  it("rate limits the evaluate endpoint", async () => {
    const payload = {
      userId: "rate-limit-user",
      notificationType: "transactional_email",
      channel: "email",
      region: "US",
      datetime: "2026-05-21T21:30:00Z"
    };
    const remoteAddress = "10.10.10.20";

    const first = await built.app.inject({ method: "POST", url: "/evaluate", headers: authHeaders(), payload, remoteAddress });
    const second = await built.app.inject({ method: "POST", url: "/evaluate", headers: authHeaders(), payload, remoteAddress });
    const third = await built.app.inject({ method: "POST", url: "/evaluate", headers: authHeaders(), payload, remoteAddress });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(third.statusCode).toBe(429);
  });

  it("requires api key for protected endpoints", async () => {
    const unauthorized = await built.app.inject({
      method: "GET",
      url: "/users/integration-new-user/preferences"
    });
    const health = await built.app.inject({
      method: "GET",
      url: "/health"
    });

    expect(unauthorized.statusCode).toBe(401);
    expect(health.statusCode).toBe(200);
  });

  it("returns 500 for unexpected infrastructure errors instead of 400", async () => {
    const brokenPool = {
      query: vi.fn().mockRejectedValue(new Error("database unavailable")),
      connect: vi.fn()
    } as unknown as DatabasePool;
    const brokenApp = await buildApp({
      pool: brokenPool,
      logger: createSilentLogger()
    });

    try {
      const response = await brokenApp.app.inject({
        method: "GET",
        url: "/users/db-error/preferences",
        headers: authHeaders()
      });

      expect(response.statusCode).toBe(500);
    } finally {
      await brokenApp.app.close();
    }
  });

  it("fails app startup for invalid evaluate rate limit config", async () => {
    const previous = process.env.EVALUATE_RATE_LIMIT_MAX;
    try {
      process.env.EVALUATE_RATE_LIMIT_MAX = "not-a-number";

      await expect(
        buildApp({
          pool,
          logger: createSilentLogger()
        })
      ).rejects.toThrow("EVALUATE_RATE_LIMIT_MAX must be a positive integer");
    } finally {
      if (previous === undefined) {
        delete process.env.EVALUATE_RATE_LIMIT_MAX;
      } else {
        process.env.EVALUATE_RATE_LIMIT_MAX = previous;
      }
    }
  });

  it("rolls back repository transaction when a later write fails", async () => {
    const repository = new PreferencesRepository(pool);

    await expect(
      repository.withTransaction(async (transaction) => {
        await transaction.upsertUserPreferences("rollback-user", [
          { notificationType: "marketing_email", channel: "email", enabled: true }
        ]);
        await transaction.upsertUserPreferences("rollback-user", [
          { notificationType: "not_a_real_type", channel: "email", enabled: true } as never
        ]);
      })
    ).rejects.toThrow();

    const result = await pool.query("SELECT count(*)::int AS row_count FROM user_preferences WHERE user_id = $1", [
      "rollback-user"
    ]);
    expect(result.rows[0].row_count).toBe(0);
  });
});

const authHeaders = () => ({
  "x-api-key": testApiKey
});
