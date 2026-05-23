# Notification Preferences Service

TypeScript/Node.js service for user notification preferences, quiet hours, regional policies, evaluation decisions, JSON logs, Prometheus metrics and in-memory alert windows.

## Run Locally

```bash
docker compose up -d postgres
npm install
npm run migrate
npm run dev
```

The service listens on `http://localhost:3000` by default.
PostgreSQL is exposed on host port `5434` to avoid conflicts with other local projects.
Protected endpoints require `x-api-key` to match `API_KEY`.
`/evaluate` is rate limited by `EVALUATE_RATE_LIMIT_MAX` and `EVALUATE_RATE_LIMIT_WINDOW`.

## API

```bash
curl http://localhost:3000/users/user-1/preferences \
  -H "x-api-key: dev-api-key"
```

```bash
curl -X POST http://localhost:3000/users/user-1/preferences \
  -H "content-type: application/json" \
  -H "x-api-key: dev-api-key" \
  -d '{
    "preferences": [
      { "notificationType": "marketing_email", "channel": "email", "enabled": false }
    ],
    "quietHours": {
      "enabled": true,
      "startLocalTime": "22:00",
      "endLocalTime": "08:00",
      "timezone": "Asia/Saigon"
    }
  }'
```

```bash
curl -X POST http://localhost:3000/evaluate \
  -H "content-type: application/json" \
  -H "x-api-key: dev-api-key" \
  -d '{
    "userId": "user-1",
    "notificationType": "marketing_email",
    "channel": "email",
    "region": "EU",
    "datetime": "2026-05-21T21:30:00Z"
  }'
```

```bash
curl -X POST http://localhost:3000/admin/policies/refresh \
  -H "x-api-key: dev-api-key"
curl http://localhost:3000/metrics \
  -H "x-api-key: dev-api-key"
```

## Swagger

- Swagger UI: `http://localhost:3000/docs`
- OpenAPI JSON: `http://localhost:3000/docs/json`

## Integration Tests

Integration tests use a real PostgreSQL database and are enabled when `TEST_DATABASE_URL` is set.

```bash
docker compose exec postgres createdb -U notification notification_preferences_test
$env:TEST_DATABASE_URL='postgres://notification:notification@localhost:5434/notification_preferences_test'
npm test
```

## Decisions

- Global deny policies are checked first. The service uses the regional policy cache when it is warmed and falls back to PostgreSQL while the cache is cold or failed to refresh.
- `global_policies.decision = allow` is stored for future policy expansion, but v1 evaluation implements deny-first behavior only.
- Quiet hours suppress only `marketing_*` notification types.
- User preference writes are idempotent because the API sets final values with PostgreSQL upsert.
- Alerts are emitted as pino JSON logs and Prometheus counters.
