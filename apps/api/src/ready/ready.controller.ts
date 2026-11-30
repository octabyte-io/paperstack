import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { Responds } from '../api-pattern/responds.js';
import { NotFloodLimited } from '../flood-limit/flood-limit.js';
import { Public } from '../sessions/signed-in.js';
import { type Readiness, ReadyService } from './ready.service.js';

const CheckStatus = z.enum(['ok', 'down']);
const ReadinessResponse = z.object({
  status: CheckStatus,
  checks: z.record(z.string(), CheckStatus),
});

/** Answers 200 when the api can do its job, 503 (with the same body shape) when something it needs is down. */
@Public()
@NotFloodLimited()
@InternalEndpoint('For the install and its readiness checks, not for scripts.')
@Controller('ready')
export class ReadyController {
  constructor(private readonly readyService: ReadyService) {}

  @Get()
  @Endpoint({
    id: 'checkReadiness',
    summary: 'Check the api is ready',
    description:
      'Answers 200 when the api can do its job, and 503 with the same body shape when something it needs is down, with each check as `ok` or `down`. The `queue` check is reported but never makes the answer 503: documents still open and upload while the queue server is down.',
  })
  @Responds(ReadinessResponse)
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description: 'Service Unavailable',
    standardSchema: ReadinessResponse,
  })
  async ready(
    @Res({ passthrough: true }) response: { status: (code: number) => unknown },
  ): Promise<Readiness> {
    const readiness = await this.readyService.check();
    if (readiness.status !== 'ok') response.status(HttpStatus.SERVICE_UNAVAILABLE);
    return readiness;
  }
}
