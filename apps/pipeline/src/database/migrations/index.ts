import { initialSchema } from './0001-initial-schema.js';
import { continuousAggregates } from './0002-continuous-aggregates.js';
import { retentionPolicies } from './0003-retention-policies.js';
import type { Migration } from './migration.js';

export type { Migration } from './migration.js';

/** Append only: once a migration has been released, change the schema with a new one. */
export const MIGRATIONS: readonly Migration[] = [initialSchema, continuousAggregates, retentionPolicies];
