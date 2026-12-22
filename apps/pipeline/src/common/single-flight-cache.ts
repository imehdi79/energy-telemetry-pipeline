/** Keeps a value for `ttlMs` and lets concurrent callers share one load. Failures are not kept. */
export class SingleFlightCache<T> {
  private value: { loadedAt: number; data: T } | undefined;
  private pending: Promise<T> | undefined;

  constructor(
    private readonly ttlMs: number,
    private readonly load: () => Promise<T>,
    private readonly now: () => number = Date.now,
  ) {}

  async get(): Promise<T> {
    if (this.value && this.now() - this.value.loadedAt < this.ttlMs) return this.value.data;
    this.pending ??= this.load()
      .then((data) => {
        this.value = { loadedAt: this.now(), data };
        return data;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
}
