import { useMemo } from 'react';
import { TimeSeriesChart } from '../chart/TimeSeriesChart';
import { PipelineStages } from '../components/PipelineStages';
import { Empty, LoadError, Loading } from '../components/StateMessage';
import { formatDuration, formatNumber } from '../lib/format';
import { useNow } from '../lib/use-now';
import { useLiveStore } from '../state/live-store';
import type { PipelineSample } from '../state/live-store';
import { useDataSource, usePipeline } from '../state/queries';

interface HistoryChart {
  key: 'ratePerSecond' | 'writerLag' | 'endToEndP95Ms';
  label: string;
  unit: string;
  explanation: string;
  format: (value: number) => string;
  minSpan: number;
  /** Cannot be measured without a backend. */
  simulatedInDemo: boolean;
}

const CHARTS: HistoryChart[] = [
  {
    key: 'ratePerSecond',
    label: 'Values stored per second',
    unit: '/s',
    explanation: 'How many metric values reach the database, averaged over the last minute.',
    format: (value) => `${formatNumber(value, value < 100 ? 1 : 0)} /s`,
    minSpan: 5,
    simulatedInDemo: false,
  },
  {
    key: 'writerLag',
    label: 'Messages waiting',
    unit: '',
    explanation: 'Messages in Kafka that the writer has not stored yet; it should return to near zero.',
    format: (value) => `${formatNumber(value)} messages`,
    minSpan: 10,
    simulatedInDemo: true,
  },
  {
    key: 'endToEndP95Ms',
    label: 'Time from device to database',
    unit: 'ms',
    explanation: '95 of 100 values are stored faster than this, counted from the time on the device.',
    format: formatDuration,
    minSpan: 200,
    simulatedInDemo: true,
  },
];

const MIN_WINDOW_MS = 60_000;
const MAX_WINDOW_MS = 15 * 60_000;

export function Pipeline() {
  const isDemo = useDataSource().kind === 'demo';
  const { status, isPending, error, refetch } = usePipeline();
  const history = useLiveStore((state) => state.pipelineHistory);

  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Pipeline</h1>
      </div>
      <p className="intro">
        The way of a reading from the device to the database, with the number to watch at each step.
      </p>
      {isPending && !status && <Loading what="the pipeline status" height={200} />}
      {error && !status && <LoadError what="the pipeline status" error={error} onRetry={refetch} />}
      {status && <PipelineStages status={status} isDemo={isDemo} />}
      <section aria-labelledby="history-heading">
        <h2 id="history-heading">Since you opened this page</h2>
        {history.length < 2 ? (
          <Empty>The charts start as soon as the live stream has delivered two updates.</Empty>
        ) : (
          <div className="pipeline-charts">
            {CHARTS.map((chart) => (
              <PipelineChart
                key={chart.key}
                chart={chart}
                history={history}
                simulated={isDemo && chart.simulatedInDemo}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

interface PipelineChartProps {
  chart: HistoryChart;
  history: PipelineSample[];
  simulated: boolean;
}

function PipelineChart({ chart, history, simulated }: PipelineChartProps) {
  const now = useNow(1000);
  const { key, label, unit, explanation, format, minSpan } = chart;
  const { times, series } = useMemo(
    () => ({
      times: history.map((sample) => sample.at),
      series: [{ key, label, color: 'var(--accent)', values: history.map((sample) => sample[key]) }],
    }),
    [history, key, label],
  );
  const age = now - times[0]!;
  const spanMs = Math.min(MAX_WINDOW_MS, Math.max(MIN_WINDOW_MS, age));
  const latest = history.at(-1)![key];

  return (
    <section className="panel" aria-label={label}>
      <div className="panel-head">
        <h3>
          {label} {simulated && <span className="tag">Simulated</span>}
        </h3>
        <p className="metric-latest">
          <strong>{latest === null ? 'Idle' : format(latest)}</strong>
        </p>
      </div>
      <p className="note">{explanation}</p>
      <TimeSeriesChart
        title={simulated ? `${label}, simulated` : label}
        times={times}
        series={series}
        from={now - spanMs}
        to={now}
        maxGap={60_000}
        unit={unit}
        formatValue={format}
        height={150}
        includeZero
        minSpan={minSpan}
      />
    </section>
  );
}
