# syntax=docker/dockerfile:1.7
# IZUMRUD API — multi-stage образ.
# Targets: dev (hot reload), build, migrator (prisma migrate deploy), runtime (production, non-root).

ARG NODE_IMAGE=node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5

# ---------- base: Node + pnpm (corepack), рабочий каталог принадлежит пользователю node ----------
FROM ${NODE_IMAGE} AS base
ENV CI=true \
    HUSKY=0 \
    PNPM_HOME=/home/node/.local/share/pnpm \
    COREPACK_HOME=/home/node/.cache/corepack
ENV PATH=$PNPM_HOME:$PATH
RUN apk add --no-cache wget \
    && corepack enable pnpm \
    && mkdir -p /app && chown node:node /app
USER node
WORKDIR /app
RUN corepack prepare pnpm@12.21.0 --activate

# ---------- deps: установка зависимостей по lockfile ----------
FROM base AS deps
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY --chown=node:node packages/config/package.json packages/config/
COPY --chown=node:node packages/shared/package.json packages/shared/
COPY --chown=node:node apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY --chown=node:node apps/api/prisma apps/api/prisma
RUN --mount=type=cache,id=pnpm-store,target=/home/node/.pnpm-store,uid=1000,gid=1000 \
    pnpm config set store-dir /home/node/.pnpm-store \
    && pnpm install --frozen-lockfile --filter "@izumrud/api..." --filter "izumrud"

# ---------- dev: исходники монтируются bind mount из docker-compose.yml ----------
FROM deps AS dev
COPY --chown=node:node packages packages
COPY --chown=node:node apps/api apps/api
RUN pnpm --filter @izumrud/shared build && pnpm --filter @izumrud/api prisma:generate
ENV NODE_ENV=development
EXPOSE 3000
# Prisma Client генерируется при каждом старте: volume api-generated не устаревает после изменения схемы.
CMD ["sh", "-c", "pnpm --filter @izumrud/api prisma:generate && exec pnpm exec turbo run dev --filter=@izumrud/api... --ui=stream --env-mode=loose"]

# ---------- build: компиляция shared + api ----------
FROM deps AS build
COPY --chown=node:node packages packages
COPY --chown=node:node apps/api apps/api
RUN pnpm --filter @izumrud/shared build \
    && pnpm --filter @izumrud/api prisma:generate \
    && pnpm --filter @izumrud/api build
# Автономный каталог с production-зависимостями (без devDependencies).
RUN pnpm --filter @izumrud/api deploy --prod --legacy --ignore-scripts /home/node/out \
    && cp -r apps/api/dist /home/node/out/dist

# ---------- migrator: содержит prisma CLI для `prisma migrate deploy` ----------
FROM build AS migrator
WORKDIR /app/apps/api
ENV NODE_ENV=production
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# ---------- runtime: минимальный production-образ ----------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
RUN apk add --no-cache wget tini
WORKDIR /app
COPY --from=build --chown=node:node /home/node/out /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health/live || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/src/main.js"]
