import type { ReactNode } from 'react';

export function Loading({ what, height }: { what: string; height?: number }) {
  return (
    <p className="state-message" role="status" style={{ minHeight: height }}>
      Loading {what}…
    </p>
  );
}

export function Empty({ children, height }: { children: ReactNode; height?: number }) {
  return (
    <p className="state-message" style={{ minHeight: height }}>
      {children}
    </p>
  );
}

interface LoadErrorProps {
  what: string;
  error: Error;
  onRetry: () => unknown;
}

export function LoadError({ what, error, onRetry }: LoadErrorProps) {
  return (
    <div className="state-message state-error" role="alert">
      <p>
        <strong>Could not load {what}.</strong> {error.message}
      </p>
      <button type="button" className="button" onClick={() => void onRetry()}>
        Try again
      </button>
    </div>
  );
}
