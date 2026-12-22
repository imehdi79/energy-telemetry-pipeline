import { STATUS_CODES } from 'node:http';
import { Catch, HttpException } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Logger } from '../common/logger.js';
import { isOutage } from './outage.js';

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
}

export function toProblem(error: unknown, instance: string): Problem {
  const { status, detail } = describeError(error);
  return { type: 'about:blank', title: STATUS_CODES[status] ?? 'Error', status, detail, instance };
}

/** Internal errors can name hosts, tables or statements. Those belong into the log only. */
function describeError(error: unknown): Pick<Problem, 'status' | 'detail'> {
  if (error instanceof HttpException) return { status: error.getStatus(), detail: error.message };
  if (isOutage(error)) return { status: 503, detail: 'The database or Kafka is not available right now.' };
  return { status: 500, detail: 'The request could not be processed.' };
}

/** Every error leaves as RFC 9457 `application/problem+json`. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const { method, path } = http.getRequest<Request>();
    const problem = toProblem(error, path);
    if (problem.status >= 500) this.logger.error({ error, method, path }, 'request failed');
    if (response.headersSent) {
      response.end();
      return;
    }
    response.status(problem.status).type('application/problem+json').send(JSON.stringify(problem));
  }
}
