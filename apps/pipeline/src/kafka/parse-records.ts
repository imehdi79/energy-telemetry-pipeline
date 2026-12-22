import type { DeadLetter } from '@etp/contracts';
import type { z } from 'zod';
import { describeIssues, errorMessage } from '../common/errors.js';
import { createDeadLetter } from './dead-letter.js';

export interface ParsedRecords<T> {
  accepted: T[];
  rejected: DeadLetter[];
}

/** Splits the raw records of one topic into events and dead letters. */
export function parseRecords<T>(
  schema: z.ZodType<T>,
  topic: string,
  values: readonly (Buffer | null)[],
  now: Date,
): ParsedRecords<T> {
  const accepted: T[] = [];
  const rejected: DeadLetter[] = [];
  for (const value of values) {
    const payload = value ?? Buffer.alloc(0);
    const refuse = (reason: 'invalid_json' | 'schema_violation', detail: string) =>
      rejected.push(createDeadLetter({ reason, detail, source: { system: 'kafka', topic }, payload, now }));
    let body: unknown;
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch (error) {
      refuse('invalid_json', errorMessage(error));
      continue;
    }
    const result = schema.safeParse(body);
    if (result.success) accepted.push(result.data);
    else refuse('schema_violation', describeIssues(result.error));
  }
  return { accepted, rejected };
}
