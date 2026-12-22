import { round } from '../math.js';
import { chargerAt } from '../models/ev-charger.js';
import type { ChargerOutput, ChargerSpec } from '../models/ev-charger.js';
import { gridFrequency, siteVoltage } from '../models/grid.js';
import { initialHeatPump, stepHeatPump } from '../models/heat-pump.js';
import type { HeatPumpOutput, HeatPumpSpec, HeatPumpState } from '../models/heat-pump.js';
import { householdLoad } from '../models/household.js';
import { cellarTemperature, roomClimate, windowOpen } from '../models/rooms.js';
import { inverterPower, moduleTemperature } from '../models/solar-inverter.js';
import type { InverterSpec } from '../models/solar-inverter.js';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../models/time.js';
import { weatherAt } from '../models/weather.js';
import type { Weather } from '../models/weather.js';
import { between, hash01, seedFrom } from '../prng.js';
import type { Metrics } from '../types.js';
import type { Role } from './layout.js';
import type { Site } from './sites.js';

export interface SiteSpec {
  site: Site;
  seed: number;
  gridSeed: number;
  householdScale: number;
  inverter: InverterSpec | undefined;
  heatPump: HeatPumpSpec | undefined;
  charger: ChargerSpec | undefined;
}

/** Everything that has to be remembered from one moment to the next. The rest follows from the time. */
export interface SiteState {
  timeMs: number;
  heatPump: HeatPumpState;
  importKwh: number;
  exportKwh: number;
  yieldKwh: number;
  tenantKwh: number;
}

export interface SiteSnapshot {
  timeMs: number;
  weather: Weather;
  householdW: number;
  solarW: number;
  heatPump: HeatPumpOutput | undefined;
  charger: ChargerOutput | undefined;
  /** Household + heat pump + charger - solar. */
  gridW: number;
}

const COMMISSIONED_MS = Date.UTC(2025, 0, 1);
/** The heat pump's thermostat needs short steps; longer gaps between ticks are divided. */
const MAX_STEP_MS = MINUTE_MS;
const MAX_STEPS = DAY_MS / MAX_STEP_MS;
/** The flat with its own EnOcean meter uses this part of the household load. */
const TENANT_SHARE = 0.3;

export function createSiteSpec(site: Site, fleetSeed: number, roles: ReadonlySet<Role>): SiteSpec {
  const seed = seedFrom(fleetSeed, site.id);
  const pick = (name: string, min: number, max: number) => between(seedFrom(seed, name), 0, min, max);
  return {
    site,
    seed,
    gridSeed: seedFrom(fleetSeed, 'grid'),
    householdScale: pick('household', 0.8, 1.6),
    inverter: roles.has('inverter') ? { peakW: Math.round(pick('peak', 60, 150)) * 100 } : undefined,
    heatPump: roles.has('heatPump')
      ? { thermalW: Math.round(pick('heat', 70, 95)) * 100, lossWPerK: pick('insulation', 130, 210) }
      : undefined,
    charger: roles.has('charger')
      ? {
          seed: seedFrom(seed, 'charger'),
          maxW: hash01(seedFrom(seed, 'phases'), 0) > 0.3 ? 11_000 : 7_400,
          use: hash01(seedFrom(seed, 'use'), 0) > 0.6 ? 'work' : 'home',
        }
      : undefined,
  };
}

/** Meters start with what a site would have used since it was commissioned. */
export function initialSiteState(spec: SiteSpec, timeMs: number): SiteState {
  const days = Math.max(0, (timeMs - COMMISSIONED_MS) / DAY_MS);
  const peakKw = (spec.inverter?.peakW ?? 0) / 1000;
  return {
    timeMs,
    heatPump: initialHeatPump(
      weatherAt(spec.seed, spec.site, timeMs).outdoorC,
      hash01(seedFrom(spec.seed, 'phase'), 0),
    ),
    importKwh: 28 * spec.householdScale * days,
    exportKwh: 1.8 * peakKw * days,
    yieldKwh: 2.8 * peakKw * days,
    tenantKwh: 4 * spec.householdScale * days,
  };
}

