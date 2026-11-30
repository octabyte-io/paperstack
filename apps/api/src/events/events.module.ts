import { Module } from '@nestjs/common';
import { EventSweep } from './event-sweep.js';

/**
 * The api's side of events: the daily sweep of finished events. The audit recorder saves them and
 * the worker delivers them.
 */
@Module({ providers: [EventSweep] })
export class EventsModule {}
