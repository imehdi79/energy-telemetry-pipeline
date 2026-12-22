import { useEffect, useRef } from 'react';
import { DemoBanner } from './components/DemoBanner';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { useLocation } from './lib/router';
import type { Location, Route } from './lib/router';
import { useDataSource } from './state/queries';
import { Anomalies } from './views/Anomalies';
import { DeviceDetail } from './views/DeviceDetail';
import { Devices } from './views/Devices';
import { NotFound } from './views/NotFound';
import { Overview } from './views/Overview';
import { Pipeline } from './views/Pipeline';

function titleOf(route: Route): string {
  switch (route.view) {
    case 'overview':
      return 'Overview';
    case 'devices':
      return 'Devices';
    case 'device':
      return route.deviceId;
    case 'anomalies':
      return 'Anomalies';
    case 'pipeline':
      return 'Pipeline';
    case 'not-found':
      return 'Page not found';
  }
}

function View({ route, params }: Location) {
  switch (route.view) {
    case 'overview':
      return <Overview params={params} />;
    case 'devices':
      return <Devices params={params} />;
    case 'device':
      return <DeviceDetail key={route.deviceId} deviceId={route.deviceId} params={params} />;
    case 'anomalies':
      return <Anomalies params={params} />;
    case 'pipeline':
      return <Pipeline />;
    case 'not-found':
      return <NotFound />;
  }
}

export function App() {
  const { route, params } = useLocation();
  const isDemo = useDataSource().kind === 'demo';
  const main = useRef<HTMLElement>(null);
  const title = titleOf(route);
  const previousTitle = useRef(title);

  // A new page starts at its top with the heading focused, as it would after a full page load.
  useEffect(() => {
    document.title = `${title}, energy telemetry`;
    if (previousTitle.current === title) return;
    previousTitle.current = title;
    window.scrollTo(0, 0);
    main.current?.querySelector('h1')?.focus({ preventScroll: true });
  }, [title]);

  return (
    <>
      <button type="button" className="skip-link" onClick={() => main.current?.querySelector('h1')?.focus()}>
        Skip to content
      </button>
      {isDemo && <DemoBanner />}
      <Header view={route.view} />
      <main ref={main}>
        <View route={route} params={params} />
      </main>
      <Footer />
    </>
  );
}
