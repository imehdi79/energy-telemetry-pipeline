import type { z } from 'zod';

const MAX_DETAIL_LENGTH = 1_000;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One line for logs and dead letters: `metrics.voltage_v: 2000 is outside 0..1000; seq: ...`. */
export function describeIssues(error: z.ZodError): string {
  const text = error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ');
  return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH)}...` : text;
}
