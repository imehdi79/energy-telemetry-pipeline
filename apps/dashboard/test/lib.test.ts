import type { DeviceDto, FleetPowerDto, SeriesDto } from '@etp/contracts';
import { describe, expect, it } from 'vitest';
import { fleetChart, metricChart } from '../src/lib/chart-data';
import { filterDevices } from '../src/lib/device-filter';
import { balance, hasCurrentPower, summariseSites, sumPower } from '../src/lib/power';
import { deviceHref, href, parseHash } from '../src/lib/router';

const ts = '2026-01-05T10:00:00.000Z';

function device(deviceId: string, siteId: string, changes: Partial<DeviceDto> = {}): DeviceDto {
  return {
    deviceId,
    siteId,
    type: 'smart_meter',
    source: 'json',
    firstSeen: ts,
    lastSeen: ts,
    online: true,
    latest: {},
    ...changes,
  };
}

const meter = (site: string, value: number, online = true) =>
  device(`${site}-meter`, site, { online, latest: { active_power_w: { value, ts } } });

describe('power', () => {
  it('leaves offline devices out of the sum', () => {
    expect(sumPower([meter('a', 500), meter('b', 900, false)]).gridW).toBe(500);
  });

  it('does not add a sub-meter, whose power the smart meter already includes', () => {
    const tenant = device('tenant', 'a', {
      type: 'sub_meter',
      latest: { sub_meter_power_w: { value: 300, ts } },
    });
    expect(sumPower([meter('a', 500), tenant])).toEqual({ gridW: 500, solarW: 0, heatPumpW: 0, evW: 0 });
    expect(hasCurrentPower(tenant)).toBe(false);
    expect([meter('a', 500), meter('a', 500, false)].map(hasCurrentPower)).toEqual([true, false]);
  });

  it('balances supply and use while importing', () => {
    const { supply, use } = balance({ gridW: 3000, solarW: 1000, heatPumpW: 1500, evW: 0 });
    expect(supply).toEqual({ solarW: 1000, fromGridW: 3000, totalW: 4000 });
    expect(use).toEqual({ heatPumpW: 1500, evW: 0, toGridW: 0, otherW: 2500, totalW: 4000 });
  });

  it('counts feeding in as use', () => {
    const { supply, use } = balance({ gridW: -2000, solarW: 5000, heatPumpW: 0, evW: 1000 });
    expect(supply.totalW).toBe(5000);
    expect(use).toMatchObject({ toGridW: 2000, otherW: 2000, totalW: 5000 });
  });

  it('never shows a negative remainder', () => {
    expect(balance({ gridW: 100, solarW: 0, heatPumpW: 400, evW: 0 }).use.otherW).toBe(0);
  });

  it('summarises sites in alphabetical order', () => {
    const sites = summariseSites([meter('b', 1), meter('a', 2, false), meter('b', 3)]);
    expect(sites.map(({ siteId, devices, online }) => [siteId, devices, online])).toEqual([
      ['a', 1, 0],
      ['b', 2, 2],
    ]);
  });
});

describe('router', () => {
  it('reads views, ids and filters', () => {
    expect(parseHash('').route).toEqual({ view: 'overview' });
    expect(parseHash('#/devices/eo-01?at=x').route).toEqual({ view: 'device', deviceId: 'eo-01' });
    expect(parseHash('#/anomalies?kind=spike').params.get('kind')).toBe('spike');
    expect(parseHash('#/pipeline/extra').route).toEqual({ view: 'not-found' });
    expect(parseHash('#/devices/%E0%A4%A').route).toEqual({ view: 'device', deviceId: '%E0%A4%A' });
  });

  it('builds links that it can read again', () => {
    const link = deviceHref('a/b', { at: ts, range: null });
    expect(parseHash(link)).toMatchObject({ route: { view: 'device', deviceId: 'a/b' } });
    expect(parseHash(link).params.get('at')).toBe(ts);
    expect(href('/devices', { site: '' })).toBe('#/devices');
  });
});

it('filters devices and puts the meter of a site first', () => {
  const devices = [
    device('b-pv', 'b', { type: 'solar_inverter' }),
    device('b-meter', 'b'),
    device('a-meter', 'a', { online: false }),
  ];
  const all = { site: '', type: '', status: '', search: '' };
  const ids = (filter: Partial<typeof all>) =>
    filterDevices(devices, { ...all, ...filter }).map((entry) => entry.deviceId);
  expect(ids({})).toEqual(['a-meter', 'b-meter', 'b-pv']);
  expect(ids({ status: 'online', search: ' METER ' })).toEqual(['b-meter']);
  expect(ids({ type: 'solar_inverter', site: 'a' })).toEqual([]);
});

describe('chart data', () => {
  it('replaces the unfinished minute of the fleet by the live total', () => {
    const power = { gridW: 1, solarW: 2, heatPumpW: 3, evW: 4 };
    const dto: FleetPowerDto = {
      resolution: '1m',
      points: [
        { ts: new Date(0).toISOString(), ...power },
        { ts: new Date(60_000).toISOString(), ...power },
      ],
    };
    const chart = fleetChart(dto, { ...power, gridW: 9 }, 90_000);
    expect(chart.times).toEqual([30_000, 90_000]);
    expect(chart.series[0]!.values).toEqual([1, 9]);
  });

  it('ends a metric at its newest reading and stays in time order', () => {
    const dto: SeriesDto = {
      deviceId: 'a',
      metric: 'voltage_v',
      unit: 'V',
      resolution: '1m',
      points: [0, 60_000].map((time) => ({
        ts: new Date(time).toISOString(),
        avg: 230,
        min: 229,
        max: 231,
        count: 6,
      })),
    };
    const chart = metricChart(dto, { value: 235, ts: new Date(70_000).toISOString() }, 'Voltage');
    expect(chart.times).toEqual([30_000, 70_000]);
    expect(chart.series[0]!.values).toEqual([230, 235]);
  });
});
