import { DomainValidationError } from "./errors.js";

export const notificationTypes = [
  "transactional_email",
  "marketing_email",
  "transactional_push",
  "marketing_push"
] as const;

export type NotificationType = (typeof notificationTypes)[number];

export const channels = ["email", "push"] as const;

export type Channel = (typeof channels)[number];

export type Region = string;

export type Decision = "allow" | "deny";

export type PolicySource = "cache" | "database" | "none";

export type EvaluateReason =
  | "blocked_by_global_policy"
  | "blocked_by_quiet_hours"
  | "disabled_by_user_preference"
  | "disabled_by_default"
  | "allowed_by_user_preference"
  | "allowed_by_default"
  | "allowed_transactional_during_quiet_hours";

export interface Preference {
  notificationType: NotificationType;
  channel: Channel;
  enabled: boolean;
}

export interface QuietHours {
  enabled: boolean;
  startLocalTime: string;
  endLocalTime: string;
  timezone: string;
}

export interface GlobalPolicy {
  id: number;
  notificationType: NotificationType | null;
  channel: Channel | null;
  region: Region;
  decision: Decision;
  reason: string;
  active: boolean;
}

export interface EvaluationInput {
  userId: string;
  notificationType: NotificationType;
  channel: Channel;
  region: Region;
  datetime: string;
}

export interface EvaluationResult {
  decision: Decision;
  reason: EvaluateReason | string;
  policySource: PolicySource;
}

export const isNotificationType = (value: unknown): value is NotificationType =>
  typeof value === "string" && notificationTypes.includes(value as NotificationType);

export const isChannel = (value: unknown): value is Channel =>
  typeof value === "string" && channels.includes(value as Channel);

export const isTransactionalType = (type: NotificationType): boolean =>
  type.startsWith("transactional_");

export const isMarketingType = (type: NotificationType): boolean =>
  type.startsWith("marketing_");

export const expectedChannelForType = (type: NotificationType): Channel =>
  type.endsWith("_email") ? "email" : "push";

export const assertTypeMatchesChannel = (type: NotificationType, channel: Channel): void => {
  if (expectedChannelForType(type) !== channel) {
    throw new DomainValidationError(`notificationType ${type} is not valid for channel ${channel}`);
  }
};
