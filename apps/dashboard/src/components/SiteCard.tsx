import { formatPower, formatSite } from '../lib/format';
import { balance } from '../lib/power';
import type { SiteSummary } from '../lib/power';
import { href } from '../lib/router';
import { BalanceBar, balanceRows } from './Balance';

function describeGrid(gridW: number): string {
  if (Math.abs(gridW) < 1) return 'No exchange with the grid';
  return gridW > 0 ? `Drawing ${formatPower(gridW)}` : `Feeding in ${formatPower(-gridW)}`;
}

export function SiteCard({ site, scaleW }: { site: SiteSummary; scaleW: number }) {
  const { siteId, devices, online, power } = site;
  return (
    <li className="site-card">
      <h3>
        <a href={href('/devices', { site: siteId })}>{formatSite(siteId)}</a>
      </h3>
      <p className="site-grid">{describeGrid(power.gridW)}</p>
      <div className="site-bars">
        {balanceRows(balance(power)).map(({ key, parts }) => (
          <BalanceBar key={key} parts={parts} scaleW={scaleW} />
        ))}
      </div>
      <dl>
        <div>
          <dt>Solar</dt>
          <dd>{formatPower(power.solarW)}</dd>
        </div>
        <div>
          <dt>Heat pumps</dt>
          <dd>{formatPower(power.heatPumpW)}</dd>
        </div>
        <div>
          <dt>EV charging</dt>
          <dd>{formatPower(power.evW)}</dd>
        </div>
        <div data-attention={online < devices || undefined}>
          <dt>Online</dt>
          <dd>
            {online} of {devices}
          </dd>
        </div>
      </dl>
    </li>
  );
}
