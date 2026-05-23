import type { AppLogger } from "../infrastructure/logger.js";
import type { Metrics } from "../infrastructure/metrics.js";
import { selectDenyPolicy, type RegionalPolicyCache } from "../infrastructure/regionalPolicyCache.js";
import type { GlobalPolicyRepository, PreferencesRepository } from "../infrastructure/repositories.js";
import { evaluateNotification } from "../domain/evaluator.js";
import {
  assertTypeMatchesChannel,
  type EvaluationInput,
  type EvaluationResult,
  type GlobalPolicy,
  type PolicySource
} from "../domain/types.js";
import type { AlertService } from "./alertService.js";
import type { PreferencesService } from "./preferencesService.js";

export class EvaluateService {
  constructor(
    private readonly preferences: PreferencesService,
    private readonly preferencesRepository: PreferencesRepository,
    private readonly policyRepository: GlobalPolicyRepository,
    private readonly policyCache: RegionalPolicyCache,
    private readonly logger: AppLogger,
    private readonly metrics: Metrics,
    private readonly alerts: AlertService
  ) {}

  async evaluate(input: EvaluationInput, requestId?: string): Promise<EvaluationResult> {
    assertTypeMatchesChannel(input.notificationType, input.channel);

    const [policyResult, quietHours, preferenceResult] = await Promise.all([
      this.findPolicy(input),
      this.preferencesRepository.getQuietHours(input.userId),
      this.preferences.getEffectivePreference(input.userId, input.notificationType, input.channel)
    ]);

    const result = evaluateNotification({
      datetime: input.datetime,
      policy: policyResult.policy,
      policySource: policyResult.source,
      quietHours,
      userPreference: preferenceResult.userPreference,
      defaultPreference: preferenceResult.defaultPreference
    });

    this.logger.info({
      event: "notification.evaluate",
      userId: input.userId,
      notificationType: input.notificationType,
      channel: input.channel,
      region: input.region,
      datetime: input.datetime,
      decision: result.decision,
      reason: result.reason,
      policySource: result.policySource,
      requestId
    });

    this.metrics.recordEvaluation({
      decision: result.decision,
      reason: result.reason,
      notificationType: input.notificationType,
      channel: input.channel,
      policySource: result.policySource
    });
    this.alerts.recordEvaluation(input.userId, input.notificationType, result.decision, requestId);

    return result;
  }

  private async findPolicy(input: EvaluationInput): Promise<{ policy: GlobalPolicy | null; source: PolicySource }> {
    const cached = this.policyCache.lookup(input.notificationType, input.channel, input.region);
    if (cached) {
      return cached;
    }

    this.logger.warn({
      event: "regional_policy_cache.fallback_to_database",
      notificationType: input.notificationType,
      channel: input.channel,
      region: input.region
    });

    const policies = await this.policyRepository.findMatchingPolicies(
      input.notificationType,
      input.channel,
      input.region
    );

    return {
      policy: selectDenyPolicy(policies, input.notificationType, input.channel),
      source: "database"
    };
  }
}
