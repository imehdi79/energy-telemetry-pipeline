import type { AnomalyEvent } from '@etp/contracts';
import type { SqlQuery } from '../database/database.js';

const COLUMNS: readonly { name: string; type: string; value: (event: AnomalyEvent) => unknown }[] = [
  { name: 'id', type: 'uuid', value: (event) => event.id },
  { name: 'site_id', type: 'text', value: (event) => event.siteId },
  { name: 'device_id', type: 'text', value: (event) => event.deviceId },
  { name: 'metric', type: 'text', value: (event) => event.metric },
  { name: 'kind', type: 'text', value: (event) => event.kind },
  { name: 'severity', type: 'text', value: (event) => event.severity },
  { name: 'time', type: 'timestamptz', value: (event) => event.ts },
  { name: 'value', type: 'float8', value: (event) => event.value },
  { name: 'expected', type: 'float8', value: (event) => event.expected },
  { name: 'score', type: 'float8', value: (event) => event.score },
  // PostgreSQL text cannot hold a NUL character, and one such message would fail its whole batch forever.
  { name: 'message', type: 'text', value: (event) => event.message.replaceAll('\0', '') },
  { name: 'detected_at', type: 'timestamptz', value: (event) => event.detectedAt },
];

const INSERT = `INSERT INTO anomalies (${COLUMNS.map(({ name }) => name).join(', ')})
  SELECT * FROM unnest(${COLUMNS.map(({ type }, index) => `$${index + 1}::${type}[]`).join(', ')})
  ON CONFLICT (id) DO NOTHING`;

export function insertAnomalies(events: readonly AnomalyEvent[]): SqlQuery {
  const sorted = events.toSorted((a, b) => (a.id < b.id ? -1 : 1));
  return { text: INSERT, values: COLUMNS.map(({ value }) => sorted.map(value)) };
}
