# syntax=docker/dockerfile:1
# Swaraj gateway image: builds the workspace and runs apps/api.
# Local:   docker compose up -d            (postgres + api)
# Pull:    docker pull ghcr.io/drongo-labs/swaraj-api:latest
FROM node:22-bookworm-slim AS builder
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages packages
COPY integrations integrations
COPY examples examples
COPY apps/api apps/api
COPY apps/mcp apps/mcp
COPY apps/web apps/web
COPY apps/example apps/example
COPY contracts contracts
COPY proofs proofs
COPY spec spec
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @swaraj/api... build
# Self-contained production tree for the API and its workspace deps.
RUN pnpm --filter @swaraj/api deploy --prod --legacy /srv/app

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    SWARAJ_EXAMPLES_DIR=/srv/examples
WORKDIR /srv/app
COPY --from=builder /srv/app ./
COPY --from=builder /app/packages/database/migrations /srv/migrations
COPY --from=builder /app/examples /srv/examples
COPY docker-entrypoint.sh /srv/app/docker-entrypoint.sh
RUN chmod +x /srv/app/docker-entrypoint.sh
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Required env: SWARAJ_DEV_TOKEN (>=32 chars). The image starts an embedded
# Postgres automatically; set DATABASE_URL to use an external one instead.
# SWARAJ_FORCE_MOCK=1 runs the chain-off mock pipeline (DB-backed stores).
ENTRYPOINT ["/srv/app/docker-entrypoint.sh"]
