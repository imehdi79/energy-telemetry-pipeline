# Dashboard

React and Vite. Shows the fleet, its devices, the anomalies and the health of the pipeline.

| Command                                            | What it does                                                |
| -------------------------------------------------- | ----------------------------------------------------------- |
| `pnpm dev`                                         | Development server; `/api` is passed on to `localhost:4000` |
| `pnpm dev:demo`                                    | The same without a backend                                  |
| `pnpm build`                                       | Production build in `dist`                                  |
| `pnpm build:demo`                                  | Demo build in `dist-demo/dist`                              |
| `pnpm test`                                        | Unit tests                                                  |
| `pnpm test:e2e`                                    | Browser tests against the demo build                        |
| `E2E_BASE_URL=http://localhost:8080 pnpm test:e2e` | Browser tests against a running stack                       |

Build settings: `VITE_BASE` is the path the files are served under (default `/`), and `VITE_DEMO=1` builds the
demo. `PLAYWRIGHT_CHROMIUM_PATH` makes the browser tests use an installed Chromium.

## Demo

`DataSource` has two implementations. `ApiDataSource` talks to the API. `DemoDataSource` runs the device models
of `@etp/devices` in the browser, sends their messages through the same checks as `ingest` (including real
EnOcean telegrams), and keeps a week of generated history in memory. Kafka lag and latency cannot exist in a
browser; they are invented and labelled as simulated.
