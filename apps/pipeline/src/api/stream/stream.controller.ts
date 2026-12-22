import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { LiveFeedService } from './live-feed.service.js';

@ApiTags('telemetry')
@Controller('api/stream')
export class StreamController {
  constructor(@Inject(LiveFeedService) private readonly feed: LiveFeedService) {}

  @Get()
  @ApiOperation({
    summary: 'Live events (server-sent events)',
    description:
      'Events: `readings` (array of reading events, twice per second), `anomaly` (one anomaly event) and ' +
      '`pipeline` (same as GET /api/pipeline, every two seconds). Events have no id and are not replayed: ' +
      'after a reconnect, load the current state from the other endpoints.',
  })
  @ApiOkResponse({
    description: 'An endless stream',
    content: { 'text/event-stream': { schema: { type: 'string' } } },
  })
  stream(@Req() request: Request, @Res() response: Response): void {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // nginx would otherwise collect events before passing them on.
      'x-accel-buffering': 'no',
    });
    const remove = this.feed.hub.add(response);
    request.on('close', remove);
  }
}
