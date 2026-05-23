import type { AppLogger } from "../infrastructure/logger.js";
import type { Metrics } from "../infrastructure/metrics.js";
import type { PreferencesRepository } from "../infrastructure/repositories.js";
import { validateQuietHours } from "../domain/quietHours.js";
import {
  assertTypeMatchesChannel,
  type Channel,
  type NotificationType,
  type Preference,
  type QuietHours
} from "../domain/types.js";
import type { AlertService } from "./alertService.js";

export interface PreferencesResponse {
  userId: string;
  preferences: Preference[];
  quietHours: QuietHours | null;
}

export interface UpdatePreferencesCommand {
  preferences?: Preference[];
  quietHours?: QuietHours;
}

export class PreferencesService {
  constructor(
    private readonly repository: PreferencesRepository,
    private readonly logger: AppLogger,
    private readonly metrics: Metrics,
    private readonly alerts: AlertService
  ) {}

  async getUserPreferences(userId: string): Promise<PreferencesResponse> {
    const [defaults, overrides, quietHours] = await Promise.all([
      this.repository.getDefaultPreferences(),
      this.repository.getUserPreferences(userId),
      this.repository.getQuietHours(userId)
    ]);

    return {
      userId,
      preferences: mergePreferences(defaults, overrides),
      quietHours
    };
  }

  async updateUserPreferences(
    userId: string,
    command: UpdatePreferencesCommand,
    requestId?: string
  ): Promise<PreferencesResponse> {
    try {
      const preferences = command.preferences ?? [];
      for (const preference of preferences) {
        assertTypeMatchesChannel(preference.notificationType, preference.channel);
      }

      if (command.quietHours) {
        validateQuietHours(command.quietHours);
      }

      const response = await this.repository.withTransaction(async (repository) => {
        if (preferences.length > 0) {
          await repository.upsertUserPreferences(userId, preferences);
        }

        if (command.quietHours) {
          await repository.upsertQuietHours(userId, command.quietHours);
        }

        return this.getUserPreferencesFromRepository(repository, userId);
      });
      this.logger.info({
        event: "preferences.updated",
        userId,
        preferences,
        quietHours: command.quietHours,
        requestId,
        status: "success"
      });
      this.metrics.recordPreferenceUpdate("success");
      this.alerts.checkTransactionalPreferences(userId, response.preferences, requestId);
      return response;
    } catch (error) {
      this.logger.error({
        event: "preferences.updated",
        userId,
        requestId,
        status: "failure",
        error: error instanceof Error ? error.message : String(error)
      });
      this.metrics.recordPreferenceUpdate("failure");
      throw error;
    }
  }

  async getEffectivePreference(
    userId: string,
    notificationType: NotificationType,
    channel: Channel
  ): Promise<{ userPreference: Preference | null; defaultPreference: Preference | null }> {
    const [userPreference, defaultPreference] = await Promise.all([
      this.repository.getUserPreference(userId, notificationType, channel),
      this.repository.getDefaultPreference(notificationType, channel)
    ]);
    return { userPreference, defaultPreference };
  }

  private async getUserPreferencesFromRepository(
    repository: PreferencesRepository,
    userId: string
  ): Promise<PreferencesResponse> {
    const defaults = await repository.getDefaultPreferences();
    const overrides = await repository.getUserPreferences(userId);
    const quietHours = await repository.getQuietHours(userId);

    return {
      userId,
      preferences: mergePreferences(defaults, overrides),
      quietHours
    };
  }
}

export const mergePreferences = (defaults: Preference[], overrides: Preference[]): Preference[] => {
  const entries = new Map<string, Preference>();

  for (const preference of defaults) {
    entries.set(preferenceKey(preference.notificationType, preference.channel), preference);
  }

  for (const preference of overrides) {
    entries.set(preferenceKey(preference.notificationType, preference.channel), preference);
  }

  return [...entries.values()].sort(
    (left, right) =>
      left.notificationType.localeCompare(right.notificationType) || left.channel.localeCompare(right.channel)
  );
};

const preferenceKey = (notificationType: NotificationType, channel: Channel): string => `${notificationType}:${channel}`;
