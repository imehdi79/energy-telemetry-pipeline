import '@fontsource-variable/archivo/wdth.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/chart.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { createDataSource } from './data/create-source';
import { connectStream } from './state/connect';
import { DataSourceProvider, shouldRetry } from './state/queries';

const source = await createDataSource();
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetry, staleTime: 10_000, networkMode: 'always' } },
});
connectStream(source, () => void queryClient.invalidateQueries());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider value={source}>
        <App />
      </DataSourceProvider>
    </QueryClientProvider>
  </StrictMode>,
);
