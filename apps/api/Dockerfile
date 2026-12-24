# Fieldio API. Build from the repo root:
#   docker build -f apps/api/Dockerfile -t fieldio-api .
FROM node:20-bookworm-slim AS build
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY . .
RUN npm ci --no-audit --no-fund
RUN npx prisma generate --schema packages/database/prisma/schema.prisma
RUN npm run build --workspace=api
# Keep only production dependencies for the runtime image.
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:20-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini && rm -rf /var/lib/apt/lists/*
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/package.json ./package.json
COPY --from=build /repo/packages/database ./packages/database
COPY --from=build /repo/apps/api/package.json ./apps/api/package.json
COPY --from=build /repo/apps/api/dist ./apps/api/dist
# Prisma CLI for `migrate deploy` on start. Global, because an install inside /repo has no
# lockfile here and would resolve every workspace package again.
RUN npm install -g --no-audit --no-fund prisma@5.10.2 && prisma generate --schema packages/database/prisma/schema.prisma
WORKDIR /repo/apps/api
USER node
EXPOSE 3001
# Apply pending migrations, then start. Migrations are additive and idempotent.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "prisma migrate deploy --schema ../../packages/database/prisma/schema.prisma && node --enable-source-maps dist/server.js"]
