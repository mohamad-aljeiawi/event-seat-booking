# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS base
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.14.0
WORKDIR /repo

# Dependencies come from the lockfile alone, so this layer is cached until the lockfile changes.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store pnpm fetch --store-dir /pnpm-store

FROM deps AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm-store --package-import-method copy
RUN pnpm --filter @app/app-api --filter @app/app-worker --filter @app/app-web build

# The API, the workers and the migrate runner: one image, the command picks the process.
# Workspace packages run from their .ts source; Node strips the types.
FROM build AS server
ENV NODE_ENV=production
USER node

# pnpm test, pnpm load and pnpm load:chaos with nothing on the host but Docker: the same
# workspace, dev dependencies included (`docker compose run --rm tests`).
FROM build AS tests
ENTRYPOINT ["pnpm"]
CMD ["test"]

# The page: Next.js's self-contained server and nothing else.
FROM node:24-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
