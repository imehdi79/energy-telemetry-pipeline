import type { AnomalyEvent } from '@etp/contracts';
import { SeverityShape } from './SeverityShape';

const LABELS: Record<AnomalyEvent['severity'], string> = {
  info: 'Info',
  warning: 'Warning',
  critical: 'Critical',
};

export function Severity({ severity }: { severity: AnomalyEvent['severity'] }) {
  return (
    <span className="severity">
      <svg width="16" height="16" aria-hidden="true">
        <SeverityShape severity={severity} x={8} y={8} size={11} />
      </svg>
      {LABELS[severity]}
    </span>
  );
}
