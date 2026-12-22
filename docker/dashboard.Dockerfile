FROM node:24-bookworm-slim AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/devices/package.json packages/devices/
COPY apps/dashboard/package.json apps/dashboard/
RUN pnpm install --frozen-lockfile --filter energy-telemetry-pipeline --filter '@etp/dashboard...'

COPY packages packages
COPY apps/dashboard apps/dashboard
# VITE_DEMO=1 builds the version that simulates the fleet in the browser and needs no API.
ARG VITE_DEMO=
ARG VITE_BASE=/
RUN VITE_DEMO="$VITE_DEMO" VITE_BASE="$VITE_BASE" pnpm --filter '@etp/dashboard...' run build

FROM nginxinc/nginx-unprivileged:1.29-alpine
LABEL org.opencontainers.image.title="energy-telemetry-dashboard" \
      org.opencontainers.image.description="Web dashboard of the energy telemetry pipeline" \
      org.opencontainers.image.source="https://github.com/imehdi79/energy-telemetry-pipeline" \
      org.opencontainers.image.authors="Mehdi Rezaei" \
      org.opencontainers.image.licenses="MIT"
# The filter keeps nginx's own variables ($uri, $host) out of the substitution.
ENV API_UPSTREAM=http://api:4000 NGINX_ENVSUBST_FILTER=^API_UPSTREAM$
COPY apps/dashboard/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/dashboard/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
