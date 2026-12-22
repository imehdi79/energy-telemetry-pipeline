import type { AnomalyEvent } from '@etp/contracts';
import { AnomalyTable } from '../components/AnomalyTable';
import { Segmented, SelectField } from '../components/Fields';
import { Empty, LoadError, Loading } from '../components/StateMessage';
import { ANOMALY_KIND_LABELS, ANOMALY_KINDS } from '../lib/format';
import { setParams } from '../lib/router';
import { useAnomalies, useDataSource } from '../state/queries';

const LIMIT = 200;

const SEVERITIES: { value: AnomalyEvent['severity'] | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'critical', label: 'Critical' },
  { value: 'warning', label: 'Warning' },
  { value: 'info', label: 'Info' },
];

export function Anomalies({ params }: { params: URLSearchParams }) {
  const source = useDataSource();
  const kind = ANOMALY_KINDS.find((candidate) => candidate === params.get('kind'));
  const severity = SEVERITIES.find(({ value }) => value === params.get('severity'))?.value ?? 'all';
  const { anomalies, isPending, error, refetch } = useAnomalies({ limit: LIMIT, ...(kind ? { kind } : {}) });
  const matching = anomalies.filter((anomaly) => severity === 'all' || anomaly.severity === severity);

  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Anomalies</h1>
        <div className="filters">
          <SelectField
            label="Kind"
            all="All kinds"
            options={ANOMALY_KINDS.map((value) => ({ value, label: ANOMALY_KIND_LABELS[value] }))}
            value={kind ?? ''}
            onChange={(value) => setParams({ kind: value })}
          />
          <Segmented
            label="Severity"
            options={SEVERITIES}
            value={severity}
            onChange={(value) => setParams({ severity: value === 'all' ? null : value })}
          />
        </div>
      </div>
      <p className="intro">
        Readings that break a rule: a jump no sensor can make, a value that stopped moving, a heat pump that
        gives too little heat, or a grid frequency outside 49.8 to 50.2 Hz.
        {source.kind === 'demo' &&
          ' In this demo a reduced version of the rules runs in your browser, on faults that are added on purpose.'}
      </p>
      {isPending && <Loading what="anomalies" />}
      {error && anomalies.length === 0 && <LoadError what="the anomalies" error={error} onRetry={refetch} />}
      {!isPending && !(error && anomalies.length === 0) && (
        <p className="count" role="status">
          {anomalies.length >= LIMIT
            ? `${matching.length} of the newest ${LIMIT} anomalies`
            : `${matching.length} ${matching.length === 1 ? 'anomaly' : 'anomalies'}`}
          {(kind || severity !== 'all') && (
            <button
              type="button"
              className="link-button"
              onClick={() => setParams({ kind: null, severity: null })}
            >
              Clear filters
            </button>
          )}
        </p>
      )}
      {!isPending && !error && matching.length === 0 && (
        <Empty>
          {kind || severity !== 'all'
            ? 'No anomaly matches these filters.'
            : 'No anomalies have been found. New ones appear here by themselves.'}
        </Empty>
      )}
      {matching.length > 0 && <AnomalyTable anomalies={matching} />}
    </>
  );
}
