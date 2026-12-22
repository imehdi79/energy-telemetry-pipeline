import { clamp } from '../math.js';

export interface HeatPumpSpec {
  thermalW: number;
  /** Heat the building loses per kelvin of difference to the outside. */
  lossWPerK: number;
}

export interface HeatPumpState {
  running: boolean;
  bufferC: number;
}

export interface HeatPumpOutput {
  electricalW: number;
  thermalW: number;
  flowC: number;
  returnC: number;
}

/** A 300 litre buffer tank stores about this much per kelvin. */
const BUFFER_WH_PER_K = 350;
const HYSTERESIS_K = 3;
const STANDBY_W = 12;
const HOT_WATER_W = 350;
const HEATING_LIMIT_C = 18;
const FLOW_SPREAD_K = 5;

/** Heating curve: the colder it is outside, the warmer the water has to be. */
export function flowSetpoint(outdoorC: number): number {
  return clamp(38 - 0.6 * outdoorC, 30, 52);
}

/** 45 % of the Carnot limit, which is what good air-source units reach. */
export function coefficientOfPerformance(outdoorC: number, flowC: number): number {
  const lift = Math.max(flowC - outdoorC, 12);
  return clamp((0.45 * (flowC + 273.15)) / lift, 1.8, 6.5);
}

export function initialHeatPump(outdoorC: number, phase: number): HeatPumpState {
  return { running: phase > 0.5, bufferC: flowSetpoint(outdoorC) + (2 * phase - 1) * HYSTERESIS_K };
}

export function stepHeatPump(
  { thermalW, lossWPerK }: HeatPumpSpec,
  state: HeatPumpState,
  outdoorC: number,
  hours: number,
): { state: HeatPumpState; output: HeatPumpOutput } {
  const setpoint = flowSetpoint(outdoorC);
  const demandW = HOT_WATER_W + lossWPerK * Math.max(0, HEATING_LIMIT_C - outdoorC);
  // Between the two thresholds the pump keeps doing what it did: that is what makes it cycle.
  const running = state.running
    ? state.bufferC < setpoint + HYSTERESIS_K
    : state.bufferC < setpoint - HYSTERESIS_K;
  const heatW = running ? thermalW : 0;
  const bufferC = clamp(state.bufferC + ((heatW - demandW) * hours) / BUFFER_WH_PER_K, 15, 60);

  const flowC = running ? bufferC + 2 : bufferC;
  return {
    state: { running, bufferC },
    output: {
      electricalW: running ? heatW / coefficientOfPerformance(outdoorC, flowC) : STANDBY_W,
      thermalW: heatW,
      flowC,
      returnC: running ? flowC - FLOW_SPREAD_K : bufferC - 0.5,
    },
  };
}
