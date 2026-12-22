import type { PowerBalance } from '../lib/power';

export interface BalancePart {
  key: string;
  label: string;
  watts: number;
  color: string;
}

export function balanceRows({ supply, use }: PowerBalance): {
  key: string;
  label: string;
  watts: number;
  parts: BalancePart[];
}[] {
  return [
    {
      key: 'supply',
      label: 'Coming in',
      watts: supply.totalW,
      parts: [
        { key: 'solar', label: 'Solar', watts: supply.solarW, color: 'var(--series-solar)' },
        { key: 'grid', label: 'From the grid', watts: supply.fromGridW, color: 'var(--series-grid)' },
      ],
    },
    {
      key: 'use',
      label: 'Going out',
      watts: use.totalW,
      parts: [
        { key: 'heat', label: 'Heat pumps', watts: use.heatPumpW, color: 'var(--series-heat)' },
        { key: 'ev', label: 'EV charging', watts: use.evW, color: 'var(--series-ev)' },
        { key: 'other', label: 'Everything else', watts: use.otherW, color: 'var(--series-other)' },
        { key: 'export', label: 'Fed into the grid', watts: use.toGridW, color: 'var(--series-grid)' },
      ],
    },
  ];
}

/** One bar, as wide as its share of `scaleW`. The numbers stand beside it, so it is hidden from readers. */
export function BalanceBar({ parts, scaleW }: { parts: BalancePart[]; scaleW: number }) {
  return (
    <div className="balance-bar" aria-hidden="true">
      {parts
        .filter((part) => part.watts > 0)
        .map(({ key, watts, color }) => (
          <span key={key} style={{ width: `${(watts / (scaleW || 1)) * 100}%`, background: color }} />
        ))}
    </div>
  );
}
