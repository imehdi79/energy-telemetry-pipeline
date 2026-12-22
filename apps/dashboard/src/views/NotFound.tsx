import { href } from '../lib/router';

export function NotFound() {
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1}>Page not found</h1>
      </div>
      <p className="intro">
        This address does not belong to any page. Go to the <a href={href('/')}>overview</a> or the{' '}
        <a href={href('/devices')}>list of devices</a>.
      </p>
    </>
  );
}
