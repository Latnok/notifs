import type { AppLogger } from "../infrastructure/logger.js";
import type { Metrics } from "../infrastructure/metrics.js";
import { isMarketingType, isTransactionalType, type Decision, type NotificationType, type Preference } from "../domain/types.js";

export class AlertService {
  private readonly transactionalWindows = new Map<string, Decision[]>();
  private readonly transactionalAlertActive = new Map<string, boolean>();
  private readonly marketingWindow: Decision[] = [];
  private marketingAlertActive = false;

  constructor(
    private readonly logger: AppLogger,
    private readonly metrics: Metrics
  ) {}

  checkTransactionalPreferences(userId: string, effectivePreferences: Preference[], requestId?: string): void {
    const transactionalPreferences = effectivePreferences.filter((preference) =>
      isTransactionalType(preference.notificationType)
    );

    if (
      transactionalPreferences.length > 0 &&
      transactionalPreferences.every((preference) => preference.enabled === false)
    ) {
      this.emitAlert("alert.transactional_preferences_all_disabled", { userId, requestId });
    }
  }

  recordEvaluation(userId: string, notificationType: NotificationType, decision: Decision, requestId?: string): void {
    if (isTransactionalType(notificationType)) {
      const window = this.transactionalWindows.get(userId) ?? [];
      window.push(decision);
      if (window.length > 20) {
        window.shift();
      }
      this.transactionalWindows.set(userId, window);

      if (decision === "allow") {
        this.transactionalAlertActive.set(userId, false);
      }

      if (
        window.length === 20 &&
        window.every((entry) => entry === "deny") &&
        !this.transactionalAlertActive.get(userId)
      ) {
        this.emitAlert("alert.transactional_denied_last_20", { userId, requestId });
        this.transactionalAlertActive.set(userId, true);
      }
    }

    if (isMarketingType(notificationType)) {
      this.marketingWindow.push(decision);
      if (this.marketingWindow.length > 100) {
        this.marketingWindow.shift();
      }

      if (decision === "allow") {
        this.marketingAlertActive = false;
      }

      if (
        this.marketingWindow.length === 100 &&
        this.marketingWindow.every((entry) => entry === "deny") &&
        !this.marketingAlertActive
      ) {
        this.emitAlert("alert.marketing_denied_last_100", { requestId });
        this.marketingAlertActive = true;
      }
    }
  }

  private emitAlert(alertType: string, payload: Record<string, unknown>): void {
    this.logger.warn({ event: alertType, ...payload });
    this.metrics.recordAlert(alertType);
  }
}
