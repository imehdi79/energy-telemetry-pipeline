import type { DeadLetter, DlqReason } from '@etp/contracts';

export interface Refusal {
  reason: DlqReason;
  detail: string;
  source: DeadLetter['source'];
  payload: Buffer;
  now: Date;
}

export function createDeadLetter({ reason, detail, source, payload, now }: Refusal): DeadLetter {
  return {
    v: 1,
    reason,
    detail,
    source,
    payloadBase64: payload.toString('base64'),
    failedAt: now.toISOString(),
  };
}
