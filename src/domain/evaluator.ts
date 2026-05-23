import {
  isTransactionalType,
  type EvaluationResult,
  type GlobalPolicy,
  type Preference,
  type QuietHours
} from "./types.js";
import { isWithinQuietHours } from "./quietHours.js";

interface EvaluateDomainArgs {
  datetime: string;
  policy: GlobalPolicy | null;
  policySource: EvaluationResult["policySource"];
  quietHours: QuietHours | null;
  userPreference: Preference | null;
  defaultPreference: Preference | null;
}

export const evaluateNotification = ({
  datetime,
  policy,
  policySource,
  quietHours,
  userPreference,
  defaultPreference
}: EvaluateDomainArgs): EvaluationResult => {
  if (policy?.decision === "deny") {
    return {
      decision: "deny",
      reason: policy.reason || "blocked_by_global_policy",
      policySource
    };
  }

  const type = userPreference?.notificationType ?? defaultPreference?.notificationType;
  if (!type) {
    return {
      decision: "deny",
      reason: "disabled_by_default",
      policySource
    };
  }

  const quietHoursActive = isWithinQuietHours(datetime, quietHours);
  if (quietHoursActive && !isTransactionalType(type)) {
    return {
      decision: "deny",
      reason: "blocked_by_quiet_hours",
      policySource
    };
  }

  if (userPreference) {
    return userPreference.enabled
      ? {
          decision: "allow",
          reason: quietHoursActive ? "allowed_transactional_during_quiet_hours" : "allowed_by_user_preference",
          policySource
        }
      : { decision: "deny", reason: "disabled_by_user_preference", policySource };
  }

  return defaultPreference?.enabled
    ? {
        decision: "allow",
        reason: quietHoursActive ? "allowed_transactional_during_quiet_hours" : "allowed_by_default",
        policySource
      }
    : { decision: "deny", reason: "disabled_by_default", policySource };
};
