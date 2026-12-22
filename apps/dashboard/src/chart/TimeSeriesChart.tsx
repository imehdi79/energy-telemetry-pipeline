import { useId, useMemo, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { formatClock, formatDateTime, formatDay, formatTick } from '../lib/format';
import { ChartTable } from './ChartTable';
import { ChartTooltip } from './ChartTooltip';
import { Plot } from './Plot';
import { extentOf, linear, nearestIndex, timeTicks, valueTicks } from './scale';
import type { Extent } from './scale';
import type { ChartData, ChartMarker } from './types';
import { useWidth } from './use-width';

export interface TimeSeriesChartProps extends ChartData {
  /** Read out by screen readers and used as the caption of the table. */
  title: string;
  from: number;
  to: number;
  /** Longest distance between two points that still belong together. */
  maxGap: number;
  unit: string;
  formatValue: (value: number) => string;
  height?: number;
  markers?: ChartMarker[];
  /** Pull zero into the scale. Right for power, wrong for a grid frequency around 50 Hz. */
  includeZero?: boolean;
  /** Smallest value range to show, so that noise in a steady signal does not look like an event. */
  minSpan?: number;
  /** Fixed ticks with their own labels, for on/off metrics. */
  states?: [off: string, on: string];
}

const MARGIN = { top: 10, right: 12, bottom: 24 };
const NO_MARKERS: ChartMarker[] = [];

function valueExtent(props: TimeSeriesChartProps, markers: ChartMarker[]): Extent {
  const lists = props.series.flatMap(({ values, band }) => [values, ...(band ? [band.min, band.max] : [])]);
  const extent = extentOf([...lists, markers.map((marker) => marker.value)]) ?? { min: 0, max: 1 };
  if (props.includeZero) {
    extent.min = Math.min(extent.min, 0);
    extent.max = Math.max(extent.max, 0);
  }
  const missing = (props.minSpan ?? 0) - (extent.max - extent.min);
  if (missing <= 0) return extent;
  // A quantity that starts at zero grows upwards only: there is nothing below zero to show.
  if (props.includeZero && extent.min === 0) return { min: 0, max: extent.max + missing };
  return { min: extent.min - missing / 2, max: extent.max + missing / 2 };
}

export function TimeSeriesChart(props: TimeSeriesChartProps) {
  const { title, times, series, from, to, unit, formatValue, height = 220, states } = props;
  const markers = (props.markers ?? NO_MARKERS).filter(({ time }) => time >= from && time <= to);
  const [ref, width] = useWidth();
  const [activeTime, setActiveTime] = useState<number | null>(null);
  const hintId = useId();

  const ticks = states ? { values: [0, 1], step: 1 } : valueTicks(valueExtent(props, markers), height / 48);
  const tickLabel = (value: number) => (states ? states[value]! : formatTick(value, ticks.step, unit));
  const labels = ticks.values.map((value) => ({ value, text: tickLabel(value) }));
  const left = Math.ceil(Math.max(...labels.map(({ text }) => text.length)) * 6.4) + 12;
  const domain = states
    ? { min: -0.1, max: 1.1 }
    : { min: ticks.values[0]!, max: ticks.values[ticks.values.length - 1]! };

  const x = useMemo(
    () => linear({ min: from, max: to }, left, Math.max(left + 1, width - MARGIN.right)),
    [from, to, left, width],
  );
  const y = linear(domain, height - MARGIN.bottom, MARGIN.top);
  const axis = timeTicks(from, to, Math.max(2, Math.floor((width - left) / 72)));
  const timeLabels = axis.values.map((value) => ({
    value,
    text: axis.step >= 86_400_000 ? formatDay(value) : formatClock(value),
  }));

  const active = activeTime === null ? -1 : nearestIndex(times, activeTime);

  const moveTo = (index: number) => {
    const target = times[Math.max(0, Math.min(times.length - 1, index))];
    if (target !== undefined) setActiveTime(target);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const position = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const share = (position - left) / Math.max(1, width - MARGIN.right - left);
    setActiveTime(from + share * (to - from));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const current = active === -1 ? times.length - 1 : active;
    const jump = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft') moveTo(current - jump);
    else if (event.key === 'ArrowRight') moveTo(current + jump);
    else if (event.key === 'Home') moveTo(0);
    else if (event.key === 'End') moveTo(times.length - 1);
    else if (event.key === 'Escape') setActiveTime(null);
    else return;
    event.preventDefault();
  };

  return (
    <div className="chart">
      <div
        ref={ref}
        className="chart-plot"
        role="group"
        aria-label={`${title}, chart`}
        aria-describedby={hintId}
        tabIndex={0}
        style={{ height }}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActiveTime(null)}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) moveTo(times.length - 1);
        }}
        onBlur={() => setActiveTime(null)}
        onKeyDown={onKeyDown}
      >
        <span id={hintId} hidden>
          Use the left and right arrow keys to read values.
        </span>
        {width > 0 && (
          <Plot
            width={width}
            height={height}
            left={left}
            right={width - MARGIN.right}
            bottom={height - MARGIN.bottom}
            top={MARGIN.top}
            x={x}
            y={y}
            times={times}
            series={series}
            maxGap={props.maxGap}
            markers={markers}
            valueLabels={labels}
            timeLabels={timeLabels}
            active={active}
          />
        )}
        {active >= 0 && (
          <ChartTooltip
            time={times[active]!}
            position={x(times[active]!)}
            width={width}
            notes={markers.filter((marker) => Math.abs(x(marker.time) - x(times[active]!)) < 8)}
            rows={series.map(({ key, label, color, values, band }) => ({
              key,
              label,
              color,
              value: values[active] == null ? 'No data' : formatValue(values[active]),
              range:
                band && band.max[active]! > band.min[active]!
                  ? `${formatValue(band.min[active]!)} to ${formatValue(band.max[active]!)}`
                  : null,
            }))}
          />
        )}
      </div>
      <ChartTable
        caption={`${title}, ${formatDateTime(from)} to ${formatDateTime(to)}`}
        times={times}
        series={series}
        formatValue={formatValue}
      />
    </div>
  );
}
