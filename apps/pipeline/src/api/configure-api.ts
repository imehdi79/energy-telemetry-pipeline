import { BadRequestException, StandardSchemaValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { z } from 'zod';
import type { ApiConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { ProblemFilter } from './problem.filter.js';
import { problemSchema } from './schemas.js';

type Issues = Parameters<
  NonNullable<NonNullable<ConstructorParameters<typeof StandardSchemaValidationPipe>[0]>['exceptionFactory']>
>[0];

export function configureApi(app: INestApplication, config: ApiConfig, logger: Logger): void {
  if (config.CORS_ORIGIN) app.enableCors({ origin: config.CORS_ORIGIN.split(','), methods: ['GET'] });
  app.useGlobalFilters(new ProblemFilter(logger));
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) => new BadRequestException(describe(issues)),
    }),
  );
  SwaggerModule.setup('docs', app, () => createDocument(app), { jsonDocumentUrl: 'docs-json' });
}

function describe(issues: Issues): string {
  return issues
    .map(({ path, message }) => {
      const name = path?.map((part) => String(typeof part === 'object' ? part.key : part)).join('.');
      return name ? `${name}: ${message}` : message;
    })
    .join('; ');
}

function createDocument(app: INestApplication) {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Energy telemetry API')
      .setDescription('Devices, time series, anomalies and the state of the pipeline.')
      .setVersion('1.0.0')
      .addGlobalResponse({
        status: '4XX',
        description: 'The request was refused',
        content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
      })
      .build(),
  );
  const { $schema: _, ...problem } = z.toJSONSchema(problemSchema, { target: 'openapi-3.0' });
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, Problem: problem as Record<string, unknown> },
  };
  return document;
}
