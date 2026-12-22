"""Health and metrics endpoints. They run in their own threads, so they answer while the loop is busy."""

import json
import logging
from collections.abc import Iterator
from contextlib import contextmanager
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, generate_latest

from anomaly.health import Health

log = logging.getLogger(__name__)

Response = tuple[HTTPStatus, str, bytes]


def _health(ok: bool) -> Response:
    status = HTTPStatus.OK if ok else HTTPStatus.SERVICE_UNAVAILABLE
    return status, "application/json", json.dumps({"status": "ok" if ok else "unavailable"}).encode()


def respond(path: str, health: Health, registry: CollectorRegistry) -> Response:
    match path.partition("?")[0]:
        case "/health/live":
            return _health(health.live)
        case "/health/ready":
            return _health(health.ready and health.live)
        case "/metrics":
            return HTTPStatus.OK, CONTENT_TYPE_LATEST, generate_latest(registry)
        case _:
            return HTTPStatus.NOT_FOUND, "application/json", b'{"status":"not found"}'


@contextmanager
def http_server(port: int, health: Health, registry: CollectorRegistry) -> Iterator[int]:
    """Serves until the block ends and yields the port, which differs from `port` when that is 0."""

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            status, content_type, body = respond(self.path, health, registry)
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:
            log.debug("http request", extra={"request": format % args})

    server = ThreadingHTTPServer(("", port), Handler)
    server.daemon_threads = True
    thread = Thread(target=server.serve_forever, name="http", daemon=True)
    thread.start()
    try:
        yield server.server_port
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
