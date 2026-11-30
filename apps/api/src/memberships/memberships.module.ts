import { Module } from '@nestjs/common';
import { ExportWithdrawal } from '../exports/export-rights.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { MembershipsController } from './memberships.controller.js';
import { MembershipsService } from './memberships.service.js';

/** Memberships: the people on the team, and what a person loses when their rights are taken. */
@Module({
  imports: [SessionsModule],
  controllers: [MembershipsController],
  providers: [MembershipsService, ExportWithdrawal],
})
export class MembershipsModule {}
