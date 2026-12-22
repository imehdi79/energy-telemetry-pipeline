import type { NextFunction, Request, Response } from 'express';
import { Histogram } from 'prom-client';
import type { Registry } from 'prom-client';

/** An open stream lasts for hours and would drown the durations of the real requests. */
const NOT_TIMED = new Set(['/api/stream']);

export function httpMetrics(registry: Registry) {
  const duration = new Histogram({
    name: 'api_http_request_duration_seconds',
    help: 'Duration of HTTP requests',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });
  return (request: Request, response: Response, next: NextFunction): void => {
    const stopTimer = duration.startTimer();
    response.on('finish', () => {
      // The pattern, not the path: one series per device would grow without a limit.
      const route = (request.route as { path?: string } | undefined)?.path ?? 'unmatched';
      if (!NOT_TIMED.has(route)) stopTimer({ method: request.method, route, status: response.statusCode });
    });
    next();
  };
}
