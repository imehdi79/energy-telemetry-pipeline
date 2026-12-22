import { memo, useId } from 'react';
import { SeverityShape } from '../components/SeverityShape';
import { bandPath, linePath, segments } from './path';
import type { ChartData, ChartMarker, ChartSeries } from './types';

interface Label {
  value: number;
  text: string;
}

interface PlotProps extends ChartData {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  x: (time: number) => number;
  y: (value: number) => number;
  maxGap: number;
  markers: ChartMarker[];
  valueLabels: Label[];
  timeLabels: Label[];
  active: number;
}

export function Plot(props: PlotProps) {
  const { width, height, left, right, top, bottom, x, y, times, series, active } = props;
  const clipId = useId();

  return (
    <svg width={width} height={height} aria-hidden="true">
      {props.valueLabels.map(({ value, text }) => (
        <g key={value}>
          <line
            className={value === 0 ? 'chart-axis' : 'chart-grid'}
            x1={left}
            x2={right}
            y1={Math.round(y(value)) + 0.5}
            y2={Math.round(y(value)) + 0.5}
          />
          <text className="chart-label" x={left - 8} y={y(value)} dy="0.35em" textAnchor="end">
            {text}
          </text>
        </g>
      ))}
      {props.timeLabels.map(({ value, text }) => (
        <text
          key={value}
          className="chart-label"
          x={x(value)}
          y={height - 6}
          textAnchor={x(value) > right - 24 ? 'end' : x(value) < left + 16 ? 'start' : 'middle'}
        >
          {text}
        </text>
      ))}
      {/* The first bucket can begin before the window. The extra pixels leave room for the line width. */}
      <clipPath id={clipId}>
        <rect x={left} y={top - 2} width={Math.max(0, right - left + 2)} height={bottom - top + 4} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <SeriesPaths
          times={times}
          series={series}
          maxGap={props.maxGap}
          x={x}
          // The value scale is linear, so two points describe it. Numbers compare by value, which lets memo()
          // skip the paths while only the crosshair moves.
          y0={y(0)}
          y1={y(1)}
        />
      </g>
      {props.markers.map((marker) => (
        <SeverityShape
          key={marker.id}
          severity={marker.severity}
          x={x(marker.time)}
          y={y(marker.value)}
          size={12}
        />
      ))}
      {active >= 0 && (
        <g>
          <line
            className="chart-crosshair"
            x1={x(times[active]!)}
            x2={x(times[active]!)}
            y1={top}
            y2={bottom}
          />
          {series.map(({ key, color, values }) =>
            values[active] == null ? null : (
              <circle
                key={key}
                className="chart-dot"
                cx={x(times[active]!)}
                cy={y(values[active])}
                r={4.5}
                style={{ fill: color }}
              />
            ),
          )}
        </g>
      )}
    </svg>
  );
}

interface SeriesPathsProps {
  times: number[];
  series: ChartSeries[];
  maxGap: number;
  x: (time: number) => number;
  y0: number;
  y1: number;
}

const SeriesPaths = memo(function SeriesPaths({ times, series, maxGap, x, y0, y1 }: SeriesPathsProps) {
  const y = (value: number) => y0 + value * (y1 - y0);
  return series.map(({ key, color, values, band }) => {
    const parts = segments(times, values, maxGap);
    return (
      <g key={key}>
        {band && (
          <path
            className="chart-band"
            style={{ fill: color }}
            d={bandPath(parts, times, band.min, band.max, x, y)}
          />
        )}
        <path className="chart-line" style={{ stroke: color }} d={linePath(parts, times, values, x, y)} />
      </g>
    );
  });
});
