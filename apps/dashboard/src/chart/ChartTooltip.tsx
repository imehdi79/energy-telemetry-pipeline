import { formatClockSeconds, formatDay } from '../lib/format';
import type { ChartMarker } from './types';

interface ChartTooltipProps {
  time: number;
  position: number;
  width: number;
  /** Markers close to the crosshair. */
  notes: ChartMarker[];
  rows: { key: string; label: string; color: string; value: string; range: string | null }[];
}

export function ChartTooltip({ time, position, width, notes, rows }: ChartTooltipProps) {
  const onLeft = position > width / 2;
  return (
    <div
      className="chart-tooltip"
      role="status"
      style={onLeft ? { right: width - position + 12 } : { left: position + 12 }}
    >
      <p className="chart-tooltip-time">
        {formatDay(time)}, {formatClockSeconds(time)}
      </p>
      <ul>
        {rows.map(({ key, label, color, value, range }) => (
          <li key={key}>
            <span className="line-key" style={{ background: color }} />
            <strong>{value}</strong> <span>{label}</span>
            {range && <small>Range {range}</small>}
          </li>
        ))}
      </ul>
      {notes.map(({ id, label }) => (
        <p key={id}>{label}</p>
      ))}
    </div>
  );
}
