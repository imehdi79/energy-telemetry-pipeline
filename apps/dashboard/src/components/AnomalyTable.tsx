import type { AnomalyEvent } from '@etp/contracts';
import { ANOMALY_KIND_LABELS, formatDateTime, formatMetric, formatSite, metricLabel } from '../lib/format';
import { deviceHref } from '../lib/router';
import { Severity } from './Severity';

export function AnomalyTable({ anomalies }: { anomalies: AnomalyEvent[] }) {
  return (
    <table className="anomaly-table">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Severity</th>
          <th scope="col">What happened</th>
          <th scope="col">Device</th>
          <th scope="col" className="number">
            Measured
          </th>
          <th scope="col" className="number">
            Expected
          </th>
        </tr>
      </thead>
      <tbody>
        {anomalies.map(({ id, ts, severity, kind, message, deviceId, siteId, metric, value, expected }) => (
          <tr key={id}>
            <td data-cell="time">
              <time dateTime={ts}>{formatDateTime(ts)}</time>
            </td>
            <td data-cell="severity">
              <Severity severity={severity} />
            </td>
            <td data-cell="message">
              <strong>{ANOMALY_KIND_LABELS[kind]}</strong>
              <span className="cell-detail">{message}</span>
            </td>
            <td data-cell="device">
              <a href={deviceHref(deviceId, { at: ts })}>{deviceId}</a>
              <span className="cell-detail">
                {formatSite(siteId)}, {metricLabel(metric).toLowerCase()}
              </span>
            </td>
            <td data-cell="value" className="number">
              {formatMetric(metric, value)}
            </td>
            <td data-cell="expected" className="number">
              {expected === null ? 'Not given' : formatMetric(metric, expected)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
