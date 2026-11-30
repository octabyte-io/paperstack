import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { SelectResultFields } from 'drizzle-orm/query-builders/select.types';
import { validationFailed } from '../api-pattern/validation.js';
import { changedValues } from '../audit/changed-values.js';
import { AuditRecorder, type NewAuditEntry } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { organizations } from '../database/schema/index.js';
import { violates } from '../database/violates.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { logoUrl } from './logo-url.js';
import type { ChangeOrganizationInput, OrganizationSettings } from './organization.schemas.js';

const slugTaken = () =>
  validationFailed([{ field: 'slug', message: 'This slug is already taken.' }]);

const settingsColumns = {
  id: organizations.id,
  name: organizations.name,
  slug: organizations.slug,
  logoUrl,
  defaultLevel: organizations.defaultLevel,
};

type SettingsRow = SelectResultFields<typeof settingsColumns>;

function toSettings(row: SettingsRow | undefined): OrganizationSettings {
  // Boot fills in every missing slug, and the api never writes an empty one.
  if (!row?.slug) throw new Error('A membership points at no organization, or one without a slug');
  return { ...row, slug: row.slug };
}

/** The organization's own settings: its name, slug, logo address and Default level. */
@Injectable()
export class OrganizationService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly audit: AuditRecorder,
  ) {}

  async read(organizationId: string): Promise<OrganizationSettings> {
    const [row] = await this.database.db
      .select(settingsColumns)
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return toSettings(row);
  }

  /**
   * Saves the name, slug and Default level sent (any of them, or none) for the caller's
   * organization. A changed name or slug is recorded as `organization.edited` with each value that
   * really changed, a changed Default level as `organization.default_level_changed` with the old
   * and new level, each sending `organization.updated` with the same changes; a save that changes
   * none of them records and sends nothing. A slug another organization
   * already has is refused by the unique rule and answers `validation_failed` on `slug`.
   */
  async change(
    signedIn: SignedInContext,
    input: ChangeOrganizationInput,
  ): Promise<OrganizationSettings> {
    const { organizationId } = signedIn.membership;
    return this.database.db
      .transaction(async (tx) => {
        const [current] = await tx
          .select(settingsColumns)
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .for('update');
        const before = toSettings(current);
        const { defaultLevel, ...named } = input;
        const changed = changedValues(before, named);
        const levelChanges = defaultLevel !== undefined && defaultLevel !== before.defaultLevel;
        if (Object.keys(changed).length === 0 && !levelChanges) return before;
        const [row] = await tx
          .update(organizations)
          .set({ ...input, updatedAt: this.clock.now() })
          .where(eq(organizations.id, organizationId))
          .returning(settingsColumns);
        const after = toSettings(row);
        const subject = { kind: 'organization', id: organizationId, name: after.name } as const;
        const entries: NewAuditEntry[] = [];
        if (Object.keys(changed).length > 0) {
          entries.push({
            activity: 'organization.edited',
            subject,
            details: changed,
            event: { changes: changed },
          });
        }
        if (levelChanges) {
          entries.push({
            activity: 'organization.default_level_changed',
            subject,
            details: { level: { from: before.defaultLevel, to: after.defaultLevel } },
            event: {
              changes: { defaultLevel: { from: before.defaultLevel, to: after.defaultLevel } },
            },
          });
        }
        await this.audit.record(tx, signedIn, entries);
        return after;
      })
      .catch((error: unknown) => {
        throw violates(error, 'organizations_slug_unique') ? slugTaken() : error;
      });
  }
}