function step(
  spec: SiteSpec,
  state: SiteState,
  timeMs: number,
): { state: SiteState; snapshot: SiteSnapshot } {
  const hours = (timeMs - state.timeMs) / HOUR_MS;
  const weather = weatherAt(spec.seed, spec.site, timeMs);
  const householdW = householdLoad(spec.seed, spec.householdScale, timeMs);
  const solarW = spec.inverter ? inverterPower(spec.inverter, weather) : 0;
  const heatPump = spec.heatPump && stepHeatPump(spec.heatPump, state.heatPump, weather.outdoorC, hours);
  const charger = spec.charger && chargerAt(spec.charger, timeMs);
  const gridW = householdW + (heatPump?.output.electricalW ?? 0) + (charger?.powerW ?? 0) - solarW;
  const kwh = (watts: number) => (Math.max(0, watts) * hours) / 1000;
  return {
    state: {
      timeMs,
      heatPump: heatPump?.state ?? state.heatPump,
      importKwh: state.importKwh + kwh(gridW),
      exportKwh: state.exportKwh + kwh(-gridW),
      yieldKwh: state.yieldKwh + kwh(solarW),
      tenantKwh: state.tenantKwh + kwh(householdW * TENANT_SHARE),
    },
    snapshot: { timeMs, weather, householdW, solarW, heatPump: heatPump?.output, charger, gridW },
  };
}

export function advanceSite(
  spec: SiteSpec,
  state: SiteState,
  timeMs: number,
): { state: SiteState; snapshot: SiteSnapshot } {
  const elapsed = timeMs - state.timeMs;
  const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(elapsed / MAX_STEP_MS)));
  let result = step(spec, state, state.timeMs + elapsed / steps);
  for (let i = 2; i <= steps; i++) result = step(spec, result.state, state.timeMs + (elapsed * i) / steps);
  return result;
}

interface ReadingContext {
  spec: SiteSpec;
  state: SiteState;
  snapshot: SiteSnapshot;
  /** Differs between two devices with the same role. */
  deviceSeed: number;
}

const watts = (value: number) => round(value, 0);
/** Real probes never repeat a value for long; one that does is broken. */
const sensorNoise = (seed: number, timeMs: number, size: number) => size * (2 * hash01(seed, timeMs) - 1);

/** What each device reports, rounded to what such a device can resolve. */
export const READINGS: Record<Role, (context: ReadingContext) => Metrics> = {
  meter: ({ spec, state, snapshot }) => ({
    active_power_w: watts(snapshot.gridW),
    energy_import_kwh: round(state.importKwh, 3),
    energy_export_kwh: round(state.exportKwh, 3),
    voltage_v: round(siteVoltage(spec.seed, snapshot.timeMs, snapshot.gridW), 1),
    frequency_hz: round(gridFrequency(spec.gridSeed, snapshot.timeMs), 3),
  }),
  inverter: ({ state, snapshot, deviceSeed }) => ({
    pv_power_w: watts(snapshot.solarW),
    energy_yield_kwh: round(state.yieldKwh, 3),
    module_temperature_c: round(
      moduleTemperature(snapshot.weather) + sensorNoise(deviceSeed, snapshot.timeMs, 0.3),
      1,
    ),
  }),
  heatPump: ({ snapshot: { heatPump } }) =>
    heatPump
      ? {
          electrical_power_w: watts(heatPump.electricalW),
          thermal_power_w: watts(heatPump.thermalW),
          flow_temperature_c: round(heatPump.flowC, 1),
          return_temperature_c: round(heatPump.returnC, 1),
        }
      : {},
  charger: ({ snapshot: { charger } }) =>
    charger
      ? {
          charging_power_w: watts(charger.powerW),
          session_energy_kwh: round(charger.sessionKwh, 3),
          vehicle_connected: charger.connected ? 1 : 0,
        }
      : {},
  outdoor: ({ snapshot, deviceSeed }) => ({
    temperature_c: round(snapshot.weather.outdoorC + sensorNoise(deviceSeed, snapshot.timeMs, 0.1), 2),
  }),
  room: ({ snapshot, deviceSeed }) => {
    const { temperatureC, humidityPct } = roomClimate(deviceSeed, snapshot.timeMs);
    return { temperature_c: temperatureC, humidity_pct: humidityPct };
  },
  window: ({ snapshot, deviceSeed }) => ({ contact_open: windowOpen(deviceSeed, snapshot.timeMs) ? 1 : 0 }),
  // Counter and current power travel in separate telegrams, so each reading is one or the other.
  tenantMeter: ({ state, snapshot, deviceSeed }) =>
    hash01(deviceSeed, snapshot.timeMs) < 0.5
      ? { sub_meter_power_w: snapshot.householdW * TENANT_SHARE }
      : { sub_meter_energy_kwh: state.tenantKwh },
  cellar: ({ snapshot, deviceSeed }) => ({ temperature_c: cellarTemperature(deviceSeed, snapshot.timeMs) }),
};
