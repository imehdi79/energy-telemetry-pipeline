# One image for all Node services of the pipeline (api, ingest, writer, migrate, replay-dlq).
# The first argument picks the service:  docker run <image> writer

# Debian, not Alpine: the prebuilt binary of @confluentinc/kafka-javascript needs glibc.
FROM node:24-bookworm-slim AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo
RUN corepack enable

# Manifests first, so that a source change does not reinstall the dependencies.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/devices/package.json packages/devices/
COPY apps/pipeline/package.json apps/pipeline/
RUN pnpm install --frozen-lockfile --filter energy-telemetry-pipeline --filter '@etp/pipeline...'

COPY packages packages
COPY apps/pipeline apps/pipeline
RUN pnpm --filter '@etp/pipeline...' run build \
  && pnpm --filter @etp/pipeline deploy --prod --legacy /out

FROM node:24-bookworm-slim
LABEL org.opencontainers.image.title="energy-telemetry-pipeline" \
      org.opencontainers.image.description="Ingest, writer, API and migrations of the energy telemetry pipeline" \
      org.opencontainers.image.source="https://github.com/imehdi79/energy-telemetry-pipeline" \
      org.opencontainers.image.authors="Mehdi Rezaei" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
# The numeric id lets Kubernetes check runAsNonRoot.
USER 1000:1000
EXPOSE 4000 4001 4002
# No HEALTHCHECK here: the port depends on the service, and migrate has none. Compose and the chart
# define the checks.
ENTRYPOINT ["node", "--enable-source-maps", "dist/main.js"]
CMD ["api"]
