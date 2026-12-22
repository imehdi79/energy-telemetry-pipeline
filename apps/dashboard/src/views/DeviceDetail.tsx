import { DEVICE_METRICS } from '@etp/contracts';
import type { DeviceDto } from '@etp/contracts';
import { AnomalyList } from '../components/AnomalyList';
import { Segmented } from '../components/Fields';
import { MetricPanel } from '../components/MetricPanel';
import { OnlineState } from '../components/OnlineState';
import { Empty, LoadError, Loading } from '../components/StateMessage';
import { DEVICE_TYPE_LABELS, formatAgo, formatDateTime, formatSite } from '../lib/format';
import { parseRange, rangeOptions, RANGES } from '../lib/ranges';
import { href, setParams } from '../lib/router';
import { useNow } from '../lib/use-now';
import { useAnomalies, useDevice } from '../state/queries';

const RANGE_KEYS = ['1h', '24h', '7d'] as const;

interface DeviceDetailProps {
  deviceId: string;
  params: URLSearchParams;
}

export function DeviceDetail({ deviceId, params }: DeviceDetailProps) {
  const { device, isPending, error, refetch } = useDevice(deviceId);
  const at = Date.parse(params.get('at') ?? '');
  const centre = Number.isNaN(at) ? null : at;
  const range = parseRange(params.get('range'), RANGE_KEYS, '1h');
  const { spanMs } = RANGES[range];
  const end = centre === null ? null : centre + spanMs / 2;
  const { anomalies, ...anomalyQuery } = useAnomalies({ deviceId });

  return (
    <>
      <p className="breadcrumb">
        <a href={href('/devices')}>Devices</a>
      </p>
      <div className="page-head">
        <h1 tabIndex={-1}>{deviceId}</h1>
        <div className="filters">
          <Segmented
            label="Range"
            options={rangeOptions(RANGE_KEYS)}
            value={range}
            onChange={(value) => setParams({ range: value })}
          />
        </div>
      </div>

      {isPending && <Loading what="the device" />}
      {error && !device && <LoadError what={`device ${deviceId}`} error={error} onRetry={refetch} />}
      {device && <DeviceFacts device={device} />}
      {device && centre !== null && (
        <p className="at-notice" role="status">
          Showing {RANGES[range].label} around {formatDateTime(centre)}.
          <button type="button" className="link-button" onClick={() => setParams({ at: null })}>
            Back to now
          </button>
        </p>
      )}
      {device && (
        <div className="device-columns">
          <div className="metric-panels">
            {DEVICE_METRICS[device.type]
              .filter((metric) => device.latest[metric] !== undefined)
              .map((metric) => (
                <MetricPanel
                  key={metric}
                  device={device}
                  metric={metric}
                  window={{ spanMs, end }}
                  anomalies={anomalies}
                />
              ))}
          </div>
          <section aria-labelledby="device-anomalies-heading">
            <h2 id="device-anomalies-heading">Anomalies of this device</h2>
            {anomalyQuery.isPending && <Loading what="anomalies" />}
            {anomalyQuery.error && anomalies.length === 0 && (
              <LoadError what="the anomalies" error={anomalyQuery.error} onRetry={anomalyQuery.refetch} />
            )}
            {!anomalyQuery.isPending && !anomalyQuery.error && anomalies.length === 0 && (
              <Empty>No anomalies have been found for this device.</Empty>
            )}
            <AnomalyList anomalies={anomalies.slice(0, 20)} showDevice={false} />
          </section>
        </div>
      )}
    </>
  );
}

function DeviceFacts({ device }: { device: DeviceDto }) {
  const now = useNow(1000);
  return (
    <dl className="facts">
      <div>
        <dt>Status</dt>
        <dd>
          <OnlineState online={device.online} />
        </dd>
      </div>
      <div>
        <dt>Last seen</dt>
        <dd>{formatAgo(device.lastSeen, now)}</dd>
      </div>
      <div>
        <dt>Site</dt>
        <dd>{formatSite(device.siteId)}</dd>
      </div>
      <div>
        <dt>Type</dt>
        <dd>{DEVICE_TYPE_LABELS[device.type]}</dd>
      </div>
      <div>
        <dt>Connection</dt>
        <dd>{device.source === 'enocean' ? 'EnOcean radio' : 'JSON over MQTT'}</dd>
      </div>
      <div>
        <dt>First seen</dt>
        <dd>{formatDateTime(device.firstSeen)}</dd>
      </div>
    </dl>
  );
}
