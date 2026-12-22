import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import type { Registry } from 'prom-client';

export interface HttpOptions {
  port: number;
  registry: Registry;
  isReady: () => boolean;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

export async function startHttp({ port, registry, isReady }: HttpOptions): Promise<Server> {
  const routes: Record<string, (response: ServerResponse) => void | Promise<void>> = {
    '/health/live': (response) => sendJson(response, 200, { status: 'ok' }),
    '/health/ready': (response) => {
      const ready = isReady();
      sendJson(response, ready ? 200 : 503, { status: ready ? 'ok' : 'unavailable', mqtt: ready });
    },
    '/metrics': async (response) => {
      const body = await registry.metrics();
      response.writeHead(200, { 'content-type': registry.contentType }).end(body);
    },
  };
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const route = Object.hasOwn(routes, path) ? routes[path] : undefined;
    if (!route) return sendJson(response, 404, { status: 'not found' });
    Promise.resolve(route(response)).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(port, resolve);
  });
  return server;
}
