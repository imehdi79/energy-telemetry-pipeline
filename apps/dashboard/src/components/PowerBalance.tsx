import { formatPower } from '../lib/format';
import { balance } from '../lib/power';
import type { PowerNow } from '../lib/power';
import { BalanceBar, balanceRows } from './Balance';

/** Two bars of the same length, one on the other: what comes in above, where it goes below. */
export function PowerBalance({ power }: { power: PowerNow }) {
  const result = balance(power);
  const scaleW = Math.max(result.supply.totalW, result.use.totalW);
  return (
    <div className="balance">
      {balanceRows(result).map(({ key, label, watts, parts }) => (
        <section key={key} aria-label={label} className="balance-row">
          <div className="balance-figures">
            <h2>
              {label} <strong data-testid={`total-${key}`}>{formatPower(watts)}</strong>
            </h2>
            <dl>
              {parts.map((part) => (
                <div key={part.key} data-idle={part.watts === 0 || undefined}>
                  <dt>
                    <span className="swatch" style={{ background: part.color }} />
                    {part.label}
                  </dt>
                  <dd>{formatPower(part.watts)}</dd>
                </div>
              ))}
            </dl>
          </div>
          <BalanceBar parts={parts} scaleW={scaleW} />
        </section>
      ))}
    </div>
  );
}
