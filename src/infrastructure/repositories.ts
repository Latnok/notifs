import type { DatabaseClient, DatabasePool } from "./db.js";
import type { Channel, GlobalPolicy, NotificationType, Preference, QuietHours, Region } from "../domain/types.js";

const mapPreference = (row: Record<string, unknown>): Preference => ({
  notificationType: row.notification_type as NotificationType,
  channel: row.channel as Channel,
  enabled: row.enabled as boolean
});

const mapQuietHours = (row: Record<string, unknown>): QuietHours => ({
  enabled: row.enabled as boolean,
  startLocalTime: String(row.start_local_time).slice(0, 5),
  endLocalTime: String(row.end_local_time).slice(0, 5),
  timezone: row.timezone as string
});

const mapPolicy = (row: Record<string, unknown>): GlobalPolicy => ({
  id: Number(row.id),
  notificationType: row.notification_type as NotificationType | null,
  channel: row.channel as Channel | null,
  region: row.region as Region,
  decision: row.decision as "allow" | "deny",
  reason: row.reason as string,
  active: row.active as boolean
});

export class PreferencesRepository {
  constructor(private readonly db: DatabaseClient) {}

  async withTransaction<T>(operation: (repository: PreferencesRepository) => Promise<T>): Promise<T> {
    if (!("connect" in this.db)) {
      return operation(this);
    }

    const client = await (this.db as DatabasePool).connect();
    const transactionRepository = new PreferencesRepository(client);

    try {
      await client.query("BEGIN");
      const result = await operation(transactionRepository);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getDefaultPreferences(): Promise<Preference[]> {
    const result = await this.db.query(
      "SELECT notification_type, channel, enabled FROM default_preferences ORDER BY notification_type, channel"
    );
    return result.rows.map(mapPreference);
  }

  async getUserPreferences(userId: string): Promise<Preference[]> {
    const result = await this.db.query(
      "SELECT notification_type, channel, enabled FROM user_preferences WHERE user_id = $1 ORDER BY notification_type, channel",
      [userId]
    );
    return result.rows.map(mapPreference);
  }

  async getUserPreference(userId: string, notificationType: NotificationType, channel: Channel): Promise<Preference | null> {
    const result = await this.db.query(
      "SELECT notification_type, channel, enabled FROM user_preferences WHERE user_id = $1 AND notification_type = $2 AND channel = $3",
      [userId, notificationType, channel]
    );
    return result.rows[0] ? mapPreference(result.rows[0]) : null;
  }

  async getDefaultPreference(notificationType: NotificationType, channel: Channel): Promise<Preference | null> {
    const result = await this.db.query(
      "SELECT notification_type, channel, enabled FROM default_preferences WHERE notification_type = $1 AND channel = $2",
      [notificationType, channel]
    );
    return result.rows[0] ? mapPreference(result.rows[0]) : null;
  }

  async upsertUserPreferences(userId: string, preferences: Preference[]): Promise<void> {
    for (const preference of preferences) {
      await this.db.query(
        `
        INSERT INTO user_preferences (user_id, notification_type, channel, enabled)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (user_id, notification_type, channel)
        DO UPDATE SET enabled = EXCLUDED.enabled
        `,
        [userId, preference.notificationType, preference.channel, preference.enabled]
      );
    }
  }

  async getQuietHours(userId: string): Promise<QuietHours | null> {
    const result = await this.db.query(
      "SELECT enabled, start_local_time, end_local_time, timezone FROM user_quiet_hours WHERE user_id = $1",
      [userId]
    );
    return result.rows[0] ? mapQuietHours(result.rows[0]) : null;
  }

  async upsertQuietHours(userId: string, quietHours: QuietHours): Promise<void> {
    await this.db.query(
      `
      INSERT INTO user_quiet_hours (user_id, enabled, start_local_time, end_local_time, timezone)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (user_id)
      DO UPDATE SET
        enabled = EXCLUDED.enabled,
        start_local_time = EXCLUDED.start_local_time,
        end_local_time = EXCLUDED.end_local_time,
        timezone = EXCLUDED.timezone
      `,
      [userId, quietHours.enabled, quietHours.startLocalTime, quietHours.endLocalTime, quietHours.timezone]
    );
  }
}

export class GlobalPolicyRepository {
  constructor(private readonly pool: DatabasePool) {}

  async getActivePolicies(): Promise<GlobalPolicy[]> {
    const result = await this.pool.query(
      "SELECT id, notification_type, channel, region, decision, reason, active FROM global_policies WHERE active = true"
    );
    return result.rows.map(mapPolicy);
  }

  async findMatchingPolicies(
    notificationType: NotificationType,
    channel: Channel,
    region: Region
  ): Promise<GlobalPolicy[]> {
    const result = await this.pool.query(
      `
      SELECT id, notification_type, channel, region, decision, reason, active
      FROM global_policies
      WHERE active = true
        AND region = $1
        AND (notification_type IS NULL OR notification_type = $2)
        AND (channel IS NULL OR channel = $3)
      ORDER BY
        (notification_type IS NOT NULL)::int DESC,
        (channel IS NOT NULL)::int DESC,
        id ASC
      `,
      [region, notificationType, channel]
    );
    return result.rows.map(mapPolicy);
  }
}
