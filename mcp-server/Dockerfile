FROM oven/bun:1.4-alpine AS base
WORKDIR /app

# Copy dependency manifests
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Copy source code
COPY . .

# Build step (creates dist/index.js if needed)
RUN bun run build

EXPOSE 3000
ENV PORT=3000
ENV MCP_TRANSPORT=http

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

CMD ["bun", "run", "src/index.ts"]
