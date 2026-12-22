import type { AnomalyEvent } from '@etp/contracts';
import { formatAgo, formatDateTime } from '../lib/format';
import { deviceHref } from '../lib/router';
import { useNow } from '../lib/use-now';
import { Severity } from './Severity';

interface AnomalyListProps {
  anomalies: AnomalyEvent[];
  /** Left out on the page of the device itself. */
  showDevice?: boolean;
}

export function AnomalyList({ anomalies, showDevice = true }: AnomalyListProps) {
  const now = useNow(10_000);
  return (
    <ul className="anomaly-list">
      {anomalies.map(({ id, severity, ts, message, deviceId }) => (
        <li key={id}>
          <p className="anomaly-head">
            <Severity severity={severity} />
            <time dateTime={ts} title={formatDateTime(ts)}>
              {formatAgo(ts, now)}
            </time>
          </p>
          <p>{message}</p>
          <p className="anomaly-link">
            {showDevice ? (
              <a href={deviceHref(deviceId, { at: ts })}>{deviceId}</a>
            ) : (
              <a href={deviceHref(deviceId, { at: ts })}>
                Show in charts<span className="visually-hidden">: {message}</span>
              </a>
            )}
          </p>
        </li>
      ))}
    </ul>
  );
}
