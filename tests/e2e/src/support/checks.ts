/** Collects all results instead of stopping at the first failure: after a long run every fact counts. */
export class Checks {
  private failed = 0;

  constructor(private readonly title: string) {
    console.log(`\n${title}`);
  }

  that(name: string, passed: boolean, detail: string): void {
    if (!passed) this.failed++;
    console.log(`  ${passed ? 'ok  ' : 'FAIL'}  ${name}: ${detail}`);
  }

  equal(name: string, actual: unknown, expected: unknown): void {
    const [got, wanted] = [stable(actual), stable(expected)];
    this.that(name, got === wanted, got === wanted ? got : `got ${got}, expected ${wanted}`);
  }

  note(text: string): void {
    console.log(`        ${text}`);
  }

  /** Prints the verdict and sets the exit code. */
  finish(): boolean {
    console.log(this.failed === 0 ? `  passed: ${this.title}` : `  ${this.failed} failed: ${this.title}`);
    if (this.failed > 0) process.exitCode = 1;
    return this.failed === 0;
  }
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value);
  return JSON.stringify(
    Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  );
}
