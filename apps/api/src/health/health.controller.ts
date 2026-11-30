import { Controller, Get } from '@nestjs/common';
import { z } from 'zod';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { Responds } from '../api-pattern/responds.js';
import { NotFloodLimited } from '../flood-limit/flood-limit.js';
import { Public } from '../sessions/signed-in.js';
import { paperstackVersion } from '../version.js';

const HealthResponse = z.object({ status: z.literal('ok'), version: z.string() });

/** Liveness: answers while the api process is alive, checking nothing outside it. */
@Public()
@NotFloodLimited()
@InternalEndpoint('For the install and its health checks, not for scripts.')
@Controller('health')
export class HealthController {
  @Get()
  @Endpoint({
    id: 'checkHealth',
    summary: 'Check the api is alive',
    description:
      'Answers while the api process is alive, with its version, checking nothing outside it.',
  })
  @Responds(HealthResponse)
  health(): z.infer<typeof HealthResponse> {
    return { status: 'ok', version: paperstackVersion };
  }
}
