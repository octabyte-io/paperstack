import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import {
  AuditEntryListQuery,
  AuditEntryPage,
  AuditEntryWithEvent,
} from './audit-entries.schemas.js';
import { AuditEntriesService } from './audit-entries.service.js';

/**
 * The organization's audit log: what people did in it, for owners and admins. Entries can't be
 * changed or removed, so there is nothing here but reading.
 */
@Controller('v1/audit-entries')
export class AuditEntriesController {
  constructor(private readonly entries: AuditEntriesService) {}

  @Get()
  @Endpoint({
    id: 'listAuditEntries',
    summary: 'List audit entries',
    area: 'Audit log',
    description:
      "Lists the organization's audit entries, newest first (by `happenedAt`, then `id`), a page at a time: send the previous page's `nextCursor` as `cursor` for the next one, with the same filters. There is no total. Filters must all match. An entry a bulk action started is folded away when the entry that started it is listed too; `causedBy` lists them. A plugin never sees an entry about a limited folder, anything in one or a limited document.",
  })
  @Needs('audit.view')
  @Responds(AuditEntryPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: AuditEntryListQuery }) query: AuditEntryListQuery,
  ): Promise<AuditEntryPage> {
    return this.entries.list(signedIn, query);
  }

  @Get(':id')
  @Endpoint({
    id: 'getAuditEntry',
    summary: 'Get an audit entry',
    area: 'Audit log',
    description:
      'One audit entry, so a link can open it wherever it is in the list, with the event it sent (`event`, see its schema). The list leaves `event` out. An entry a plugin may not see (about a limited folder, anything in one or a limited document) answers it as a missing one.',
  })
  @Needs('audit.view')
  @Responds(AuditEntryWithEvent)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such audit entry in the caller's organization, or a malformed id (audit_entry_not_found)",
    content: problemContent,
  })
  get(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<AuditEntryWithEvent> {
    return this.entries.get(signedIn, id);
  }
}
