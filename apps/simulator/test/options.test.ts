import { describe, expect, it } from 'vitest';
import { readBurstOptions, readRunOptions } from '../src/options.js';

describe('options', () => {
  it('takes flags over the environment over defaults', () => {
    const env = { SIMULATOR_INTERVAL_MS: '2000', SIMULATOR_SITES: '3' };
    expect(readRunOptions(['--interval-ms=500'], env)).toMatchObject({ intervalMs: 500, sites: 3, seed: 1 });
  });

  it.each([
    [['--interval-ms=fast'], /--interval-ms has to be a whole number/],
    [['--interval-ms='], /--interval-ms/],
    [['--duplicates=2'], /--duplicates has to be a number, 0 to 1/],
    [['--duplicates=0.6', '--late=0.6'], /more than 1/],
    [['--unknown=1'], /unknown/i],
  ])('refuses %s', (args, message) => {
    expect(() => readRunOptions(args, {})).toThrow(message);
  });

  it('treats an empty variable as unset', () => {
    expect(readRunOptions([], { SIMULATOR_SITES: '' }).sites).toBe(5);
  });

  it('refuses a run id that would not fit into a topic', () => {
    expect(() => readBurstOptions(['--messages=5', '--run-id=a/b'], {})).toThrow(/--run-id/);
    expect(readBurstOptions(['--messages=5', '--run-id=a-b', '--manifest', 'x.json'], {})).toMatchObject({
      messages: 5,
      runId: 'a-b',
      manifest: 'x.json',
    });
  });
});
