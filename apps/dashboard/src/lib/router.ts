import { useMemo, useSyncExternalStore } from 'react';

/** Hash routes work on any static host and under any sub-path without server rules. */
export type Route =
  | { view: 'overview' }
  | { view: 'devices' }
  | { view: 'device'; deviceId: string }
  | { view: 'anomalies' }
  | { view: 'pipeline' }
  | { view: 'not-found' };

export interface Location {
  route: Route;
  params: URLSearchParams;
}

export function parseHash(hash: string): Location {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?', 2);
  return { route: matchPath(path.split('/').filter(Boolean)), params: new URLSearchParams(query) };
}

function matchPath([view, id, ...rest]: string[]): Route {
  if (rest.length > 0) return { view: 'not-found' };
  if (view === undefined) return { view: 'overview' };
  if (view === 'devices' && id !== undefined) return { view: 'device', deviceId: safeDecode(id) };
  if (id !== undefined) return { view: 'not-found' };
  if (view === 'devices' || view === 'anomalies' || view === 'pipeline') return { view };
  return { view: 'not-found' };
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

type Params = Record<string, string | null | undefined>;

export function href(path: string, params: Params = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const search = query.toString();
  return `#${path}${search ? `?${search}` : ''}`;
}

export const deviceHref = (deviceId: string, params?: Params): string =>
  href(`/devices/${encodeURIComponent(deviceId)}`, params);

/** Filters replace the history entry, so "back" leaves the page instead of undoing every filter. */
export function setParams(changes: Params): void {
  const [path = '#/', query = ''] = (window.location.hash || '#/').split('?', 2);
  const next = new URLSearchParams(query);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  const search = next.toString();
  window.history.replaceState(null, '', `${path}${search ? `?${search}` : ''}`);
  window.dispatchEvent(new Event('hashchange'));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useLocation(): Location {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => parseHash(hash), [hash]);
}
