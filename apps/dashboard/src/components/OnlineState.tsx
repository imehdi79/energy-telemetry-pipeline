export function OnlineState({ online }: { online: boolean }) {
  return (
    <span className="online-state">
      <svg width="10" height="10" aria-hidden="true">
        <circle className={online ? 'dot-online' : 'dot-offline'} cx="5" cy="5" r="3.75" />
      </svg>
      {online ? 'Online' : 'Offline'}
    </span>
  );
}
