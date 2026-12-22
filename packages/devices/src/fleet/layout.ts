import type { DeviceType, Eep } from '@etp/contracts';
import { seedFrom } from '../prng.js';
import { enoceanDeviceId } from '../enocean/telegram.js';

export type Role =
  'meter' | 'inverter' | 'heatPump' | 'charger' | 'outdoor' | 'room' | 'window' | 'tenantMeter' | 'cellar';

type Connection =
  { kind: 'json'; type: DeviceType; label: string } | { kind: 'enocean'; type: DeviceType; eep: Eep };

export const ROLES: Record<Role, Connection> = {
  meter: { kind: 'json', type: 'smart_meter', label: 'meter' },
  inverter: { kind: 'json', type: 'solar_inverter', label: 'pv' },
  heatPump: { kind: 'json', type: 'heat_pump', label: 'hp' },
  charger: { kind: 'json', type: 'ev_charger', label: 'ev' },
  outdoor: { kind: 'json', type: 'environment_sensor', label: 'outdoor' },
  room: { kind: 'enocean', type: 'environment_sensor', eep: 'A5-04-01' },
  window: { kind: 'enocean', type: 'environment_sensor', eep: 'D5-00-01' },
  tenantMeter: { kind: 'enocean', type: 'smart_meter', eep: 'A5-12-01' },
  cellar: { kind: 'enocean', type: 'environment_sensor', eep: 'A5-02-05' },
};

/** Filled from the start, so every site has a meter and small sites leave out the extras. */
const FIRST: readonly Role[] = [
  'meter',
  'inverter',
  'heatPump',
  'charger',
  'outdoor',
  'room',
  'window',
  'tenantMeter',
  'cellar',
  'room',
  'window',
];
const FURTHER: readonly Role[] = ['room', 'window'];

export const DEFAULT_DEVICES_PER_SITE = FIRST.length;

export function rolesFor(devicesPerSite: number): Role[] {
  return Array.from(
    { length: devicesPerSite },
    (_, index) => FIRST[index] ?? FURTHER[(index - FIRST.length) % FURTHER.length]!,
  );
}

export type DeviceInfo = { siteId: string; deviceId: string; type: DeviceType; role: Role } & (
  { kind: 'json' } | { kind: 'enocean'; eep: Eep; senderId: string; gatewayId: string }
);

/** Module addresses given out by EnOcean start at 0x01800000. */
function senderIdFor(name: string, taken: Set<string>): string {
  let address = 0x0180_0000 + (seedFrom(name) % 0x0060_0000);
  let senderId = address.toString(16).padStart(8, '0');
  while (taken.has(senderId)) senderId = (++address).toString(16).padStart(8, '0');
  taken.add(senderId);
  return senderId;
}

/** Ids do not depend on the fleet seed: another seed is other weather, not other hardware. */
export function layoutDevices(siteIds: readonly string[], devicesPerSite: number): DeviceInfo[] {
  const taken = new Set<string>();
  return siteIds.flatMap((siteId) => {
    const counts = new Map<Role, number>();
    return rolesFor(devicesPerSite).map((role): DeviceInfo => {
      const number = (counts.get(role) ?? 0) + 1;
      counts.set(role, number);
      const connection = ROLES[role];
      const common = { siteId, role, type: connection.type };
      if (connection.kind === 'json') {
        return { ...common, kind: 'json', deviceId: `${siteId}-${connection.label}-${number}` };
      }
      const senderId = senderIdFor(`${siteId}/${role}/${number}`, taken);
      return {
        ...common,
        kind: 'enocean',
        eep: connection.eep,
        senderId,
        deviceId: enoceanDeviceId(senderId),
        gatewayId: `${siteId}-gw-1`,
      };
    });
  });
}
