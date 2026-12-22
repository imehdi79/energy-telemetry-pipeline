import { useState } from 'react';
import { formatDateTime } from '../lib/format';
import type { ChartData } from './types';

interface ChartTableProps extends ChartData {
  caption: string;
  formatValue: (value: number) => string;
}

/** The same numbers as the chart, newest first. Rendered only while open: a day has 1,440 rows. */
export function ChartTable({ caption, times, series, formatValue }: ChartTableProps) {
  const [open, setOpen] = useState(false);
  const hasBand = series.some((entry) => entry.band);
  return (
    <details className="chart-table" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Show as table</summary>
      {open && (
        <div className="table-scroll chart-table-scroll" tabIndex={0} role="region" aria-label={caption}>
          <table>
            <caption>{caption}</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                {series.map(({ key, label }) => (
                  <th key={key} scope="col" className="number">
                    {label}
                  </th>
                ))}
                {hasBand && (
                  <>
                    <th scope="col" className="number">
                      Lowest
                    </th>
                    <th scope="col" className="number">
                      Highest
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {times
                .map((time, index) => (
                  <tr key={time}>
                    <th scope="row">{formatDateTime(time)}</th>
                    {series.map(({ key, values }) => (
                      <td key={key} className="number">
                        {values[index] == null ? 'No data' : formatValue(values[index])}
                      </td>
                    ))}
                    {hasBand && (
                      <>
                        <td className="number">{formatValue(series[0]!.band!.min[index]!)}</td>
                        <td className="number">{formatValue(series[0]!.band!.max[index]!)}</td>
                      </>
                    )}
                  </tr>
                ))
                .reverse()}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
