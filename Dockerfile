# ============================================
# Base
# ============================================
FROM oven/bun:1 AS base
WORKDIR /app

# ============================================
# Production dependencies
# ============================================
FROM base AS deps
COPY package.json bun.lock ./
ENV NODE_ENV=production
RUN bun install --frozen-lockfile --production --ignore-scripts

# ============================================
# Production
# ============================================
FROM base AS production
ENV NODE_ENV=production
ENV PORT=3344

EXPOSE 3344

COPY --from=deps /app/node_modules ./node_modules
COPY src ./src
COPY scripts ./scripts
COPY drizzle ./drizzle
COPY package.json tsconfig.json ./

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "run", "src/main.ts"]
