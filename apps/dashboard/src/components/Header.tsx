import { href } from '../lib/router';
import type { Route } from '../lib/router';
import { ConnectionState } from './ConnectionState';

const LINKS: { path: string; label: string; views: Route['view'][] }[] = [
  { path: '/', label: 'Overview', views: ['overview'] },
  { path: '/devices', label: 'Devices', views: ['devices', 'device'] },
  { path: '/anomalies', label: 'Anomalies', views: ['anomalies'] },
  { path: '/pipeline', label: 'Pipeline', views: ['pipeline'] },
];

export function Header({ view }: { view: Route['view'] }) {
  return (
    <header className="header">
      <a className="brand" href={href('/')}>
        <svg viewBox="0 0 20 16" width="25" height="20" aria-hidden="true">
          <rect x="0" y="0" width="9" height="7" style={{ fill: 'var(--series-solar)' }} />
          <rect x="11" y="0" width="9" height="7" style={{ fill: 'var(--series-grid)' }} />
          <rect x="0" y="9" width="5" height="7" style={{ fill: 'var(--series-heat)' }} />
          <rect x="7" y="9" width="13" height="7" style={{ fill: 'var(--series-other)' }} />
        </svg>
        Energy telemetry
      </a>
      <nav aria-label="Main">
        <ul>
          {LINKS.map(({ path, label, views }) => (
            <li key={path}>
              <a href={href(path)} aria-current={views.includes(view) ? 'page' : undefined}>
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <ConnectionState />
    </header>
  );
}
