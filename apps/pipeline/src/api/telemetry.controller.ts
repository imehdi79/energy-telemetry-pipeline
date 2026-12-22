import type {
  AnomalyEvent,
  DeviceDto,
  FleetPowerDto,
  PipelineStatusDto,
  Resolution,
  SeriesDto,
} from '@etp/contracts';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PipelineStatusService } from './pipeline-status.service.js';
import {
  anomaliesQuerySchema,
  anomalySchema,
  chooseResolution,
  deviceParamsSchema,
  deviceSchema,
  devicesQuerySchema,
  fleetPowerQuerySchema,
  fleetPowerSchema,
  MAX_RANGE_MS,
  pipelineStatusSchema,
  readingsQuerySchema,
  resolveRange,
  seriesSchema,
} from './schemas.js';
import type {
  AnomaliesQuery,
  DeviceParams,
  DevicesQuery,
  FleetPowerQuery,
  ReadingsQuery,
  TimeRange,
} from './schemas.js';
import { TelemetryRepository } from './telemetry.repository.js';

const DEVICE_NOT_FOUND = {
  description: 'Unknown device',
  content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
};

@ApiTags('telemetry')
@Controller('api')
export class TelemetryController {
  constructor(
    @Inject(TelemetryRepository) private readonly repository: TelemetryRepository,
    @Inject(PipelineStatusService) private readonly pipelineStatus: PipelineStatusService,
  ) {}

  @Get('devices')
  @ApiOperation({ summary: 'All devices with their newest values' })
  @ApiOkResponse({ description: 'Sorted by site and id', standardSchema: z.array(deviceSchema) })
  devices(@Query({ schema: devicesQuerySchema }) query: DevicesQuery): Promise<DeviceDto[]> {
    return this.repository.devices(query);
  }

  @Get('devices/:id')
  @ApiOperation({ summary: 'One device' })
  @ApiOkResponse({ description: 'The device', standardSchema: deviceSchema })
  @ApiNotFoundResponse(DEVICE_NOT_FOUND)
  device(@Param({ schema: deviceParamsSchema }) { id }: DeviceParams): Promise<DeviceDto> {
    return this.requireDevice(id);
  }

  @Get('devices/:id/readings')
  @ApiOperation({ summary: 'One metric of a device over time' })
  @ApiOkResponse({ description: 'Oldest point first', standardSchema: seriesSchema })
  @ApiNotFoundResponse(DEVICE_NOT_FOUND)
  async readings(
    @Param({ schema: deviceParamsSchema }) { id }: DeviceParams,
    @Query({ schema: readingsQuerySchema }) query: ReadingsQuery,
  ): Promise<SeriesDto> {
    const range = checkedRange(query);
    const resolution = query.resolution === 'auto' ? chooseResolution(range) : query.resolution;
    assertLength(range, resolution);
    await this.requireDevice(id);
    return this.repository.series(id, query.metric, resolution, range);
  }

  @Get('fleet/power')
  @ApiOperation({ summary: 'Power of all devices together' })
  @ApiOkResponse({ description: 'Oldest point first', standardSchema: fleetPowerSchema })
  async fleetPower(@Query({ schema: fleetPowerQuerySchema }) query: FleetPowerQuery): Promise<FleetPowerDto> {
    const range = checkedRange(query);
    const chosen = chooseResolution(range);
    const resolution = chosen === 'raw' ? '1m' : chosen;
    assertLength(range, resolution);
    return { resolution, points: await this.repository.fleetPower(resolution, range, query.siteId) };
  }

  @Get('anomalies')
  @ApiOperation({ summary: 'Detected anomalies' })
  @ApiOkResponse({ description: 'Newest first', standardSchema: z.array(anomalySchema) })
  anomalies(@Query({ schema: anomaliesQuerySchema }) query: AnomaliesQuery): Promise<AnomalyEvent[]> {
    return this.repository.anomalies(query);
  }

  @Get('pipeline')
  @ApiOperation({ summary: 'Counters, lag and latency of the pipeline' })
  @ApiOkResponse({ description: 'At most two seconds old', standardSchema: pipelineStatusSchema })
  pipeline(): Promise<PipelineStatusDto> {
    return this.pipelineStatus.status();
  }

  private async requireDevice(id: string): Promise<DeviceDto> {
    const device = await this.repository.device(id);
    if (!device) throw new NotFoundException(`There is no device ${id}.`);
    return device;
  }
}

function checkedRange(query: { from?: string | undefined; to?: string | undefined }): TimeRange {
  const range = resolveRange(query, new Date());
  if (range.from >= range.to) throw new BadRequestException('from must be earlier than to');
  return range;
}

function assertLength({ from, to }: TimeRange, resolution: Resolution): void {
  const maximum = MAX_RANGE_MS[resolution];
  if (to.getTime() - from.getTime() <= maximum) return;
  throw new BadRequestException(
    `resolution ${resolution} allows at most ${maximum / 3_600_000} hours between from and to`,
  );
}
