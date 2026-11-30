import { Controller, Get, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import type { CoreQueueName } from '../queue/core-queue-names.js';
import { FailedDeliveries } from './failed-deliveries.js';
import { FailedItemsQuery, FailedQueueItems } from './failed-queue-items.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import {
  FailedQueueItemPage,
  FailedQueueItemParams,
  FailedQueueParams,
  RetriedFailed,
  SystemQueues,
} from './system.schemas.js';
import { SystemService } from './system.service.js';

/** What Settings → System does with one queue's failed items: list them, retry one, retry all. */
interface FailedOfQueue {
  list(organizationId: string, query: FailedItemsQuery): Promise<FailedQueueItemPage>;
  retry(signedIn: SignedInContext, item: string): Promise<void>;
  retryAll(signedIn: SignedInContext): Promise<RetriedFailed>;
}

const unreachableResponse = ApiResponse({
  status: HttpStatus.SERVICE_UNAVAILABLE,
  description: 'The queue server can’t be reached (queue_server_unreachable); nothing changed',
  content: problemContent,
});

/** Settings → System: how the install's background work is doing right now (ADR 0140). */
@InternalEndpoint(
  'Settings → System is a tool for the Owner and Admins in the browser, never for scripts.',
)
@Controller('v1/system')
export class SystemController {
  constructor(
    private readonly system: SystemService,
    private readonly failed: FailedQueueItems,
    private readonly deliveries: FailedDeliveries,
  ) {}

  @Get('queues')
  @Endpoint({
    id: 'listQueues',
    summary: 'List the background work queues',
    description:
      'Lists the install’s background work right now: thumbnails and file texts from the queue server (waiting, running, and failed jobs still kept whose version is still in the caller’s organization, as their failed-items list counts them; while the queue server can’t be reached, `reachable` is false and the counts are empty), event deliveries from the handlers’ delivery lines of the caller’s organization (waiting, including those trying again, and failed; no running count), and, by display name, each plugin installed there with plugin jobs, with its job runs waiting, running and ended with failures (still kept) and whether it is on, off or held off; whether web, the api and the worker send error reports, with the tracker’s host; and whether the api and the worker serve metrics, with their port.',
  })
  @Needs('system.view')
  @Responds(SystemQueues)
  listQueues(@SignedIn() signedIn: SignedInContext): Promise<SystemQueues> {
    return this.system.queues(signedIn.membership.organizationId);
  }

  @Get('queues/:queue/failed')
  @Endpoint({
    id: 'listFailedQueueItems',
    summary: 'List the failed items of a queue',
    description:
      'Lists a queue’s failed items in the caller’s organization, newest first, a page at a time: send the previous page’s `nextCursor` as `cursor` for the next one; `total` counts them all. For thumbnails and file texts, the failed jobs the queue server still keeps (30 days, at most 10,000 per queue) about versions there (`kind` `job`), each naming its document (with its title now) and version, the error of its last try, its tries, when it failed and whether the version gave up for good. For event deliveries, every handler’s failed deliveries (built-in and plugin) of events kept there (`kind` `delivery`), each naming its event, its handler (and the plugin’s display name), the document it is about while that is still there (with its title now), the error of its last try, its tries, when it failed and whether the handler gave up.',
  })
  @Needs('system.view')
  @Responds(FailedQueueItemPage)
  @unreachableResponse
  listFailed(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: FailedQueueParams }) { queue }: FailedQueueParams,
    @Query({ schema: FailedItemsQuery }) query: FailedItemsQuery,
  ): Promise<FailedQueueItemPage> {
    return this.failedOf(queue).list(signedIn.membership.organizationId, query);
  }

  @Post('queues/:queue/failed/:item/retry')
  @Endpoint({
    id: 'retryFailedQueueItem',
    summary: 'Retry a failed item',
    description:
      'Puts one failed item back to waiting with 5 fresh tries. A thumbnail or file-text job whose version gave up for good has its mark (the failed thumbnail time, or the failed file-text row) cleared first, so the job does its work again. An event delivery has its gave-up mark cleared and its event becomes unfinished again (kept until 30 days after it finishes anew); it goes ahead of its document’s newer events still waiting for that handler but after those delivered, so it may arrive after newer events. A delivery for a plugin that isn’t on is refused. Sends no event.',
  })
  @Needs('system.view')
  @Records('version.thumbnail_retried', 'version.text_reading_retried', 'event.delivery_retried')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The item is not a failed item of this queue in the caller’s organization (any more): retried already, or cleaned up (no_longer_failed); or it is an event delivery for a plugin that is off, held off or not installed (delivery_plugin_off, naming the plugin)',
    content: problemContent,
  })
  @unreachableResponse
  retryFailed(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: FailedQueueItemParams }) { queue, item }: FailedQueueItemParams,
  ): Promise<void> {
    return this.failedOf(queue).retry(signedIn, item);
  }

  @Post('queues/:queue/retry-failed')
  @Endpoint({
    id: 'retryFailedQueue',
    summary: 'Retry every failed item of a queue',
    description:
      'Retries every failed item of the queue in the caller’s organization, as a single Retry does, skipping those no longer failed meanwhile and event deliveries for a plugin that isn’t on, and answers how many it retried and skipped. Records one entry with both counts and sends no event.',
  })
  @Needs('system.view')
  @Records('queue.failed_retried')
  @Responds(RetriedFailed)
  @unreachableResponse
  retryAllFailed(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: FailedQueueParams }) { queue }: FailedQueueParams,
  ): Promise<RetriedFailed> {
    return this.failedOf(queue).retryAll(signedIn);
  }

  /**
   * The failed items of `queue`: the handlers' failed delivery lines for event deliveries, the
   * failed jobs the queue server keeps for thumbnails and file texts.
   */
  private failedOf(queue: CoreQueueName): FailedOfQueue {
    if (queue === 'event-deliveries') return this.deliveries;
    return {
      list: (organizationId, query) => this.failed.list(organizationId, queue, query),
      retry: (signedIn, item) => this.failed.retry(signedIn, queue, item),
      retryAll: (signedIn) => this.failed.retryAll(signedIn, queue),
    };
  }
}
