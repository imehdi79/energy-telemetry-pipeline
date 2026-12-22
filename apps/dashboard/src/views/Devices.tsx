import { DEVICE_TYPES } from '@etp/contracts';
import type { DeviceDto } from '@etp/contracts';
import { useMemo, useState } from 'react';
import { DeviceTable } from '../components/DeviceTable';
import { SearchField, Segmented, SelectField } from '../components/Fields';
import { Empty, LoadError, Loading } from '../components/StateMessage';
import { filterDevices } from '../lib/device-filter';
import { DEVICE_TYPE_LABELS, formatSite } from '../lib/format';
import { setParams } from '../lib/router';
import { useDevices } from '../state/queries';

const PAGE = 100;

const STATUS_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'online', label: 'Online' },
  { value: 'offline', label: 'Offline' },
];

export function Devices({ params }: { params: URLSearchParams }) {
  const { devices, isPending, error, refetch } = useDevices();
  const [limit, setLimit] = useState(PAGE);
  const site = params.get('site') ?? '';
  const type = params.get('type') ?? '';
  const status = params.get('status') ?? '';
  const search = params.get('q') ?? '';
  const matching = useMemo(
    () => filterDevices(devices, { site, type, status, search }),
    [devices, site, type, status, search],
  );
  const filtered = Boolean(site || type || status || search);

  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Devices</h1>
        <div className="filters">
          <SearchField
            label="Device id"
            value={search}
            placeholder="For example meter"
            onChange={(value) => setParams({ q: value })}
          />
          <SelectField
            label="Site"
            all="All sites"
            options={siteOptions(devices)}
            value={site}
            onChange={(value) => setParams({ site: value })}
          />
          <SelectField
            label="Type"
            all="All types"
            options={DEVICE_TYPES.map((value) => ({ value, label: DEVICE_TYPE_LABELS[value] }))}
            value={type}
            onChange={(value) => setParams({ type: value })}
          />
          <Segmented
            label="Status"
            options={STATUS_OPTIONS}
            value={status || 'all'}
            onChange={(value) => setParams({ status: value === 'all' ? null : value })}
          />
        </div>
      </div>

      {isPending && <Loading what="devices" />}
      {error && devices.length === 0 && <LoadError what="the devices" error={error} onRetry={refetch} />}
      {!isPending && !error && devices.length === 0 && (
        <Empty>No device has reported yet. Devices appear here with their first message.</Empty>
      )}
      {devices.length > 0 && (
        <p className="count" role="status">
          {matching.length === devices.length
            ? `${devices.length} devices`
            : `${matching.length} of ${devices.length} devices`}
          {filtered && (
            <button
              type="button"
              className="link-button"
              onClick={() => setParams({ site: null, type: null, status: null, q: null })}
            >
              Clear filters
            </button>
          )}
        </p>
      )}
      {devices.length > 0 && matching.length === 0 && <Empty>No device matches these filters.</Empty>}
      {matching.length > 0 && <DeviceTable devices={matching.slice(0, limit)} />}
      {matching.length > limit && (
        <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>
          Show {Math.min(PAGE, matching.length - limit)} more devices
        </button>
      )}
    </>
  );
}

function siteOptions(devices: DeviceDto[]) {
  return [...new Set(devices.map((device) => device.siteId))]
    .sort()
    .map((value) => ({ value, label: formatSite(value) }));
}
