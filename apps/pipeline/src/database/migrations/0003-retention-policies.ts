import type { Migration } from './migration.js';

export const retentionPolicies: Migration = {
  id: 3,
  name: 'retention-policies',
  statements: [
    `ALTER TABLE readings SET (
       timescaledb.enable_columnstore = true,
       timescaledb.segmentby = 'device_id, metric',
       timescaledb.orderby = 'time DESC'
     )`,
    `CALL add_columnstore_policy('readings', after => INTERVAL '7 days')`,
    `SELECT add_retention_policy('readings', INTERVAL '90 days')`,
    `SELECT add_retention_policy('writer_stats', INTERVAL '7 days')`,
  ],
};
