export interface HttpConfig {
  apiKey: string;
  evaluateRateLimitMax: number;
  evaluateRateLimitWindow: string;
}

export const loadHttpConfig = (env: NodeJS.ProcessEnv = process.env): HttpConfig => ({
  apiKey: parseRequiredString(env.API_KEY, "API_KEY"),
  evaluateRateLimitMax: parsePositiveInteger(env.EVALUATE_RATE_LIMIT_MAX, "EVALUATE_RATE_LIMIT_MAX", 100),
  evaluateRateLimitWindow: parseNonEmptyString(
    env.EVALUATE_RATE_LIMIT_WINDOW,
    "EVALUATE_RATE_LIMIT_WINDOW",
    "1 minute"
  )
});

const parseRequiredString = (value: string | undefined, name: string): string => {
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} must be set`);
  }

  return value;
};

const parsePositiveInteger = (value: string | undefined, name: string, defaultValue: number): number => {
  if (value === undefined || value === "") {
    return defaultValue;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }

  return parsed;
};

const parseNonEmptyString = (value: string | undefined, name: string, defaultValue: string): string => {
  if (value === undefined) {
    return defaultValue;
  }

  if (value.trim() === "") {
    throw new Error(`${name} must be a non-empty string`);
  }

  return value;
};
