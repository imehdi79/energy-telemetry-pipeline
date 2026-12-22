import type { AnomalyEvent } from '@etp/contracts';

export interface ChartSeries {
  key: string;
  label: string;
  /** A CSS colour, normally one of the --series variables. */
  color: string;
  values: (number | null)[];
  /** Lowest and highest value in each bucket, drawn as a soft band behind the line. */
  band?: { min: number[]; max: number[] };
}

export interface ChartMarker {
  id: string;
  time: number;
  value: number;
  label: string;
  severity: AnomalyEvent['severity'];
}

export interface ChartData {
  times: number[];
  series: ChartSeries[];
}
