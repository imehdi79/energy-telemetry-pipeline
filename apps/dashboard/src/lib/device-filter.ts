import { DEVICE_TYPES } from '@etp/contracts';
import type { DeviceDto } from '@etp/contracts';

export interface DeviceFilter {
  site: string;
  type: string;
  status: string;
  search: string;
}

/** Sorted by site, then in the order of the types, so that the meter of a site comes first. */
export function filterDevices(
  devices: DeviceDto[],
  { site, type, status, search }: DeviceFilter,
): DeviceDto[] {
  const text = search.trim().toLowerCase();
  return devices
    .filter(
      (device) =>
        (!site || device.siteId === site) &&
        (!type || device.type === type) &&
        (!status || device.online === (status === 'online')) &&
        (!text || device.deviceId.toLowerCase().includes(text)),
    )
    .sort(
      (a, b) =>
        a.siteId.localeCompare(b.siteId) ||
        DEVICE_TYPES.indexOf(a.type) - DEVICE_TYPES.indexOf(b.type) ||
        a.deviceId.localeCompare(b.deviceId),
    );
}
