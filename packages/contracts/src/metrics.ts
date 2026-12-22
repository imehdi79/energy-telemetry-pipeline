export const DEVICE_TYPES = [
  /** The meter at the grid connection. There is one per site. */
  'smart_meter',
  /** A meter behind it, for example of a tenant. Its power is already part of the smart meter's. */
  'sub_meter',
  'solar_inverter',
  'heat_pump',
  'ev_charger',
  'environment_sensor',
] as const;

export type DeviceType = (typeof DEVICE_TYPES)[number];

export interface MetricDefinition {
  unit: string;
  label: string;
  /** Values outside [min, max] are physically impossible for these devices and go to the dead-letter topic. */
  min: number;
  max: number;
  /** Counters only ever grow; the detector does not look for spikes in them. */
  kind: 'gauge' | 'counter' | 'state';
}

export const METRICS = {
  /** Power at the grid connection. Negative means the site feeds in. */
  active_power_w: { unit: 'W', label: 'Grid power', min: -100_000, max: 100_000, kind: 'gauge' },
  energy_import_kwh: { unit: 'kWh', label: 'Energy imported', min: 0, max: 1e9, kind: 'counter' },
  energy_export_kwh: { unit: 'kWh', label: 'Energy exported', min: 0, max: 1e9, kind: 'counter' },
  sub_meter_power_w: { unit: 'W', label: 'Sub-meter power', min: 0, max: 100_000, kind: 'gauge' },
  sub_meter_energy_kwh: { unit: 'kWh', label: 'Sub-meter energy', min: 0, max: 1e9, kind: 'counter' },
  voltage_v: { unit: 'V', label: 'Voltage', min: 0, max: 1_000, kind: 'gauge' },
  frequency_hz: { unit: 'Hz', label: 'Grid frequency', min: 40, max: 60, kind: 'gauge' },
  pv_power_w: { unit: 'W', label: 'Solar power', min: 0, max: 100_000, kind: 'gauge' },
  energy_yield_kwh: { unit: 'kWh', label: 'Solar yield', min: 0, max: 1e9, kind: 'counter' },
  module_temperature_c: { unit: '°C', label: 'Module temperature', min: -40, max: 120, kind: 'gauge' },
  electrical_power_w: { unit: 'W', label: 'Electrical power', min: 0, max: 50_000, kind: 'gauge' },
  thermal_power_w: { unit: 'W', label: 'Thermal power', min: 0, max: 100_000, kind: 'gauge' },
  flow_temperature_c: { unit: '°C', label: 'Flow temperature', min: -20, max: 100, kind: 'gauge' },
  return_temperature_c: { unit: '°C', label: 'Return temperature', min: -20, max: 100, kind: 'gauge' },
  charging_power_w: { unit: 'W', label: 'Charging power', min: 0, max: 400_000, kind: 'gauge' },
  session_energy_kwh: { unit: 'kWh', label: 'Session energy', min: 0, max: 1_000, kind: 'gauge' },
  vehicle_connected: { unit: '', label: 'Vehicle connected', min: 0, max: 1, kind: 'state' },
  temperature_c: { unit: '°C', label: 'Temperature', min: -40, max: 85, kind: 'gauge' },
  humidity_pct: { unit: '%', label: 'Humidity', min: 0, max: 100, kind: 'gauge' },
  contact_open: { unit: '', label: 'Contact open', min: 0, max: 1, kind: 'state' },
} as const satisfies Record<string, MetricDefinition>;

export type Metric = keyof typeof METRICS;

export const METRIC_NAMES = Object.keys(METRICS) as Metric[];

export function isMetric(name: string): name is Metric {
  return Object.hasOwn(METRICS, name);
}

/** The metrics each device type may report. Anything else is a contract violation. */
export const DEVICE_METRICS: Record<DeviceType, readonly Metric[]> = {
  smart_meter: ['active_power_w', 'energy_import_kwh', 'energy_export_kwh', 'voltage_v', 'frequency_hz'],
  sub_meter: ['sub_meter_power_w', 'sub_meter_energy_kwh'],
  solar_inverter: ['pv_power_w', 'energy_yield_kwh', 'module_temperature_c'],
  heat_pump: ['electrical_power_w', 'thermal_power_w', 'flow_temperature_c', 'return_temperature_c'],
  ev_charger: ['charging_power_w', 'session_energy_kwh', 'vehicle_connected'],
  environment_sensor: ['temperature_c', 'humidity_pct', 'contact_open'],
};
