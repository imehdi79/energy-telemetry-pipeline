import { formatAgo } from '../lib/format';
import { useNow } from '../lib/use-now';
import { connectionOf, useLiveStore } from '../state/live-store';
import type { Connection, LiveState } from '../state/live-store';

export function describeConnection(
  connection: Connection,
  { stream, lastEventAt }: Pick<LiveState, 'stream' | 'lastEventAt'>,
  now: number,
): string {
  switch (connection) {
    case 'connecting':
      return 'Connecting';
    case 'live':
      return 'Live';
    case 'stale':
      return `No new data, last update ${formatAgo(lastEventAt!, now)}`;
    case 'retrying': {
      const seconds = stream.state === 'retrying' ? Math.ceil((stream.retryAt - now) / 1000) : 0;
      return seconds > 0 ? `Connection lost, retrying in ${seconds} s` : 'Connection lost, retrying';
    }
  }
}

const ANNOUNCEMENTS: Record<Connection, string> = {
  connecting: 'Connecting to live data',
  live: 'Live data connected',
  stale: 'No new data is arriving',
  retrying: 'Live data connection lost, retrying',
};

export function ConnectionState() {
  const stream = useLiveStore((state) => state.stream);
  const lastEventAt = useLiveStore((state) => state.lastEventAt);
  const now = useNow(1000);
  const connection = connectionOf({ stream, lastEventAt }, now);
  return (
    <p className="connection" data-connection={connection}>
      <span className="connection-mark" aria-hidden="true" />
      <span aria-hidden="true">{describeConnection(connection, { stream, lastEventAt }, now)}</span>
      {/* Announced only when the state changes, not on every second of the countdown. */}
      <span className="visually-hidden" role="status">
        {ANNOUNCEMENTS[connection]}
      </span>
    </p>
  );
}
