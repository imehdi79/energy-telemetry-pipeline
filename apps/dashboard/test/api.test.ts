import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiDataSource, buildUrl } from '../src/data/api-source';
import { backoffMs, openStream, SILENCE_LIMIT_MS } from '../src/data/event-stream';
import type { StreamStatus } from '../src/data/source';

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onopen?: () => void;
  onerror?: () => void;
  closed = false;
  private readonly handlers = new Map<string, (event: { data: string }) => void>();

  constructor() {
    FakeEventSource.all.push(this);
  }
  addEventListener(name: string, handler: (event: { data: string }) => void) {
    this.handlers.set(name, handler);
  }
  close() {
    this.closed = true;
  }
  emit(name: string, data: string) {
    this.handlers.get(name)!({ data });
  }
}

describe('openStream', () => {
  const statuses: StreamStatus['state'][] = [];
  const received: unknown[] = [];
  let close: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.all = [];
    statuses.length = 0;
    received.length = 0;
    close = openStream('/api/stream', {
      onStatus: ({ state }) => statuses.push(state),
      events: { pipeline: (data) => received.push(data) },
      createSource: () => new FakeEventSource() as unknown as EventSource,
      random: () => 0,
    });
  });
  afterEach(() => {
    close();
    vi.useRealTimers();
  });

  it('waits longer after every failure and starts again at one second after data', () => {
    const opened = () => FakeEventSource.all.length;
    FakeEventSource.all[0]!.onerror!();
    vi.advanceTimersByTime(999);
    expect(opened()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(opened()).toBe(2);
    FakeEventSource.all[1]!.onerror!();
    vi.advanceTimersByTime(1999);
    expect(opened()).toBe(2);
    vi.advanceTimersByTime(1);
    expect(opened()).toBe(3);

    FakeEventSource.all[2]!.onopen!();
    FakeEventSource.all[2]!.emit('pipeline', '{"writerLag":1}');
    FakeEventSource.all[2]!.onerror!();
    vi.advanceTimersByTime(1000);
    expect(opened()).toBe(4);
    expect(received).toEqual([{ writerLag: 1 }]);
    expect(statuses).toEqual(['connecting', 'retrying', 'retrying', 'open', 'retrying']);
  });

  it('replaces a connection that went silent', () => {
    FakeEventSource.all[0]!.onopen!();
    vi.advanceTimersByTime(SILENCE_LIMIT_MS + 1000);
    expect(FakeEventSource.all[0]!.closed).toBe(true);
    expect(FakeEventSource.all).toHaveLength(2);
  });

  it('survives an event that is not JSON', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    FakeEventSource.all[0]!.emit('pipeline', 'oops');
    expect(received).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('does not reconnect after it was closed', () => {
    FakeEventSource.all[0]!.onerror!();
    close();
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all).toHaveLength(1);
  });
});

it('limits the backoff to 30 seconds and spreads it by up to half', () => {
  expect(backoffMs(20, () => 0)).toBe(30_000);
  expect(backoffMs(20, () => 1)).toBe(15_000);
});

describe('ApiDataSource', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('leaves out parameters without a value', () => {
    expect(buildUrl('/api', '/anomalies', { deviceId: 'a b', kind: undefined, limit: 5 })).toBe(
      '/api/anomalies?deviceId=a+b&limit=5',
    );
  });

  it('shows the detail of a problem response', async () => {
    const body = JSON.stringify({ title: 'Not Found', detail: 'No device x.' });
    vi.stubGlobal('fetch', async () => new Response(body, { status: 404 }));
    await expect(new ApiDataSource().device('x')).rejects.toMatchObject({
      message: 'No device x.',
      status: 404,
    });
  });

  it('explains an HTML error page and a missing network', async () => {
    vi.stubGlobal('fetch', async () => new Response('<h1>Bad gateway</h1>', { status: 502 }));
    await expect(new ApiDataSource().devices()).rejects.toThrow('status 502');
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('failed')));
    await expect(new ApiDataSource().devices()).rejects.toThrow('cannot be reached');
  });
});
