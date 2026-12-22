import type { DeviceDto } from '@etp/contracts';
import { headlineMetric } from '../lib/chart-data';
import { DEVICE_TYPE_LABELS, formatAgo, formatMetric, formatSite, metricLabel } from '../lib/format';
import { deviceHref } from '../lib/router';
import { useNow } from '../lib/use-now';
import { OnlineState } from './OnlineState';

export function DeviceTable({ devices }: { devices: DeviceDto[] }) {
  const now = useNow(5000);
  return (
    <table className="device-table">
      <thead>
        <tr>
          <th scope="col">Device</th>
          <th scope="col" className="wide-only">
            Site
          </th>
          <th scope="col" className="wide-only">
            Type
          </th>
          <th scope="col">Status</th>
          <th scope="col" className="number">
            Latest value
          </th>
          <th scope="col" className="number wide-only">
            Last seen
          </th>
        </tr>
      </thead>
      <tbody>
        {devices.map((device) => (
          <DeviceRow key={device.deviceId} device={device} now={now} />
        ))}
      </tbody>
    </table>
  );
}

function DeviceRow({ device, now }: { device: DeviceDto; now: number }) {
  const metric = headlineMetric(device.latest);
  const reading = metric && device.latest[metric];
  return (
    <tr>
      <th scope="row">
        <a href={deviceHref(device.deviceId)}>{device.deviceId}</a>
        <span className="narrow-only">
          {DEVICE_TYPE_LABELS[device.type]}, {formatSite(device.siteId)}
        </span>
      </th>
      <td className="wide-only">{formatSite(device.siteId)}</td>
      <td className="wide-only">{DEVICE_TYPE_LABELS[device.type]}</td>
      <td>
        <OnlineState online={device.online} />
      </td>
      <td className="number">
        {metric && reading ? (
          <>
            <strong>{formatMetric(metric, reading.value)}</strong>
            <span className="metric-name">{metricLabel(metric)}</span>
          </>
        ) : (
          'No data'
        )}
      </td>
      <td className="number wide-only">{formatAgo(device.lastSeen, now)}</td>
    </tr>
  );
}
