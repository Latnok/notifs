import { describe, expect, it, vi } from "vitest";
import type { GlobalPolicyRepository, PreferencesRepository } from "../src/infrastructure/repositories.js";
import { RegionalPolicyCache } from "../src/infrastructure/regionalPolicyCache.js";
import { Metrics } from "../src/infrastructure/metrics.js";
import { AlertService } from "../src/application/alertService.js";
import { EvaluateService } from "../src/application/evaluateService.js";
import { PreferencesService } from "../src/application/preferencesService.js";
import type { AppLogger } from "../src/infrastructure/logger.js";
import type { Channel, GlobalPolicy, NotificationType, Preference, QuietHours } from "../src/domain/types.js";

const defaults: Preference[] = [
  { notificationType: "transactional_email", channel: "email", enabled: true },
  { notificationType: "marketing_email", channel: "email", enabled: false },
  { notificationType: "transactional_push", channel: "push", enabled: true },
  { notificationType: "marketing_push", channel: "push", enabled: true }
];

class FakePreferencesRepository {
  userPreferences = new Map<string, Preference>();
  quietHours = new Map<string, QuietHours>();

  async getDefaultPreferences(): Promise<Preference[]> {
    return defaults;
  }

  async withTransaction<T>(operation: (repository: FakePreferencesRepository) => Promise<T>): Promise<T> {
    return operation(this);
  }

  async getUserPreferences(userId: string): Promise<Preference[]> {
    return [...this.userPreferences.entries()]
      .filter(([key]) => key.startsWith(`${userId}:`))
      .map(([, value]) => value);
  }

  async getUserPreference(userId: string, notificationType: NotificationType, channel: Channel): Promise<Preference | null> {
    return this.userPreferences.get(`${userId}:${notificationType}:${channel}`) ?? null;
  }

  async getDefaultPreference(notificationType: NotificationType, channel: Channel): Promise<Preference | null> {
    return defaults.find((entry) => entry.notificationType === notificationType && entry.channel === channel) ?? null;
  }

  async upsertUserPreferences(userId: string, preferences: Preference[]): Promise<void> {
    for (const preference of preferences) {
      this.userPreferences.set(`${userId}:${preference.notificationType}:${preference.channel}`, preference);
    }
  }

  async getQuietHours(userId: string): Promise<QuietHours | null> {
    return this.quietHours.get(userId) ?? null;
  }

  async upsertQuietHours(userId: string, quietHours: QuietHours): Promise<void> {
    this.quietHours.set(userId, quietHours);
  }
}

class FakePolicyRepository {
  policies: GlobalPolicy[] = [];
  findMatchingCalls = 0;
  failGetActivePolicies = false;

  async getActivePolicies(): Promise<GlobalPolicy[]> {
    if (this.failGetActivePolicies) {
      throw new Error("policy repository unavailable");
    }
    return this.policies.filter((policy) => policy.active);
  }

  async findMatchingPolicies(notificationType: NotificationType, channel: Channel, region: string): Promise<GlobalPolicy[]> {
    this.findMatchingCalls += 1;
    return this.policies.filter(
      (policy) =>
        policy.active &&
        policy.region === region &&
        (!policy.notificationType || policy.notificationType === notificationType) &&
        (!policy.channel || policy.channel === channel)
    );
  }
}

const createLogger = () =>
  ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }) as unknown as AppLogger;

const createServices = () => {
  const preferencesRepository = new FakePreferencesRepository();
  const policyRepository = new FakePolicyRepository();
  const logger = createLogger();
  const metrics = new Metrics();
  const alerts = new AlertService(logger, metrics);
  const preferencesService = new PreferencesService(
    preferencesRepository as unknown as PreferencesRepository,
    logger,
    metrics,
    alerts
  );
  const cache = new RegionalPolicyCache(policyRepository as unknown as GlobalPolicyRepository, logger);
  const evaluateService = new EvaluateService(
    preferencesService,
    preferencesRepository as unknown as PreferencesRepository,
    policyRepository as unknown as GlobalPolicyRepository,
    cache,
    logger,
    metrics,
    alerts
  );

  return { preferencesRepository, policyRepository, logger, metrics, preferencesService, evaluateService, cache };
};

