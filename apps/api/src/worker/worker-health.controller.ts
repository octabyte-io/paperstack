import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import { TextWorker } from '../file-texts/text-worker.js';
import { ThumbnailWorker } from '../thumbnails/thumbnail-worker.js';

/**
 * The worker's health address, inside its container only: "ok" while it is connected to the queue
 * server, otherwise 503.
 */
@Controller('health')
export class WorkerHealthController {
  constructor(
    private readonly thumbnails: ThumbnailWorker,
    private readonly texts: TextWorker,
  ) {}

  @Get()
  @Header('content-type', 'text/plain; charset=utf-8')
  health(): string {
    if (!this.thumbnails.connected || !this.texts.connected) {
      throw new ServiceUnavailableException('Not connected to the queue server.');
    }
    return 'ok';
  }
}
