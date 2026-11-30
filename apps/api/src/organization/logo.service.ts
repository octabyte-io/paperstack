import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { StorageNotFoundError, type StorageProvider } from '@paperstack/storage';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ProblemException } from '../api-pattern/problem.js';
import type { Activity } from '../audit/activities.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { FilesToDelete } from '../file-deletes/files-to-delete.js';
import { organizations } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { STORAGE } from '../storage/storage.module.js';
import { logoKey } from '../storage/storage-keys.js';
import { toSafeLogo } from './logo-image.js';
import type { OrganizationSettings } from './organization.schemas.js';
import { OrganizationService } from './organization.service.js';

/** The stored logo being read back. */
export interface LogoFile {
  stream: Readable;
  size: number;
}

/** One answer for an old, made-up or malformed logo id, and for a current one whose file is gone. */
const logoNotFound = () =>
  new ProblemException(HttpStatus.NOT_FOUND, 'logo_not_found', 'This logo does not exist.');

const LogoId = z.uuid();

/** The organization's logo: one safe PNG, replaced as a whole, each version under a new id. */
@Injectable()
export class LogoService {
  private readonly logger = new Logger('Logo');

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    private readonly organization: OrganizationService,
    private readonly audit: AuditRecorder,
    private readonly filesToDelete: FilesToDelete,
  ) {}

  /**
   * Makes `upload` the caller's organization's logo, as a safe PNG under a new id: first stores the
   * PNG, then swaps the organization's logo id under its row lock (recorded as
   * `organization.logo_changed`), putting the old logo's file on the files waiting to be deleted
   * in the same transaction (ADR 0129). If the swap fails the new file, which nothing names, is
   * deleted again at once and the old logo stays; a new file that can't be deleted then is logged
   * with its key, to be removed by hand.
   */
  async replace(signedIn: SignedInContext, upload: Buffer): Promise<OrganizationSettings> {
    const { organizationId } = signedIn.membership;
    const png = await toSafeLogo(upload);
    const logoId = randomUUID();
    await this.storage.upload(logoKey(organizationId, logoId), Readable.from(png));
    await this.swapLogoId(signedIn, logoId).catch(async (error: unknown) => {
      await this.deleteUnnamed(logoKey(organizationId, logoId));
      throw error;
    });
    return this.organization.read(organizationId);
  }

  /**
   * Removes the caller's organization's logo, if it has one: clears its logo id under the
   * organization's row lock (recorded as `organization.logo_removed`; without a logo nothing is
   * recorded), putting its file on the files waiting to be deleted in the same transaction.
   */
  async remove(signedIn: SignedInContext): Promise<void> {
    await this.swapLogoId(signedIn, null);
  }

  /**
   * Sets the caller's organization's logo id under its row lock, so replaces and removes take
   * turns, records it when the logo changed (sending `organization.updated` with the old and new
   * logo id) and lists the old logo's file to be deleted, then starts the clean-up.
   */
  private async swapLogoId(signedIn: SignedInContext, logoId: string | null): Promise<void> {
    const { organizationId } = signedIn.membership;
    await this.database.db.transaction(async (tx) => {
      const [current] = await tx
        .select({ logoId: organizations.logoId, name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .for('update');
      if (!current) throw new Error('A membership points at no organization');
      if (current.logoId === logoId) return;
      await tx
        .update(organizations)
        .set({ logoId, updatedAt: this.clock.now() })
        .where(eq(organizations.id, organizationId));
      const activity: Activity =
        logoId === null ? 'organization.logo_removed' : 'organization.logo_changed';
      await this.audit.record(tx, signedIn, {
        activity,
        subject: { kind: 'organization', id: organizationId, name: current.name },
        event: { changes: { logoId: { from: current.logoId, to: logoId } } },
      });
      if (current.logoId !== null) {
        await this.filesToDelete.list(tx, [logoKey(organizationId, current.logoId)]);
      }
    });
    this.filesToDelete.deleteSoon();
  }

  /** Deletes a new logo's file nothing names, or logs its key at error level when that fails. */
  private async deleteUnnamed(key: string): Promise<void> {
    await this.storage.delete(key).catch((error: unknown) => {
      this.logger.error(
        `Left a stored logo file behind under key ${key} after saving it as the logo failed; delete it by hand. ${String(error)}`,
      );
    });
  }

  /**
   * Opens the organization's current logo. An id that isn't the current logo's (old, made up or
   * malformed) answers `404 logo_not_found`, and so does a current logo whose file is missing from
   * storage, which is also logged.
   */
  async open(organizationId: string, logoId: string): Promise<LogoFile> {
    if (!LogoId.safeParse(logoId).success) throw logoNotFound();
    const [current] = await this.database.db
      .select({ logoId: organizations.logoId })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    if (current?.logoId !== logoId) throw logoNotFound();
    return this.storage.download(logoKey(organizationId, logoId)).catch((error: unknown) => {
      if (!(error instanceof StorageNotFoundError)) throw error;
      this.logger.error(`The stored file of the current logo is missing (key ${error.key}).`);
      throw logoNotFound();
    });
  }
}
