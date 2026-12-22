export const REPOSITORY_URL = 'https://github.com/imehdi79/energy-telemetry-pipeline';

export function DemoBanner() {
  return (
    <aside className="demo-banner" aria-label="About this demo">
      <p>
        Demo: the data is generated in your browser by the project&apos;s device models. No backend is
        running. <a href={REPOSITORY_URL}>View the source code</a>
      </p>
    </aside>
  );
}
