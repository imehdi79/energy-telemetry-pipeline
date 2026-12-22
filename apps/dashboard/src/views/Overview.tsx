import { useMemo } from 'react';
import { ChartLegend } from '../chart/ChartLegend';
import { TimeSeriesChart } from '../chart/TimeSeriesChart';
import { AnomalyList } from '../components/AnomalyList';
import { Segmented, SelectField } from '../components/Fields';
import { PowerBalance } from '../components/PowerBalance';
import { SiteCard } from '../components/SiteCard';
import { Empty, LoadError, Loading } from '../components/StateMessage';
import { FLEET_SERIES, fleetChart, maxGapFor } from '../lib/chart-data';
import { formatPower, formatSite } from '../lib/format';
import { balance, hasCurrentPower, summariseSites, sumPower } from '../lib/power';
import type { PowerNow } from '../lib/power';
import { parseRange, rangeOptions, RANGES } from '../lib/ranges';
import type { RangeKey } from '../lib/ranges';
import { href, setParams } from '../lib/router';
import { useNow } from '../lib/use-now';
import { useAnomalies, useDevices, useFleetPower } from '../state/queries';

const RANGE_KEYS = ['1h', '6h', '24h'] as const;
const RECENT = 6;

export function Overview({ params }: { params: URLSearchParams }) {
  const range = parseRange(params.get('range'), RANGE_KEYS, '24h');
  const siteId = params.get('site') ?? '';
  const { devices, isPending, error, refetch } = useDevices();
  const sites = useMemo(() => summariseSites(devices), [devices]);
  const shown = useMemo(
    () => (siteId ? devices.filter((device) => device.siteId === siteId) : devices),
    [devices, siteId],
  );
  const power = useMemo(() => sumPower(shown), [shown]);
  const anyPower = shown.some(hasCurrentPower);

  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Power right now</h1>
        <div className="filters">
          <Segmented
            label="Range"
            options={rangeOptions(RANGE_KEYS)}
            value={range}
            onChange={(value) => setParams({ range: value })}
          />
          <SelectField
            label="Site"
            all="All sites"
            options={sites.map((site) => ({ value: site.siteId, label: formatSite(site.siteId) }))}
            value={siteId}
            onChange={(value) => setParams({ site: value })}
          />
        </div>
      </div>

      {isPending && <Loading what="devices" height={240} />}
      {error && devices.length === 0 && <LoadError what="the devices" error={error} onRetry={refetch} />}
      {!isPending && !error && shown.length === 0 && (
        <Empty>
          {siteId
            ? `No device has reported from "${siteId}" yet.`
            : 'No device has reported yet. Values appear here as soon as the first message is stored.'}
        </Empty>
      )}
      {shown.length > 0 && !anyPower && (
        <Empty>
          No meter, inverter, heat pump or charger is online, so there is no current power to show.
        </Empty>
      )}
      {anyPower && <PowerBalance power={power} />}

      <FleetChart range={range} siteId={siteId} live={anyPower ? power : null} />

      <div className="overview-columns">
        <section aria-labelledby="sites-heading">
          <h2 id="sites-heading">Sites</h2>
          {sites.length > 0 ? (
            <ul className="site-cards">
              {sites
                .filter((site) => !siteId || site.siteId === siteId)
                .map((site) => (
                  <SiteCard key={site.siteId} site={site} scaleW={largestTotal(sites.map((s) => s.power))} />
                ))}
            </ul>
          ) : (
            <Empty>Sites are listed once their devices report.</Empty>
          )}
        </section>
        <RecentAnomalies siteId={siteId} />
      </div>
    </>
  );
}

/** All sites share one scale, so a longer bar means more power. */
function largestTotal(powers: PowerNow[]): number {
  return Math.max(1, ...powers.map(balance).flatMap(({ supply, use }) => [supply.totalW, use.totalW]));
}

function FleetChart({ range, siteId, live }: { range: RangeKey; siteId: string; live: PowerNow | null }) {
  const now = useNow(5000);
  const { spanMs, name } = RANGES[range];
  const query = useFleetPower({ spanMs, end: null }, siteId || undefined);
  const { data, isPlaceholderData } = query;
  const chart = useMemo(() => data && fleetChart(data, live, now), [data, live, now]);

  return (
    <section className="panel" aria-labelledby="fleet-heading">
      <div className="panel-head">
        <h2 id="fleet-heading">Power, {name}</h2>
        <ChartLegend items={FLEET_SERIES.map(({ field, label, color }) => ({ key: field, label, color }))} />
      </div>
      {query.isPending && <Loading what="the power history" height={280} />}
      {query.error && !data && (
        <LoadError what="the power history" error={query.error} onRetry={query.refetch} />
      )}
      {data && data.points.length === 0 && (
        <Empty height={280}>There are no power readings in this period.</Empty>
      )}
      {chart && data && data.points.length > 0 && (
        <div data-refreshing={isPlaceholderData || undefined}>
          <TimeSeriesChart
            {...chart}
            title={`Power, ${name}`}
            from={now - spanMs}
            to={now}
            maxGap={maxGapFor(data.resolution)}
            unit="W"
            formatValue={formatPower}
            height={280}
            includeZero
            minSpan={500}
          />
          <p className="note">Grid power below zero means the sites feed more in than they draw.</p>
        </div>
      )}
    </section>
  );
}

function RecentAnomalies({ siteId }: { siteId: string }) {
  const { anomalies, isPending, error, refetch } = useAnomalies();
  const recent = anomalies.filter((anomaly) => !siteId || anomaly.siteId === siteId).slice(0, RECENT);
  return (
    <section aria-labelledby="recent-heading">
      <div className="panel-head">
        <h2 id="recent-heading">Recent anomalies</h2>
        <a href={href('/anomalies')}>All anomalies</a>
      </div>
      {isPending && <Loading what="anomalies" />}
      {error && anomalies.length === 0 && <LoadError what="the anomalies" error={error} onRetry={refetch} />}
      {!isPending && !error && recent.length === 0 && <Empty>No anomalies have been found.</Empty>}
      {recent.length > 0 && <AnomalyList anomalies={recent} />}
    </section>
  );
}
