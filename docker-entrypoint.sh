#!/bin/sh
set -e

echo "NODE_ENV=${NODE_ENV:-}"

if [ "${NODE_ENV:-}" = "production" ] || [ "${NODE_ENV:-}" = "staging" ]; then
  echo "Running Drizzle migrations..."
  bun scripts/migrate.ts
fi

echo "Starting application..."
exec "$@"
