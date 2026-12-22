import type { PipelineStatusDto } from '@etp/contracts';
import { formatDuration, formatNumber } from '../lib/format';

interface Stage {
  name: string;
  role: string;
  figure: { value: string; label: string; explanation: string; simulated: boolean };
}

function formatShare(percent: number): string {
  return percent > 0 && percent < 0.01 ? 'less than 0.01%' : `${formatNumber(percent, 2)}%`;
}

function stagesOf(status: PipelineStatusDto, isDemo: boolean): Stage[] {
  const { readingsStored, duplicatesSkipped, deadLetters, writerLag, endToEndP95Ms } = status;
  const arrived = readingsStored + duplicatesSkipped;
  const share = arrived === 0 ? 0 : (duplicatesSkipped / arrived) * 100;
  return [
    {
      name: 'Ingest',
      role: 'Checks and decodes each message',
      figure: {
        value: formatNumber(deadLetters),
        label: 'dead letters',
        explanation: 'Messages that could not be read; they are kept with a reason and can be sent again.',
        simulated: false,
      },
    },
    {
      name: 'Kafka',
      role: 'Holds messages until they are stored',
      figure: {
        value: formatNumber(writerLag),
        label: 'messages waiting',
        explanation: 'If this keeps growing, the writer is slower than the devices.',
        simulated: isDemo,
      },
    },
    {
      name: 'Writer',
      role: 'Stores messages in batches',
      figure: {
        value: formatNumber(duplicatesSkipped),
        label: 'duplicates skipped',
        explanation: `Values that arrived again after a retry, ${formatShare(share)} of all; none is stored twice.`,
        simulated: false,
      },
    },
    {
      name: isDemo ? 'Browser memory' : 'TimescaleDB',
      role: isDemo ? 'Takes the place of TimescaleDB here' : 'Keeps every value',
      figure: {
        value: formatNumber(readingsStored),
        label: 'values stored',
        explanation: isDemo
          ? 'All values since the start, including the week of history generated when the page loaded.'
          : 'All metric values stored since the pipeline first ran.',
        simulated: false,
      },
    },
    {
      name: 'All steps',
      role: 'From the device to the database',
      figure: {
        value: endToEndP95Ms === null ? 'Idle' : formatDuration(endToEndP95Ms),
        label: 'or less for 95% of values',
        explanation: 'Measured from the time on the device to the commit in the database.',
        simulated: isDemo,
      },
    },
  ];
}

export function PipelineStages({ status, isDemo }: { status: PipelineStatusDto; isDemo: boolean }) {
  return (
    <ol className="stages">
      {stagesOf(status, isDemo).map(({ name, role, figure }) => (
        <li key={name}>
          <h2>{name}</h2>
          <p className="stage-role">{role}</p>
          <p className="stage-figure">
            <strong data-testid={`stage-${name}`}>{figure.value}</strong> {figure.label}{' '}
            {figure.simulated && <span className="tag">Simulated</span>}
          </p>
          <p className="note">{figure.explanation}</p>
        </li>
      ))}
    </ol>
  );
}
