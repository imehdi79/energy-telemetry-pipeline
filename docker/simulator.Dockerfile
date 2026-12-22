FROM node:24-bookworm-slim AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/devices/package.json packages/devices/
COPY apps/simulator/package.json apps/simulator/
RUN pnpm install --frozen-lockfile --filter energy-telemetry-pipeline --filter '@etp/simulator...'

COPY packages packages
COPY apps/simulator apps/simulator
RUN pnpm --filter '@etp/simulator...' run build \
  && pnpm --filter @etp/simulator deploy --prod --legacy /out

FROM node:24-bookworm-slim
LABEL org.opencontainers.image.title="energy-telemetry-simulator" \
      org.opencontainers.image.description="A simulated fleet of energy devices that publishes over MQTT" \
      org.opencontainers.image.source="https://github.com/imehdi79/energy-telemetry-pipeline" \
      org.opencontainers.image.authors="Mehdi Rezaei" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production HTTP_PORT=4004
WORKDIR /app
COPY --from=build /out ./
USER 1000:1000
EXPOSE 4004
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.HTTP_PORT}/health/ready`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "--enable-source-maps", "dist/main.js"]
CMD ["run"]
