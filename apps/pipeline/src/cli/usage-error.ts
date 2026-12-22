/** The command line was wrong. Printed without a stack trace. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}
