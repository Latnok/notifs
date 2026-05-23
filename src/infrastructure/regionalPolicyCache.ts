import type { AppLogger } from "./logger.js";
import type { GlobalPolicyRepository } from "./repositories.js";
import type { Channel, GlobalPolicy, NotificationType, PolicySource, Region } from "../domain/types.js";

export interface PolicyLookupResult {
  policy: GlobalPolicy | null;
  source: PolicySource;
}

export class RegionalPolicyCache {
  private warmed = false;
  private available = false;
  private policiesByRegion = new Map<Region, GlobalPolicy[]>();

  constructor(
    private readonly repository: GlobalPolicyRepository,
    private readonly logger: AppLogger
  ) {}

  isWarmed(): boolean {
    return this.warmed;
  }

  isAvailable(): boolean {
    return this.available;
  }

  async warmup(): Promise<void> {
    this.logger.info({ event: "regional_policy_cache.warmup.started" });
    await this.refresh("warmup");
  }

  async refresh(eventPrefix = "refresh"): Promise<void> {
    try {
      const policies = await this.repository.getActivePolicies();
      const next = new Map<Region, GlobalPolicy[]>();

      for (const policy of policies) {
        const existing = next.get(policy.region) ?? [];
        existing.push(policy);
        next.set(policy.region, existing);
      }

      for (const entries of next.values()) {
        entries.sort(comparePolicySpecificity);
      }

      this.policiesByRegion = next;
      this.warmed = true;
      this.available = true;
      this.logger.info({
        event:
          eventPrefix === "warmup"
            ? "regional_policy_cache.warmup.completed"
            : "regional_policy_cache.refresh.completed",
        policyCount: policies.length
      });
    } catch (error) {
      this.available = false;
      throw error;
    }
  }

  lookup(notificationType: NotificationType, channel: Channel, region: Region): PolicyLookupResult | null {
    if (!this.warmed || !this.available) {
      return null;
    }

    const policy = selectDenyPolicy(this.policiesByRegion.get(region) ?? [], notificationType, channel);
    return { policy, source: "cache" };
  }
}

export const selectDenyPolicy = (
  policies: GlobalPolicy[],
  notificationType: NotificationType,
  channel: Channel
): GlobalPolicy | null =>
  policies
    .filter(
      (policy) =>
        policy.active &&
        policy.decision === "deny" &&
        (!policy.notificationType || policy.notificationType === notificationType) &&
        (!policy.channel || policy.channel === channel)
    )
    .sort(comparePolicySpecificity)[0] ?? null;

const comparePolicySpecificity = (left: GlobalPolicy, right: GlobalPolicy): number => {
  const leftScore = Number(Boolean(left.notificationType)) + Number(Boolean(left.channel));
  const rightScore = Number(Boolean(right.notificationType)) + Number(Boolean(right.channel));
  return rightScore - leftScore || left.id - right.id;
};
