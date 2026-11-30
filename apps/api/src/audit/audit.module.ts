import { type DynamicModule, Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { RouteList } from '../api-pattern/routes.js';
import { SightModule } from '../sight/sight.module.js';
import { AuditEntriesController } from './audit-entries.controller.js';
import { AuditEntriesService } from './audit-entries.service.js';
import { AUDIT_LOG_KEEP_DAYS, AuditSweep } from './audit-sweep.js';
import { RecordingLabels } from './records.js';
import { AuditRecorder } from './recorder.js';

/**
 * The audit log: reading it, the one recorder every service writes its entries through, and the
 * daily sweep that deletes entries older than `keepDays` (forever while `undefined`).
 */
@Global()
@Module({})
export class AuditModule {
  static forRoot(keepDays: number | undefined): DynamicModule {
    return {
      module: AuditModule,
      imports: [DiscoveryModule, SightModule],
      controllers: [AuditEntriesController],
      providers: [
        AuditEntriesService,
        AuditRecorder,
        RecordingLabels,
        RouteList,
        { provide: AUDIT_LOG_KEEP_DAYS, useValue: keepDays },
        AuditSweep,
      ],
      exports: [AuditRecorder],
    };
  }
}
