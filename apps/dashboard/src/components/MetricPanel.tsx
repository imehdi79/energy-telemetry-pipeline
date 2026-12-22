import { METRICS } from '@etp/contracts';
import type { AnomalyEvent, DeviceDto, Metric } from '@etp/contracts';
import { useMemo } from 'react';
import { TimeSeriesChart } from '../chart/TimeSeriesChart';
import type { ChartMarker } from '../chart/types';
import { maxGapFor, metricChart, minSpanFor } from '../lib/chart-data';
import { formatAgo, formatMetric, metricLabel, STATE_LABELS, toMillis } from '../lib/format';
import { useNow } from '../lib/use-now';
import { useReadings } from '../state/queries';
import type { ChartWindow } from '../state/queries';
import { Empty, LoadError, Loading } from './StateMessage';

interface MetricPanelProps {
  device: DeviceDto;
  metric: Metric;
  window: ChartWindow;
  anomalies: AnomalyEvent[];
}

const HEIGHT = 170;

export function MetricPanel({ device, metric, window, anomalies }: MetricPanelProps) {
  const now = useNow(5000);
  const { unit, kind } = METRICS[metric];
  const label = metricLabel(metric);
  const latest = device.latest[metric];
  const query = useReadings(device.deviceId, metric, window);
  const { data, isPlaceholderData } = query;
  const follows = window.end === null;
  const chart = useMemo(
    () => data && metricChart(data, follows ? latest : undefined, label),
    [data, follows, latest, label],
  );
  const markers = useMemo(() => toMarkers(anomalies, metric), [anomalies, metric]);
  const states = STATE_LABELS[metric];

  return (
    <section className="panel" aria-label={label}>
      <div className="panel-head">
        <h2>{label}</h2>
        {latest && (
          <p className="metric-latest">
            <strong data-testid={`latest-${metric}`}>{formatMetric(metric, latest.value)}</strong>{' '}
            <span>{formatAgo(latest.ts, now)}</span>
          </p>
        )}
      </div>
      {query.isPending && <Loading what={label.toLowerCase()} height={HEIGHT} />}
      {query.error && !data && (
        <LoadError what={label.toLowerCase()} error={query.error} onRetry={query.refetch} />
      )}
      {data && data.points.length === 0 && <Empty height={HEIGHT}>No readings in this period.</Empty>}
      {chart && data && data.points.length > 0 && (
        <div data-refreshing={isPlaceholderData || undefined}>
          <TimeSeriesChart
            {...chart}
            title={`${label} of ${device.deviceId}`}
            from={(window.end ?? now) - window.spanMs}
            to={Math.min(window.end ?? now, now)}
            maxGap={maxGapFor(data.resolution)}
            unit={unit}
            formatValue={(value) => formatMetric(metric, value)}
            height={HEIGHT}
            markers={markers}
            includeZero={unit === 'W' || kind === 'state'}
            minSpan={minSpanFor(unit)}
            {...(states ? { states } : {})}
          />
        </div>
      )}
    </section>
  );
}

function toMarkers(anomalies: AnomalyEvent[], metric: Metric): ChartMarker[] {
  return anomalies
    .filter((anomaly) => anomaly.metric === metric)
    .map(({ id, ts, value, message, severity }) => ({
      id,
      time: toMillis(ts),
      value,
      label: message,
      severity,
    }));
}