describe("notification preferences service", () => {
  it("returns defaults for a new user", async () => {
    const { preferencesService } = createServices();

    const result = await preferencesService.getUserPreferences("user-1");

    expect(result.preferences).toEqual(expect.arrayContaining(defaults));
  });

  it("updates preferences idempotently", async () => {
    const { preferencesRepository, preferencesService } = createServices();
    const command = {
      preferences: [{ notificationType: "marketing_email", channel: "email", enabled: false } as const]
    };

    await preferencesService.updateUserPreferences("user-1", command);
    await preferencesService.updateUserPreferences("user-1", command);

    expect(preferencesRepository.userPreferences.size).toBe(1);
    expect((await preferencesService.getUserPreferences("user-1")).preferences).toContainEqual({
      notificationType: "marketing_email",
      channel: "email",
      enabled: false
    });
  });

  it("blocks marketing push during quiet hours but allows transactional push", async () => {
    const { preferencesService, evaluateService } = createServices();
    await preferencesService.updateUserPreferences("user-1", {
      quietHours: {
        enabled: true,
        startLocalTime: "22:00",
        endLocalTime: "08:00",
        timezone: "Asia/Saigon"
      }
    });

    await expect(
      evaluateService.evaluate({
        userId: "user-1",
        notificationType: "marketing_push",
        channel: "push",
        region: "VN",
        datetime: "2026-05-21T16:30:00Z"
      })
    ).resolves.toMatchObject({ decision: "deny", reason: "blocked_by_quiet_hours" });

    await expect(
      evaluateService.evaluate({
        userId: "user-1",
        notificationType: "transactional_push",
        channel: "push",
        region: "VN",
        datetime: "2026-05-21T16:30:00Z"
      })
    ).resolves.toMatchObject({ decision: "allow", reason: "allowed_transactional_during_quiet_hours" });
  });

  it("uses warmed regional policy cache before database fallback", async () => {
    const { policyRepository, evaluateService, cache } = createServices();
    policyRepository.policies = [
      {
        id: 1,
        notificationType: "marketing_email",
        channel: "email",
        region: "EU",
        decision: "deny",
        reason: "blocked_by_global_policy",
        active: true
      }
    ];
    await cache.warmup();

    const result = await evaluateService.evaluate({
      userId: "user-1",
      notificationType: "marketing_email",
      channel: "email",
      region: "EU",
      datetime: "2026-05-21T21:30:00Z"
    });

    expect(result).toMatchObject({
      decision: "deny",
      reason: "blocked_by_global_policy",
      policySource: "cache"
    });
    expect(policyRepository.findMatchingCalls).toBe(0);
  });

  it("falls back to database when regional policy cache is not warmed", async () => {
    const { policyRepository, evaluateService } = createServices();
    policyRepository.policies = [
      {
        id: 1,
        notificationType: "marketing_email",
        channel: "email",
        region: "EU",
        decision: "deny",
        reason: "blocked_by_global_policy",
        active: true
      }
    ];

    const result = await evaluateService.evaluate({
      userId: "user-1",
      notificationType: "marketing_email",
      channel: "email",
      region: "EU",
      datetime: "2026-05-21T21:30:00Z"
    });

    expect(result.policySource).toBe("database");
    expect(policyRepository.findMatchingCalls).toBe(1);
  });

  it("falls back to database after a failed regional policy cache refresh", async () => {
    const { policyRepository, evaluateService, cache } = createServices();
    policyRepository.policies = [
      {
        id: 1,
        notificationType: "marketing_email",
        channel: "email",
        region: "EU",
        decision: "deny",
        reason: "blocked_by_global_policy",
        active: true
      }
    ];
    await cache.warmup();

    policyRepository.failGetActivePolicies = true;
    await expect(cache.refresh()).rejects.toThrow("policy repository unavailable");

    const result = await evaluateService.evaluate({
      userId: "user-1",
      notificationType: "marketing_email",
      channel: "email",
      region: "EU",
      datetime: "2026-05-21T21:30:00Z"
    });

    expect(cache.isAvailable()).toBe(false);
    expect(result.policySource).toBe("database");
    expect(policyRepository.findMatchingCalls).toBe(1);
  });

  it("emits alerts for disabled transactional preferences and deny windows", async () => {
    const { preferencesService, evaluateService, logger } = createServices();

    await preferencesService.updateUserPreferences("user-1", {
      preferences: [
        { notificationType: "transactional_email", channel: "email", enabled: false },
        { notificationType: "transactional_push", channel: "push", enabled: false }
      ]
    });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "alert.transactional_preferences_all_disabled", userId: "user-1" })
    );

    for (let index = 0; index < 20; index += 1) {
      await evaluateService.evaluate({
        userId: "user-1",
        notificationType: "transactional_email",
        channel: "email",
        region: "US",
        datetime: "2026-05-21T21:30:00Z"
      });
    }

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "alert.transactional_denied_last_20", userId: "user-1" })
    );
  });

  it("emits alert when last 100 marketing evaluations are denied regardless of user", async () => {
    const { evaluateService, logger } = createServices();

    for (let index = 0; index < 100; index += 1) {
      await evaluateService.evaluate({
        userId: `user-${index}`,
        notificationType: "marketing_email",
        channel: "email",
        region: "US",
        datetime: "2026-05-21T21:30:00Z"
      });
    }

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "alert.marketing_denied_last_100" })
    );
    expect(
      vi.mocked(logger.warn).mock.calls.filter(([entry]) => {
        const payload = entry as { event?: string };
        return payload.event === "alert.marketing_denied_last_100";
      })
    ).toHaveLength(1);
  });

  it("exposes metrics for updates, evaluations and alerts", async () => {
    const { preferencesService, evaluateService, metrics } = createServices();

    await preferencesService.updateUserPreferences("user-1", {
      preferences: [{ notificationType: "marketing_email", channel: "email", enabled: false }]
    });
    await evaluateService.evaluate({
      userId: "user-1",
      notificationType: "marketing_email",
      channel: "email",
      region: "US",
      datetime: "2026-05-21T21:30:00Z"
    });

    const output = await metrics.registry.metrics();
    expect(output).toContain("notification_preferences_updates_total");
    expect(output).toContain("notification_evaluate_total");
    expect(output).toContain("notification_alerts_total");
  });
});
