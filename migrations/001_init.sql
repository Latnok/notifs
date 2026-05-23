CREATE OR REPLACE FUNCTION is_valid_notification_type(value TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT value IN (
    'transactional_email',
    'marketing_email',
    'transactional_push',
    'marketing_push'
  );
$$;

CREATE OR REPLACE FUNCTION is_valid_channel(value TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT value IN ('email', 'push');
$$;

CREATE OR REPLACE FUNCTION is_valid_notification_type_channel(notification_type TEXT, channel TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    (notification_type IS NULL OR is_valid_notification_type(notification_type))
    AND (channel IS NULL OR is_valid_channel(channel))
    AND (
      notification_type IS NULL
      OR channel IS NULL
      OR (notification_type LIKE '%_email' AND channel = 'email')
      OR (notification_type LIKE '%_push' AND channel = 'push')
    );
$$;

CREATE OR REPLACE FUNCTION touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS default_preferences (
  notification_type TEXT NOT NULL,
  channel TEXT NOT NULL,
  enabled BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_type, channel),
  CONSTRAINT chk_default_preferences_notification_type
    CHECK (is_valid_notification_type(notification_type)),
  CONSTRAINT chk_default_preferences_channel
    CHECK (is_valid_channel(channel)),
  CONSTRAINT chk_default_preferences_type_channel
    CHECK (is_valid_notification_type_channel(notification_type, channel))
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT NOT NULL,
  notification_type TEXT NOT NULL,
  channel TEXT NOT NULL,
  enabled BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, notification_type, channel),
  CONSTRAINT chk_user_preferences_notification_type
    CHECK (is_valid_notification_type(notification_type)),
  CONSTRAINT chk_user_preferences_channel
    CHECK (is_valid_channel(channel)),
  CONSTRAINT chk_user_preferences_type_channel
    CHECK (is_valid_notification_type_channel(notification_type, channel))
);

CREATE TABLE IF NOT EXISTS user_quiet_hours (
  user_id TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT true,
  start_local_time TIME NOT NULL,
  end_local_time TIME NOT NULL,
  timezone TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS global_policies (
  id BIGSERIAL PRIMARY KEY,
  notification_type TEXT,
  channel TEXT,
  region TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny')),
  reason TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_global_policies_notification_type
    CHECK (notification_type IS NULL OR is_valid_notification_type(notification_type)),
  CONSTRAINT chk_global_policies_channel
    CHECK (channel IS NULL OR is_valid_channel(channel)),
  CONSTRAINT chk_global_policies_type_channel
    CHECK (is_valid_notification_type_channel(notification_type, channel))
);

CREATE INDEX IF NOT EXISTS idx_global_policies_active_region
  ON global_policies (region)
  WHERE active = true;

CREATE INDEX IF NOT EXISTS idx_global_policies_match
  ON global_policies (region, notification_type, channel)
  WHERE active = true;

DROP TRIGGER IF EXISTS trg_default_preferences_touch_updated_at ON default_preferences;
CREATE TRIGGER trg_default_preferences_touch_updated_at
BEFORE UPDATE ON default_preferences
FOR EACH ROW
EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS trg_user_preferences_touch_updated_at ON user_preferences;
CREATE TRIGGER trg_user_preferences_touch_updated_at
BEFORE UPDATE ON user_preferences
FOR EACH ROW
EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS trg_user_quiet_hours_touch_updated_at ON user_quiet_hours;
CREATE TRIGGER trg_user_quiet_hours_touch_updated_at
BEFORE UPDATE ON user_quiet_hours
FOR EACH ROW
EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS trg_global_policies_touch_updated_at ON global_policies;
CREATE TRIGGER trg_global_policies_touch_updated_at
BEFORE UPDATE ON global_policies
FOR EACH ROW
EXECUTE FUNCTION touch_updated_at();

INSERT INTO default_preferences (notification_type, channel, enabled)
VALUES
  ('transactional_email', 'email', true),
  ('marketing_email', 'email', false),
  ('transactional_push', 'push', true),
  ('marketing_push', 'push', true)
ON CONFLICT (notification_type, channel)
DO UPDATE SET enabled = EXCLUDED.enabled;

INSERT INTO global_policies (notification_type, channel, region, decision, reason)
SELECT 'marketing_email', 'email', 'EU', 'deny', 'blocked_by_global_policy'
WHERE NOT EXISTS (
  SELECT 1 FROM global_policies
  WHERE notification_type = 'marketing_email'
    AND channel = 'email'
    AND region = 'EU'
    AND decision = 'deny'
    AND reason = 'blocked_by_global_policy'
);
