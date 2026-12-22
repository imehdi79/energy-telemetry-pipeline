import type { AnomalyEvent } from '@etp/contracts';

interface SeverityShapeProps {
  severity: AnomalyEvent['severity'];
  x: number;
  y: number;
  size: number;
}

/** A different shape per severity, so the meaning does not depend on colour. */
export function SeverityShape({ severity, x, y, size }: SeverityShapeProps) {
  const r = size / 2;
  const className = `severity-shape severity-${severity}`;
  if (severity === 'info') return <circle className={className} cx={x} cy={y} r={r * 0.85} />;
  const points =
    severity === 'warning'
      ? `${x},${y - r} ${x + r},${y + r * 0.8} ${x - r},${y + r * 0.8}`
      : `${x},${y - r * 1.15} ${x + r * 1.15},${y} ${x},${y + r * 1.15} ${x - r * 1.15},${y}`;
  return <polygon className={className} points={points} />;
}
