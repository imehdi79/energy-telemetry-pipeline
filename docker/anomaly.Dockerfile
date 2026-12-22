FROM python:3.13-slim AS build
WORKDIR /src
RUN python -m venv /venv
COPY services/anomaly ./
RUN /venv/bin/pip install --no-cache-dir .

FROM python:3.13-slim
LABEL org.opencontainers.image.title="energy-telemetry-anomaly" \
      org.opencontainers.image.description="Streaming anomaly detection for energy telemetry" \
      org.opencontainers.image.source="https://github.com/imehdi79/energy-telemetry-pipeline" \
      org.opencontainers.image.authors="Mehdi Rezaei" \
      org.opencontainers.image.licenses="MIT"
ENV PATH=/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HTTP_PORT=4003
COPY --from=build /venv /venv
WORKDIR /app
USER 1000:1000
EXPOSE 4003
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD ["python", "-c", "import os, urllib.request as r; r.urlopen('http://127.0.0.1:' + os.environ['HTTP_PORT'] + '/health/ready', timeout=4)"]
ENTRYPOINT ["python", "-m", "anomaly"]
