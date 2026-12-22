import type { DataSource } from './source';

/** Decided at build time: the bundler removes the other branch, so neither build carries both. */
export async function createDataSource(): Promise<DataSource> {
  if (import.meta.env.VITE_DEMO === '1') {
    const { DemoDataSource } = await import('./demo/demo-source');
    return new DemoDataSource();
  }
  const { ApiDataSource } = await import('./api-source');
  return new ApiDataSource();
}
