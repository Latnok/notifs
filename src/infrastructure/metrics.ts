import client from "prom-client";
import type { Channel, Decision, NotificationType, PolicySource } from "../domain/types.js";

export class Metrics {
  readonly registry = new client.Registry();

  readonly preferenceUpdates = new client.Counter({
    name: "notification_preferences_updates_total",
    help: "Total preference update operations",
    labelNames: ["status"] as const,
    registers: [this.registry]
  });

  readonly evaluations = new client.Counter({
    name: "notification_evaluate_total",
    help: "Total notification evaluation decisions",
    labelNames: ["decision", "reason", "notification_type", "channel", "policy_source"] as const,
    registers: [this.registry]
  });

  readonly alerts = new client.Counter({
    name: "notification_alerts_total",
    help: "Total notification preference alert events",
    labelNames: ["alert_type"] as const,
    registers: [this.registry]
  });

  readonly policyCacheRefresh = new client.Counter({
    name: "regional_policy_cache_refresh_total",
    help: "Total regional policy cache refresh attempts",
    labelNames: ["status"] as const,
    registers: [this.registry]
  });

  constructor() {
    this.registry.setDefaultLabels({ service: "notification-preferences-service" });
    client.collectDefaultMetrics({ register: this.registry });
  }

  recordPreferenceUpdate(status: "success" | "failure"): void {
    this.preferenceUpdates.inc({ status });
  }

  recordEvaluation(args: {
    decision: Decision;
    reason: string;
    notificationType: NotificationType;
    channel: Channel;
    policySource: PolicySource;
  }): void {
    this.evaluations.inc({
      decision: args.decision,
      reason: args.reason,
      notification_type: args.notificationType,
      channel: args.channel,
      policy_source: args.policySource
    });
  }

  recordAlert(alertType: string): void {
    this.alerts.inc({ alert_type: alertType });
  }

  recordPolicyCacheRefresh(status: "success" | "failure"): void {
    this.policyCacheRefresh.inc({ status });
  }
}
