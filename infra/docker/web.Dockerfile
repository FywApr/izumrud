# syntax=docker/dockerfile:1.7
# IZUMRUD Web — multi-stage образ.
# Targets: dev (Vite dev server, hot reload), build, runtime (nginx unprivileged, non-root).

ARG NODE_IMAGE=node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.31-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e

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

FROM base AS deps
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY --chown=node:node packages/config/package.json packages/config/
COPY --chown=node:node packages/shared/package.json packages/shared/
COPY --chown=node:node apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/home/node/.pnpm-store,uid=1000,gid=1000 \
    pnpm config set store-dir /home/node/.pnpm-store \
    && pnpm install --frozen-lockfile --filter "@izumrud/web..." --filter "izumrud"

FROM deps AS dev
COPY --chown=node:node packages packages
COPY --chown=node:node apps/web apps/web
RUN pnpm --filter @izumrud/shared build
ENV NODE_ENV=development
EXPOSE 5173
CMD ["pnpm", "exec", "turbo", "run", "dev", "--filter=@izumrud/web...", "--ui=stream", "--env-mode=loose"]

FROM deps AS build
COPY --chown=node:node packages packages
COPY --chown=node:node apps/web apps/web
RUN pnpm --filter @izumrud/shared build && pnpm --filter @izumrud/web build

FROM ${NGINX_IMAGE} AS runtime
COPY infra/nginx/web.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
